//! `POST /api/clickup/sync`: newest wins, Block edits and deletions survive, nothing is written
//! twice. A first full import (ten days before "now") seeds the database; the sync then runs
//! against a second mock ClickUp.

mod common;

use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use block::clickup::import;
use block::clickup_sync::ClickupSync;
use common::*;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower::ServiceExt;
use wiremock::matchers::{method, path};
use wiremock::{Mock, ResponseTemplate};

const DAY: i64 = 86_400_000;
const SEED: i64 = NOW_MS - 10 * DAY;

fn task(id: &str, name: &str, updated: i64, list: &str) -> Value {
    json!({
        "id": id, "name": name, "date_created": (SEED - 20 * DAY).to_string(),
        "date_updated": updated.to_string(), "archived": false, "orderindex": "1",
        "status": {"status": "to do", "type": "open"}, "parent": null,
        "list": {"id": list}, "tags": [], "custom_fields": [],
        "checklists": [{"id": format!("cl-{id}"), "name": "Steps", "orderindex": 0,
                        "items": [{"id": format!("ci-{id}"), "name": name, "resolved": false}]}]
    })
}

fn entry(id: &str, start: i64, at: i64, duration: i64) -> Value {
    json!({"id": id, "task": {"id": "t1"}, "start": start.to_string(),
           "duration": duration.to_string(), "at": at.to_string(), "description": "from ClickUp"})
}

async fn mount_tasks(env: &Env, tasks: Vec<Value>) {
    mount(
        env,
        &format!("/v2/team/{TEAM}/task"),
        &[("archived", "false")],
        json!({"tasks": tasks, "last_page": true}),
    )
    .await;
}

async fn mount_entries(env: &Env, entries: Vec<Value>) {
    mount(
        env,
        &format!("/v2/team/{TEAM}/time_entries"),
        &[],
        json!({"data": entries}),
    )
    .await;
}

/// A database that a full import filled ten days before "now": list l1 with the tasks t1, t2,
/// t3 (last changed a day before the import) and the entries e1 and e2 of task t1.
async fn seeded() -> Env {
    let seed = env().await;
    mount_archived_pair(
        &seed,
        &format!("/v2/team/{TEAM}/space"),
        json!({"spaces": [{"id": "s1", "name": "Work"}]}),
        json!({"spaces": []}),
    )
    .await;
    mount_archived_pair(
        &seed,
        "/v2/space/s1/list",
        json!({"lists": [{"id": "l1", "name": "Tasks"}]}),
        json!({"lists": []}),
    )
    .await;
    let old = SEED - DAY;
    let tasks = ["t1", "t2", "t3"].map(|id| task(id, &format!("{id} from seed"), old, "l1"));
    mount(
        &seed,
        "/v2/list/l1/task",
        &[("archived", "false"), ("page", "0")],
        json!({"tasks": tasks, "last_page": true}),
    )
    .await;
    mount_entries(
        &seed,
        vec![
            entry("e1", SEED - DAY, old, 60_000),
            entry("e2", SEED - 2 * DAY, old, 60_000),
        ],
    )
    .await;
    let mut options = options();
    options.now_ms = SEED;
    options.since = Some(SEED - 40 * DAY);
    import::run(&client(&seed), &seed.pool, &options)
        .await
        .unwrap();
    seed
}

fn app(pool: &SqlitePool, mock: &Env, token: Option<&str>) -> Router {
    let clickup = ClickupSync::new(token.map(str::to_string), &mock.server.uri(), None)
        .with_rate_limit(0)
        .with_clock(std::sync::Arc::new(|| NOW_MS));
    block::server::router_full(pool.clone(), None, 0, Some(clickup), None, None)
}

async fn post(router: Router) -> (StatusCode, Value) {
    let request = Request::post("/api/clickup/sync")
        .body(Body::empty())
        .unwrap();
    let response = router.oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn sync(pool: &SqlitePool, mock: &Env) -> Value {
    let (status, body) = post(app(pool, mock, Some("test-token"))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

async fn scalar(pool: &SqlitePool, sql: &'static str, bind: &str) -> String {
    sqlx::query_scalar::<_, String>(sql)
        .bind(bind)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn rev_counter(pool: &SqlitePool) -> i64 {
    sqlx::query_scalar("SELECT value FROM rev_counter")
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn item_rev(pool: &SqlitePool, clickup_id: &str) -> i64 {
    sqlx::query_scalar("SELECT rev FROM items WHERE clickup_id = ?")
        .bind(clickup_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn exec(pool: &SqlitePool, sql: &'static str) {
    sqlx::query(sql).execute(pool).await.unwrap();
}

fn asked_for(mock: &Env, fragment: &str) -> impl std::future::Future<Output = bool> {
    let server = &mock.server;
    async move {
        let requests = server.received_requests().await.unwrap_or_default();
        requests
            .iter()
            .any(|request| request.url.path().contains(fragment))
    }
}

#[tokio::test]
async fn a_new_task_is_inserted_and_asked_for_since_the_newest_one() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    let mock = env().await;
    mount_tasks(&mock, vec![task("t4", "Brand new", NOW_MS - DAY, "l1")]).await;
    let body = sync(&pool, &mock).await;
    assert_eq!(
        body,
        json!({"ok": true, "tasks_added": 1, "tasks_updated": 0,
                            "entries_added": 0, "entries_updated": 0})
    );
    assert_eq!(
        scalar(&pool, "SELECT name FROM items WHERE clickup_id = ?", "t4").await,
        "Brand new"
    );
    assert_eq!(count(&pool, "checklist_items").await, 4);
    let requests = mock.server.received_requests().await.unwrap();
    let query = requests
        .iter()
        .find(|r| r.url.path() == format!("/v2/team/{TEAM}/task"))
        .unwrap()
        .url
        .query()
        .unwrap()
        .to_string();
    assert!(
        query.contains(&format!("date_updated_gt={}", SEED - DAY - DAY)),
        "{query}"
    );
    assert!(!asked_for(&mock, "/space").await, "no hierarchy walk");
}

#[tokio::test]
async fn a_task_edited_in_block_after_the_clickup_change_is_left_alone() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    exec(
        &pool,
        "UPDATE items SET name = 'Mine', updated_at = 1797000000000 WHERE clickup_id = 't1'",
    )
    .await;
    let rev = item_rev(&pool, "t1").await;
    let before = rev_counter(&pool).await;
    let mock = env().await;
    // Newer than the last import, older than the Block edit.
    mount_tasks(
        &mock,
        vec![task("t1", "ClickUp name", 1_796_900_000_000, "l1")],
    )
    .await;
    let body = sync(&pool, &mock).await;
    assert_eq!(body["tasks_updated"], 0);
    assert_eq!(
        scalar(&pool, "SELECT name FROM items WHERE clickup_id = ?", "t1").await,
        "Mine"
    );
    assert_eq!(item_rev(&pool, "t1").await, rev);
    assert_eq!(rev_counter(&pool).await, before);
    assert!(
        !asked_for(&mock, "/v2/task/t1").await,
        "no detail call for a skipped task"
    );
}

#[tokio::test]
async fn a_task_newer_in_clickup_is_updated_with_its_children() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    let mock = env().await;
    mount_tasks(
        &mock,
        vec![task("t2", "Renamed in ClickUp", NOW_MS - DAY, "l1")],
    )
    .await;
    let body = sync(&pool, &mock).await;
    assert_eq!(body["tasks_updated"], 1);
    assert_eq!(body["tasks_added"], 0);
    assert_eq!(
        scalar(&pool, "SELECT name FROM items WHERE clickup_id = ?", "t2").await,
        "Renamed in ClickUp"
    );
    assert_eq!(
        scalar(
            &pool,
            "SELECT name FROM checklist_items WHERE clickup_id = ?",
            "ci-t2"
        )
        .await,
        "Renamed in ClickUp"
    );
    assert!(asked_for(&mock, "/v2/task/t2").await);
}

#[tokio::test]
async fn a_task_deleted_in_block_stays_deleted() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    exec(
        &pool,
        "UPDATE items SET deleted_at = 1797000000000 WHERE clickup_id = 't3'",
    )
    .await;
    let mock = env().await;
    mount_tasks(
        &mock,
        vec![task("t3", "Back from the dead", NOW_MS - DAY, "l1")],
    )
    .await;
    let body = sync(&pool, &mock).await;
    assert_eq!(
        (body["tasks_added"].clone(), body["tasks_updated"].clone()),
        (json!(0), json!(0))
    );
    let (name, deleted): (String, Option<i64>) =
        sqlx::query_as("SELECT name, deleted_at FROM items WHERE clickup_id = 't3'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        (name.as_str(), deleted),
        ("t3 from seed", Some(1_797_000_000_000))
    );
}

#[tokio::test]
async fn an_archived_list_stays_archived_and_a_new_list_is_added() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    exec(
        &pool,
        "UPDATE containers SET archived = 1, name = 'Mine' WHERE clickup_id = 'l1'",
    )
    .await;
    let rev: i64 = sqlx::query_scalar("SELECT rev FROM containers WHERE clickup_id = 'l1'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let mock = env().await;
    let mut other = task("t5", "In a hidden list", NOW_MS - DAY, "l2");
    other["status"] = json!({"status": "done", "type": "closed"});
    mount_tasks(
        &mock,
        vec![task("t2", "Changed", NOW_MS - DAY, "l1"), other],
    )
    .await;
    mount(
        &mock,
        "/v2/list/l2",
        &[],
        json!({"id": "l2", "name": "Hidden", "space": {"id": "s1"}, "folder": null,
               "statuses": [{"status": "done", "type": "closed", "orderindex": 1}]}),
    )
    .await;
    let body = sync(&pool, &mock).await;
    assert_eq!(
        (body["tasks_added"].clone(), body["tasks_updated"].clone()),
        (json!(1), json!(1))
    );
    let (name, archived, now_rev): (String, i64, i64) =
        sqlx::query_as("SELECT name, archived, rev FROM containers WHERE clickup_id = 'l1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!((name.as_str(), archived), ("Mine", 1));
    assert_eq!(now_rev, rev, "the sync did not touch the list");
    assert_eq!(
        scalar(
            &pool,
            "SELECT name FROM containers WHERE clickup_id = ?",
            "l2"
        )
        .await,
        "Hidden"
    );
}

#[tokio::test]
async fn a_new_entry_is_inserted_and_an_edited_or_deleted_one_is_kept() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    exec(
        &pool,
        "UPDATE time_entries SET description = 'Mine', updated_at = 1797500000000 \
         WHERE clickup_id = 'e1'",
    )
    .await;
    exec(
        &pool,
        "UPDATE time_entries SET deleted_at = 1797500000000 WHERE clickup_id = 'e2'",
    )
    .await;
    let mock = env().await;
    let at = NOW_MS - DAY;
    mount_entries(
        &mock,
        vec![
            entry("e1", SEED - DAY, 1_797_400_000_000, 60_000),
            entry("e2", SEED - 2 * DAY, at, 60_000),
            entry("e3", NOW_MS - 2 * DAY, at, 120_000),
        ],
    )
    .await;
    let body = sync(&pool, &mock).await;
    assert_eq!(
        (
            body["entries_added"].clone(),
            body["entries_updated"].clone()
        ),
        (json!(1), json!(0))
    );
    assert_eq!(
        scalar(
            &pool,
            "SELECT description FROM time_entries WHERE clickup_id = ?",
            "e1"
        )
        .await,
        "Mine"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT deleted_at FROM time_entries WHERE clickup_id = 'e2'")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1_797_500_000_000
    );
    let millis: i64 =
        sqlx::query_scalar("SELECT duration_ms FROM time_entries WHERE clickup_id = 'e3'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(millis, 120_000);
}

#[tokio::test]
async fn a_time_entry_changed_later_in_clickup_is_updated() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    let mock = env().await;
    let mut changed = entry("e1", SEED - DAY, NOW_MS - DAY, 60_000);
    changed["description"] = json!("Edited in ClickUp");
    mount_entries(&mock, vec![changed]).await;
    let body = sync(&pool, &mock).await;
    assert_eq!(body["entries_updated"], 1);
    assert_eq!(
        scalar(
            &pool,
            "SELECT description FROM time_entries WHERE clickup_id = ?",
            "e1"
        )
        .await,
        "Edited in ClickUp"
    );
}

#[tokio::test]
async fn a_running_clickup_timer_never_becomes_a_second_running_entry() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    exec(
        &pool,
        "INSERT INTO time_entries (person_id, id, start_at, created_at, updated_at) \
         VALUES ((SELECT id FROM people), 'mine', 1797500000000, 1, 1)",
    )
    .await;
    let mock = env().await;
    mount_entries(
        &mock,
        vec![entry("e9", NOW_MS - 3_600_000, NOW_MS - 3_000_000, -1)],
    )
    .await;
    let body = sync(&pool, &mock).await;
    assert_eq!(body["entries_added"], 0);
    assert_eq!(count(&pool, "time_entries").await, 3);
    // Without a running entry of its own, Block takes the ClickUp timer.
    exec(
        &pool,
        "UPDATE time_entries SET end_at = 1797510000000 WHERE id = 'mine'",
    )
    .await;
    let body = sync(&pool, &mock).await;
    assert_eq!(body["entries_added"], 1);
}

#[tokio::test]
async fn a_second_sync_writes_nothing() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    let mock = env().await;
    mount_tasks(
        &mock,
        vec![
            task("t4", "Brand new", NOW_MS - DAY, "l1"),
            task("t2", "Changed", NOW_MS - DAY, "l1"),
        ],
    )
    .await;
    mount_entries(
        &mock,
        vec![entry("e3", NOW_MS - 2 * DAY, NOW_MS - DAY, 120_000)],
    )
    .await;
    let first = sync(&pool, &mock).await;
    assert_eq!(first["tasks_added"], 1);
    assert_eq!(first["tasks_updated"], 1);
    assert_eq!(first["entries_added"], 1);
    let rev = rev_counter(&pool).await;
    let second = sync(&pool, &mock).await;
    assert_eq!(
        second,
        json!({"ok": true, "tasks_added": 0, "tasks_updated": 0,
               "entries_added": 0, "entries_updated": 0})
    );
    assert_eq!(rev_counter(&pool).await, rev);
}

#[tokio::test]
async fn without_a_token_the_endpoint_answers_503() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    let mock = env().await;
    for token in [None, Some(""), Some("  ")] {
        let (status, body) = post(app(&pool, &mock, token)).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body, json!({"error": "ClickUp token not set"}));
    }
    assert!(mock.server.received_requests().await.unwrap().is_empty());
}

#[tokio::test]
async fn a_second_request_while_one_runs_gets_409() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    let mock = env().await;
    Mock::given(method("GET"))
        .and(path("/v2/team"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"teams": [{"id": TEAM}]}))
                .set_delay(Duration::from_millis(600)),
        )
        .with_priority(1)
        .mount(&mock.server)
        .await;
    let router = app(&pool, &mock, Some("test-token"));
    let first = tokio::spawn(post(router.clone()));
    tokio::time::sleep(Duration::from_millis(200)).await;
    let (status, body) = post(router.clone()).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body, json!({"error": "sync already running"}));
    let (status, _) = first.await.unwrap();
    assert_eq!(status, StatusCode::OK);
    // The lock is free again.
    let (status, _) = post(router).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn a_clickup_failure_is_a_short_502_and_frees_the_lock() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    let mock = env().await;
    Mock::given(method("GET"))
        .and(path("/v2/team"))
        .respond_with(ResponseTemplate::new(401).set_body_string("secret-token-xyz"))
        .with_priority(1)
        .mount(&mock.server)
        .await;
    let router = app(&pool, &mock, Some("secret-token-xyz"));
    for _ in 0..2 {
        let (status, body) = post(router.clone()).await;
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert_eq!(body, json!({"error": "ClickUp answered 401"}));
    }
}

#[tokio::test]
async fn the_endpoint_is_not_shadowed_by_the_api_catch_all() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    let mock = env().await;
    let (status, _) = post(app(&pool, &mock, None)).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    let response = app(&pool, &mock, None)
        .oneshot(
            Request::post("/api/clickup/other")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn the_build_check_applies_to_the_sync_post() {
    let seed = seeded().await;
    let pool = seed.pool.clone();
    let mock = env().await;
    let clickup = ClickupSync::new(Some("t".into()), &mock.server.uri(), None);
    let router = block::server::router_full(pool.clone(), None, 100, Some(clickup), None, None);
    let (status, _) = post(router).await;
    assert_eq!(status, StatusCode::UPGRADE_REQUIRED);
}

#[tokio::test]
async fn an_occurrence_made_by_both_apps_becomes_one_task_and_the_series_moves_on() {
    let seed = seeded().await;
    let base = NOW_MS + DAY;
    for (id, name, status) in [
        ("11111111-1111-5111-8111-111111111111", "Gym", "cancelled"),
        ("22222222-2222-5222-8222-222222222222", "Run", "todo"),
        ("33333333-3333-7333-8333-333333333333", "By hand", "todo"),
    ] {
        sqlx::query(
            "INSERT INTO items (person_id, id, container_id, name, status, start_at, created_at, \
             updated_at) SELECT person_id, ?1, id, ?2, ?3, ?4, ?5, \
             CASE ?2 WHEN 'Run' THEN 5 ELSE ?5 END \
             FROM containers WHERE clickup_id = 'l1'",
        )
        .bind(id)
        .bind(name)
        .bind(status)
        .bind(base)
        .bind(NOW_MS - 1000)
        .execute(&seed.pool)
        .await
        .unwrap();
    }
    exec(
        &seed.pool,
        "INSERT INTO recurrences (person_id, id, item_id, rule, anchor_at, created_at, \
         updated_at) \
         VALUES ((SELECT id FROM people), 'r', '22222222-2222-5222-8222-222222222222', '{}', 1, \
         1, 1)",
    )
    .await;
    let mock = env().await;
    let dated = |id: &str, name: &str, at: i64, status: (&str, &str)| {
        let mut t = task(id, name, NOW_MS - 5000, "l1");
        t["start_date"] = json!(at.to_string());
        t["status"] = json!({"status": status.0, "type": status.1});
        t
    };
    mount_tasks(
        &mock,
        vec![
            dated("g", "Gym", base, ("to do", "open")),
            dated("r1", "Run", base, ("complete", "closed")),
            dated("r2", "Run", base + DAY, ("to do", "open")),
            dated("h", "By hand", base, ("to do", "open")),
        ],
    )
    .await;
    mount_entries(&mock, vec![]).await;
    sync(&seed.pool, &mock).await;

    let live = "SELECT group_concat(status || ':' || coalesce(clickup_id, '-'), ' ') FROM \
                (SELECT * FROM items WHERE name = ? AND deleted_at IS NULL ORDER BY start_at, id)";
    assert_eq!(scalar(&seed.pool, live, "Gym").await, "cancelled:g");
    assert_eq!(scalar(&seed.pool, live, "Run").await, "complete:r1 todo:r2");
    assert!(scalar(&seed.pool, live, "By hand").await.contains("todo:-"));
    let head = "SELECT i.clickup_id FROM recurrences r JOIN items i ON i.id = r.item_id \
                WHERE r.id = ?";
    assert_eq!(scalar(&seed.pool, head, "r").await, "r2");

    let before = rev_counter(&seed.pool).await;
    sync(&seed.pool, &mock).await;
    assert_eq!(rev_counter(&seed.pool).await, before);
}
