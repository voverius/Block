//! ClickUp views: location, rank, normalised settings, idempotent re-runs, soft deletes.

mod common;

use block::clickup::import;
use common::*;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use wiremock::matchers::{method, path};
use wiremock::{Mock, ResponseTemplate};

const FIELD: &str = "9ee85a7d-5ac1-4d29-a5ed-8baba0f066c4";

fn view(id: &str, name: &str, kind: &str, order: i64) -> Value {
    json!({
        "id": id, "name": name, "type": kind, "orderindex": order,
        "parent": {"id": "l1", "type": 6},
        "grouping": {"field": "status", "dir": -1, "collapsed": ["l1_Closed"], "ignore": false},
        "sorting": {"fields": [{"field": "dueDate", "dir": 1, "idx": 0}]},
        "filters": {"op": "AND", "search": "", "show_closed": false, "fields": [
            {"field": "location", "op": "ANY", "idx": 0,
             "values": [{"id": "f1", "type": "category"}, {"id": "nope", "type": "space"}]}]},
        "columns": {"fields": [
            {"field": format!("cf_{FIELD}"), "idx": 1, "width": 100, "hidden": false,
             "calculation": {"func": "sum", "unit": "", "groups": []}},
            {"field": "name", "idx": 0, "width": 350, "hidden": true}]},
        "settings": {"show_subtasks": 3, "show_closed_subtasks": false, "show_images": true}
    })
}

fn answer(views: Vec<Value>, required: Value) -> Value {
    json!({"views": views, "required_views": required})
}

async fn mount_view_answer(env: &Env, url: &str, body: Value, priority: u8) {
    Mock::given(method("GET"))
        .and(path(url))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .with_priority(priority)
        .mount(&env.server)
        .await;
}

/// Space `s1` > folder `f1` > list `l1` with a custom field and views at every level.
async fn mount_tree(env: &Env, priority: u8, list_name: &str) {
    let space = json!({"id": "s1", "name": "Work", "archived": false});
    let archived = json!({"id": "s2", "name": "Old", "archived": true});
    mount_archived_pair(
        env,
        &format!("/v2/team/{TEAM}/space"),
        json!({"spaces": [space]}),
        json!({"spaces": [archived]}),
    )
    .await;
    let folder = json!({"id": "f1", "name": "Projects", "orderindex": 0, "hidden": false,
                        "archived": false, "parent_folder": null});
    mount_archived_pair(
        env,
        "/v2/space/s1/folder",
        json!({"folders": [folder]}),
        json!({"folders": []}),
    )
    .await;
    let list = json!({"id": "l1", "name": "Coding", "orderindex": 1, "archived": false});
    mount_archived_pair(
        env,
        "/v2/folder/f1/list",
        json!({"lists": [list]}),
        json!({"lists": []}),
    )
    .await;
    mount(
        env,
        "/v2/list/l1/field",
        &[],
        json!({"fields": [{"id": FIELD, "name": "Price", "type": "currency",
                           "type_config": {}}]}),
    )
    .await;
    let team = answer(vec![view("t-1", "Everything", "list", 0)], json!({}));
    mount_view_answer(env, &format!("/v2/team/{TEAM}/view"), team, priority).await;
    let space = answer(vec![view("s-1", "Space board", "board", 0)], json!({}));
    mount_view_answer(env, "/v2/space/s1/view", space, priority).await;
    let old = answer(
        vec![],
        json!({"list": view("6-s2-1", "Old list", "list", 0)}),
    );
    mount_view_answer(env, "/v2/space/s2/view", old, priority).await;
    let folder = answer(vec![view("f-1", "Folder cal", "calendar", 0)], json!({}));
    mount_view_answer(env, "/v2/folder/f1/view", folder, priority).await;
    let custom = vec![
        view("4e65n-1507", list_name, "board", 1),
        view("4e65n-2167", "Release - Current", "list", 2),
        view("4e65n-2575", "Releases - All", "list", 3),
        view("4e65n-9999", "Chat", "conversation", 4),
        view("4e65n-8888", "Timeline", "gantt", 5),
    ];
    let required = json!({
        "list": view("6-l1-1", "Entire", "list", 2), "board": null, "calendar": null,
        "overview": view("6-l1-2", "Overview", "location_overview", 0)
    });
    mount_view_answer(env, "/v2/list/l1/view", answer(custom, required), priority).await;
}

type Row = (String, String, String, f64, Option<String>, Option<i64>);

async fn rows(pool: &SqlitePool, kind: &str) -> Vec<Row> {
    sqlx::query_as(
        "SELECT v.name, v.type, v.location_kind, v.position, c.name, v.deleted_at \
         FROM views v LEFT JOIN containers c ON c.id = v.location_id \
         WHERE v.location_kind = ? ORDER BY v.position",
    )
    .bind(kind)
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn revs(pool: &SqlitePool) -> Vec<(String, i64)> {
    sqlx::query_as("SELECT clickup_id, rev FROM views ORDER BY clickup_id")
        .fetch_all(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn views_land_at_their_location_in_rank_order() {
    let env = env().await;
    mount_tree(&env, 5, "Board").await;
    let summary = run(&env).await;

    let names: Vec<(String, String, f64, Option<String>)> = rows(&env.pool, "list")
        .await
        .into_iter()
        .map(|row| (row.0, row.1, row.3, row.4))
        .collect();
    let coding = |name: &str, kind: &str, position: f64| {
        (
            name.to_string(),
            kind.to_string(),
            position,
            Some("Coding".to_string()),
        )
    };
    assert_eq!(
        names,
        vec![
            coding("Release - Current", "list", 0.0),
            coding("Entire", "list", 1.0),
            coding("Releases - All", "list", 2.0),
            coding("Board", "board", 3.0),
            coding("Timeline", "other", 4.0),
        ]
    );
    let team = rows(&env.pool, "team").await;
    assert_eq!(
        (team.len(), team[0].0.as_str(), team[0].4.clone()),
        (1, "Everything", None)
    );
    assert_eq!(rows(&env.pool, "space").await.len(), 2);
    let folder = rows(&env.pool, "folder").await;
    assert_eq!(
        (folder[0].0.as_str(), folder[0].1.as_str()),
        ("Folder cal", "calendar")
    );
    assert_eq!(summary.counts["views"], 9);
    assert!(count(&env.pool, "clickup_raw").await > 0);
    let raw: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM clickup_raw WHERE kind IN ('view', 'list_views', 'team_views')",
    )
    .fetch_one(&env.pool)
    .await
    .unwrap();
    assert_eq!(raw, 9 + 2);
}

#[tokio::test]
async fn view_settings_map_fields_and_locations_to_block_ids() {
    let env = env().await;
    mount_tree(&env, 5, "Board").await;
    run(&env).await;

    let field: String = sqlx::query_scalar("SELECT id FROM field_defs WHERE clickup_id = ?")
        .bind(FIELD)
        .fetch_one(&env.pool)
        .await
        .unwrap();
    let folder: String = sqlx::query_scalar("SELECT id FROM containers WHERE clickup_id = 'f1'")
        .fetch_one(&env.pool)
        .await
        .unwrap();
    let text: String =
        sqlx::query_scalar("SELECT settings FROM views WHERE clickup_id = '4e65n-2167'")
            .fetch_one(&env.pool)
            .await
            .unwrap();
    let settings: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(settings["grouping"]["collapsed"], json!(["l1_Closed"]));
    assert_eq!(settings["columns"][0]["field"], "name");
    assert_eq!(settings["columns"][1]["field"], format!("cf:{field}"));
    assert_eq!(settings["columns"][1]["calc"], "sum");
    assert_eq!(
        settings["filters"]["fields"][0]["values"],
        json!([{"id": folder, "type": "category"}])
    );
    assert_eq!(settings["settings"]["show_subtasks"], 3);
}

#[tokio::test]
async fn a_second_run_writes_nothing_and_a_rename_bumps_only_that_view() {
    let env = env().await;
    mount_tree(&env, 5, "Board").await;
    run(&env).await;
    let first = revs(&env.pool).await;
    run(&env).await;
    assert_eq!(revs(&env.pool).await, first);

    mount_tree(&env, 1, "Kanban").await;
    run(&env).await;
    let after = revs(&env.pool).await;
    let changed: Vec<&str> = first
        .iter()
        .zip(&after)
        .filter(|(before, now)| before != now)
        .map(|(_, now)| now.0.as_str())
        .collect();
    assert_eq!(changed, vec!["4e65n-1507"]);
}

#[tokio::test]
async fn a_view_gone_from_clickup_is_soft_deleted_and_revived_when_it_returns() {
    let env = env().await;
    mount_tree(&env, 5, "Board").await;
    run(&env).await;

    let trimmed = answer(
        vec![view("4e65n-2167", "Release - Current", "list", 2)],
        json!({}),
    );
    mount_view_answer(&env, "/v2/list/l1/view", trimmed, 2).await;
    run(&env).await;
    let gone: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM views WHERE location_kind = 'list' AND deleted_at IS NOT NULL \
         ORDER BY name",
    )
    .fetch_all(&env.pool)
    .await
    .unwrap();
    assert_eq!(gone, vec!["Board", "Entire", "Releases - All", "Timeline"]);

    mount_tree(&env, 1, "Board").await;
    run(&env).await;
    assert_eq!(count_deleted(&env.pool).await, 0);
}

async fn count_deleted(pool: &SqlitePool) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM views WHERE deleted_at IS NOT NULL")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn views_only_reads_the_hierarchy_from_the_database() {
    let env = env().await;
    mount_tree(&env, 5, "Board").await;
    run(&env).await;
    sqlx::query("DELETE FROM views")
        .execute(&env.pool)
        .await
        .unwrap();

    let before = env.server.received_requests().await.unwrap().len();
    let mut chosen = options();
    chosen.views_only = true;
    import::run(&client(&env), &env.pool, &chosen)
        .await
        .unwrap();
    assert_eq!(count(&env.pool, "views").await, 9);
    let requested: Vec<String> = env
        .server
        .received_requests()
        .await
        .unwrap()
        .iter()
        .skip(before)
        .map(|request| request.url.path().to_string())
        .collect();
    assert!(
        requested
            .iter()
            .all(|url| url.ends_with("/view") || url == "/v2/team")
    );
}
