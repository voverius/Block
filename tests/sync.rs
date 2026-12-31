use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

struct App {
    router: Router,
    pool: sqlx::SqlitePool,
    _dir: tempfile::TempDir,
}

async fn app() -> App {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    let router = block::server::router(pool.clone(), None);
    App {
        router,
        pool,
        _dir: dir,
    }
}

impl App {
    async fn call(&self, request: Request<Body>) -> (StatusCode, Value) {
        let response = self.router.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    async fn get(&self, uri: &str) -> (StatusCode, Value) {
        self.call(Request::get(uri).body(Body::empty()).unwrap())
            .await
    }

    async fn push(&self, changes: Value) -> (StatusCode, Value) {
        let body = json!({ "changes": changes }).to_string();
        let request = Request::post("/api/sync")
            .header("content-type", "application/json")
            .body(Body::from(body))
            .unwrap();
        self.call(request).await
    }

    async fn pull(&self, since: i64) -> Value {
        let (status, body) = self.get(&format!("/api/sync?since={since}")).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }
}

fn container(id: &str, name: &str, updated_at: i64) -> Value {
    json!({"id": id, "name": name, "created_at": 1, "updated_at": updated_at})
}

#[tokio::test]
async fn health_reports_ok() {
    let (status, body) = app().await.get("/api/health").await;
    assert_eq!(
        (status, body),
        (
            StatusCode::OK,
            json!({"ok": true, "min_build": 0, "version": env!("CARGO_PKG_VERSION")})
        )
    );
}

#[tokio::test]
async fn pull_returns_only_rows_after_since_and_the_current_rev() {
    let app = app().await;
    let (status, pushed) = app
        .push(json!({"containers": [container("a", "A", 10)]}))
        .await;
    assert_eq!(status, StatusCode::OK, "{pushed}");
    let mid = pushed["rev"].as_i64().unwrap();
    app.push(json!({"containers": [container("b", "B", 10)]}))
        .await;
    let all = app.pull(0).await;
    let ids: Vec<&str> = all["changes"]["containers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["a", "b"]);
    let later = app.pull(mid).await;
    let rows = later["changes"]["containers"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["id"], "b");
    assert_eq!(rows[0]["rev"], later["rev"]);
    assert!(rows[0]["clickup_id"].is_null());
    let none = app.pull(later["rev"].as_i64().unwrap()).await;
    assert!(none["changes"].as_object().unwrap().is_empty());
}

#[tokio::test]
async fn pull_rejects_a_missing_or_bad_since() {
    let app = app().await;
    let (status, body) = app.get("/api/sync").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["error"].is_string());
    let (status, _) = app.get("/api/sync?since=abc").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn rows_written_outside_the_api_are_pulled_too_without_clickup_raw() {
    let app = app().await;
    sqlx::query(
        "INSERT INTO containers (person_id, id, name, created_at, updated_at, clickup_id) \
         VALUES ((SELECT id FROM people), 'x', 'X', 1, 1, 'cu1')",
    )
    .execute(&app.pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO clickup_raw VALUES ('space', 'cu1', '{}', 1)")
        .execute(&app.pool)
        .await
        .unwrap();
    let body = app.pull(0).await;
    assert_eq!(body["changes"]["containers"][0]["clickup_id"], "cu1");
    assert!(body["changes"].get("clickup_raw").is_none());
}

#[tokio::test]
async fn json_columns_travel_as_json_values() {
    let app = app().await;
    let def = json!({"id": "d", "name": "F", "type": "drop_down", "created_at": 1,
        "updated_at": 1, "config": {"options": [1, 2]}});
    let (status, body) = app.push(json!({"field_defs": [def]})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let stored: String = sqlx::query_scalar("SELECT config FROM field_defs")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(stored, r#"{"options":[1,2]}"#);
    let pulled = app.pull(0).await;
    assert_eq!(
        pulled["changes"]["field_defs"][0]["config"],
        json!({"options": [1, 2]})
    );
}

async fn name_of(app: &App, id: &str) -> String {
    sqlx::query_scalar("SELECT name FROM containers WHERE id = ?")
        .bind(id)
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn push_is_last_writer_wins_on_updated_at() {
    let app = app().await;
    app.push(json!({"containers": [container("a", "old", 10)]}))
        .await;
    app.push(json!({"containers": [container("a", "newer", 20)]}))
        .await;
    assert_eq!(name_of(&app, "a").await, "newer");
    let before = app.pull(0).await["rev"].clone();
    let (status, body) = app
        .push(json!({"containers": [container("a", "stale", 15)]}))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(name_of(&app, "a").await, "newer");
    assert_eq!(body["rev"], before, "an ignored row must not bump rev");
    app.push(json!({"containers": [container("a", "tie", 20)]}))
        .await;
    assert_eq!(name_of(&app, "a").await, "tie");
}

#[tokio::test]
async fn soft_delete_propagates_through_pull() {
    let app = app().await;
    let (_, first) = app
        .push(json!({"containers": [container("a", "A", 10)]}))
        .await;
    let mut gone = container("a", "A", 20);
    gone["deleted_at"] = json!(20);
    app.push(json!({"containers": [gone]})).await;
    let body = app.pull(first["rev"].as_i64().unwrap()).await;
    assert_eq!(body["changes"]["containers"][0]["deleted_at"], 20);
}

#[tokio::test]
async fn clickup_id_and_rev_are_not_writable_and_unknown_columns_are_ignored() {
    let app = app().await;
    let mut row = container("a", "A", 10);
    row["clickup_id"] = json!("evil");
    row["rev"] = json!(999_999);
    row["bogus"] = json!(1);
    let (status, body) = app.push(json!({"containers": [row]})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["rev"].as_i64().unwrap() < 999_999);
    let pulled = app.pull(0).await;
    let stored = &pulled["changes"]["containers"][0];
    assert!(stored["clickup_id"].is_null());
    assert!(stored.get("bogus").is_none());
    let mut update = container("a", "B", 20);
    update["clickup_id"] = json!("evil");
    app.push(json!({"containers": [update]})).await;
    let id: Option<String> = sqlx::query_scalar("SELECT clickup_id FROM containers")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(id, None);
}

#[tokio::test]
async fn push_rejects_tables_outside_the_whitelist_with_400() {
    let app = app().await;
    for table in ["clickup_raw", "sqlite_master", "nope", "rev_counter"] {
        let (status, body) = app.push(json!({ table: [{"kind": "x"}] })).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{table}");
        assert!(body["error"].as_str().unwrap().contains(table));
    }
}

#[tokio::test]
async fn push_rejects_malformed_bodies_and_rows() {
    let app = app().await;
    let bad = [
        json!({"containers": "x"}),
        json!({"containers": [1]}),
        json!({"containers": [{"name": "no id", "updated_at": 1}]}),
        json!({"containers": [{"id": "a", "name": "n"}]}),
    ];
    for changes in bad {
        let (status, _) = app.push(changes.clone()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{changes}");
    }
    let request = Request::post("/api/sync")
        .header("content-type", "application/json")
        .body(Body::from("not json"))
        .unwrap();
    let (status, body) = app.call(request).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["error"].is_string());
}

#[tokio::test]
async fn a_failing_row_rolls_back_the_whole_push() {
    let app = app().await;
    let bad = json!({"id": "i", "container_id": "missing", "name": "n", "created_at": 1,
        "updated_at": 1});
    let (status, body) = app
        .push(json!({"containers": [container("a", "A", 1)], "items": [bad]}))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let changes = app.pull(0).await["changes"].clone();
    assert!(changes["containers"].is_null() && changes["items"].is_null());
}

#[tokio::test]
async fn junction_rows_sync_by_composite_key() {
    let app = app().await;
    let item = json!({"id": "i", "container_id": "a", "name": "n", "created_at": 1,
        "updated_at": 1});
    let tag = json!({"id": "t", "name": "t", "created_at": 1, "updated_at": 1});
    let link = json!({"item_id": "i", "tag_id": "t", "updated_at": 5});
    let (status, body) = app
        .push(
            json!({"containers": [container("a", "A", 1)], "items": [item],
            "tags": [tag], "item_tags": [link]}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let unlink = json!({"item_id": "i", "tag_id": "t", "updated_at": 6, "deleted_at": 6});
    app.push(json!({"item_tags": [unlink]})).await;
    let pulled = app.pull(0).await;
    let rows = pulled["changes"]["item_tags"].as_array().unwrap();
    assert_eq!((rows.len(), &rows[0]["deleted_at"]), (1, &json!(6)));
}

#[tokio::test]
async fn unknown_api_paths_are_json_404() {
    let (status, body) = app().await.get("/api/nope").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body["error"].is_string());
}

#[tokio::test]
async fn recurrences_and_reminders_sync_with_their_rule_as_json() {
    let app = app().await;
    let item = json!({"id": "i", "container_id": "a", "name": "Gym", "created_at": 1,
        "updated_at": 1});
    let series = json!({"id": "s", "item_id": "i", "anchor_at": 10, "generated": 0,
        "created_at": 1, "updated_at": 1, "rule": {"every": 1, "unit": "week"}});
    let reminder = json!({"id": "r", "item_id": "i", "kind": "before_start", "offset_ms": 600000,
        "title": "Gym", "created_at": 1, "updated_at": 1});
    let (status, body) = app
        .push(
            json!({"containers": [container("a", "A", 1)], "items": [item],
            "recurrences": [series], "reminders": [reminder]}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let pulled = app.pull(0).await;
    let rule = &pulled["changes"]["recurrences"][0]["rule"];
    assert_eq!(rule, &json!({"every": 1, "unit": "week"}));
    assert_eq!(pulled["changes"]["reminders"][0]["offset_ms"], 600000);
    assert!(pulled["changes"]["reminders"][0]["rev"].as_i64().unwrap() > 1);
}

#[tokio::test]
async fn a_reminder_with_an_unknown_kind_is_rejected() {
    let app = app().await;
    let bad = json!({"id": "r", "kind": "whenever", "created_at": 1, "updated_at": 1});
    let (status, _) = app.push(json!({"reminders": [bad]})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn compresses_responses_when_the_client_accepts_it() {
    let app = app().await;
    for n in 0..50 {
        sqlx::query(
            "INSERT INTO containers (person_id, id, name, created_at, updated_at) \
             VALUES ((SELECT id FROM people), ?, ?, 1, 1)",
        )
        .bind(format!("c{n}"))
        .bind(format!("A reasonably long container name number {n}"))
        .execute(&app.pool)
        .await
        .unwrap();
    }
    for (accept, expected) in [
        ("gzip", Some("gzip")),
        ("br", Some("br")),
        ("identity", None),
    ] {
        let response = app
            .router
            .clone()
            .oneshot(
                Request::get("/api/sync?since=0")
                    .header("accept-encoding", accept)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let encoding = response.headers().get("content-encoding");
        assert_eq!(encoding.map(|v| v.to_str().unwrap()), expected, "{accept}");
    }
}

#[tokio::test]
async fn pull_and_push_return_a_stable_db_id() {
    let app = app().await;
    let first = app.pull(0).await;
    let id = first["db_id"].as_str().expect("db_id in pull");
    assert_eq!(id.len(), 32);
    assert!(id.chars().all(|c| c.is_ascii_hexdigit()));
    let (_, pushed) = app
        .push(json!({"containers": [container("a", "A", 10)]}))
        .await;
    assert_eq!(pushed["db_id"], first["db_id"]);
    assert_eq!(app.pull(0).await["db_id"], first["db_id"]);
}

#[tokio::test]
async fn every_new_database_gets_its_own_db_id() {
    let (one, two) = (app().await, app().await);
    assert_ne!(one.pull(0).await["db_id"], two.pull(0).await["db_id"]);
}

#[tokio::test]
async fn a_push_for_another_database_writes_nothing() {
    let app = app().await;
    let body = json!({"changes": {"containers": [container("a", "A", 10)]}}).to_string();
    let own = app.pull(0).await["db_id"].as_str().unwrap().to_string();
    for (id, status, rows) in [
        ("other", StatusCode::CONFLICT, 0),
        (&own, StatusCode::OK, 1),
    ] {
        let request = Request::post("/api/sync")
            .header("content-type", "application/json")
            .header("x-block-db", id)
            .body(Body::from(body.clone()))
            .unwrap();
        let (got, answer) = app.call(request).await;
        assert_eq!(got, status, "{answer}");
        if status == StatusCode::CONFLICT {
            assert_eq!(answer, json!({"error": "database"}));
        }
        let stored: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM containers")
            .fetch_one(&app.pool)
            .await
            .unwrap();
        assert_eq!(stored, rows);
    }
}

#[tokio::test]
async fn db_id_survives_reopening_the_database() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("block.db");
    let before = block::db::open(&path).await.unwrap();
    let owner = block::people::owner_id(&before).await.unwrap();
    let first = block::sync::pull(&before, &owner, 0).await.unwrap()["db_id"].clone();
    before.close().await;
    let after = block::db::open(&path).await.unwrap();
    assert_eq!(
        block::sync::pull(&after, &owner, 0).await.unwrap()["db_id"],
        first
    );
}

#[tokio::test]
async fn report_cards_sync_with_their_json_config_and_a_rev() {
    let app = app().await;
    let card = json!({"id": "c1", "title": "2025", "position": 1.0,
        "config": {"levels": ["space", "task"], "planned": true},
        "created_at": 1, "updated_at": 5});
    let (status, pushed) = app.push(json!({"report_cards": [card]})).await;
    assert_eq!(status, StatusCode::OK, "{pushed}");
    let pulled = app.pull(0).await;
    let rows = pulled["changes"]["report_cards"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["config"]["levels"], json!(["space", "task"]));
    assert_eq!(rows[0]["rev"], pulled["rev"]);
    let edit = json!({"id": "c1", "title": "2025 b", "position": 1.0, "config": {},
        "created_at": 1, "updated_at": 9});
    app.push(json!({"report_cards": [edit]})).await;
    let again = app.pull(pushed["rev"].as_i64().unwrap()).await;
    assert_eq!(again["changes"]["report_cards"][0]["title"], "2025 b");
}

#[tokio::test]
async fn a_view_edited_on_a_client_syncs_its_settings_and_keeps_its_clickup_id() {
    let app = app().await;
    sqlx::query(
        "INSERT INTO views (person_id, id, clickup_id, location_kind, name, type, settings, \
         created_at, \
         updated_at) VALUES ((SELECT id FROM people), 'v1', 'cu-v1', 'team', 'Release', 'list', \
         '{\"sorting\":[]}', 1, 1)",
    )
    .execute(&app.pool)
    .await
    .unwrap();
    let edit = json!({"id": "v1", "clickup_id": null, "location_kind": "team",
        "location_id": null, "name": "Release", "type": "list", "position": 0.0,
        "settings": {"sorting": [{"field": "dueDate", "dir": -1}]},
        "created_at": 1, "updated_at": 9, "deleted_at": null});
    let (status, body) = app.push(json!({"views": [edit]})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let pulled = app.pull(0).await;
    let view = &pulled["changes"]["views"][0];
    assert_eq!(view["settings"]["sorting"][0]["field"], "dueDate");
    assert_eq!(view["clickup_id"], "cu-v1");
}

#[tokio::test]
async fn a_location_icon_and_favourite_sync() {
    let app = app().await;
    let mut row = container("a", "A", 10);
    row["icon"] = json!("rocket");
    row["favorite"] = json!(1);
    let (status, body) = app.push(json!({"containers": [row]})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let pulled = app.pull(0).await;
    let got = &pulled["changes"]["containers"][0];
    assert_eq!(got["icon"], "rocket");
    assert_eq!(got["favorite"], 1);
    app.push(json!({"containers": [container("b", "B", 10)]}))
        .await;
    let pulled = app.pull(0).await;
    let b = pulled["changes"]["containers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == "b")
        .cloned()
        .unwrap();
    assert_eq!(b["favorite"], 0);
    assert!(b["icon"].is_null());
}

async fn gated(min_build: u64) -> (Router, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    (block::server::router_with(pool, None, min_build), dir)
}

async fn send_push(router: &Router, build: Option<&str>, rows: Value) -> (StatusCode, Value) {
    let mut request = Request::post("/api/sync").header("content-type", "application/json");
    if let Some(build) = build {
        request = request.header("x-block-build", build);
    }
    let body = json!({ "changes": rows }).to_string();
    let response = router
        .clone()
        .oneshot(request.body(Body::from(body)).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn pushes_from_a_build_older_than_the_minimum_are_refused() {
    let (router, _dir) = gated(100).await;
    let rows = json!({"containers": [container("a", "A", 10)]});
    for build in [None, Some("99"), Some("junk"), Some("")] {
        let (status, body) = send_push(&router, build, rows.clone()).await;
        assert_eq!(status, StatusCode::UPGRADE_REQUIRED, "{build:?} {body}");
        assert_eq!(body["min_build"], 100);
    }
    let pulled = router
        .clone()
        .oneshot(
            Request::get("/api/sync?since=0")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(pulled.status(), StatusCode::OK, "reads stay allowed");
    let bytes = pulled.into_body().collect().await.unwrap().to_bytes();
    let pulled: Value = serde_json::from_slice(&bytes).unwrap();
    assert!(
        pulled["changes"]["containers"].is_null(),
        "nothing was written"
    );
}

#[tokio::test]
async fn pushes_from_the_minimum_build_or_newer_go_through() {
    let (router, _dir) = gated(100).await;
    for (i, build) in ["100", "101"].into_iter().enumerate() {
        let rows = json!({"containers": [container(&format!("c{i}"), "C", 10)]});
        let (status, body) = send_push(&router, Some(build), rows).await;
        assert_eq!(status, StatusCode::OK, "{build} {body}");
    }
}

#[tokio::test]
async fn without_a_minimum_every_push_is_accepted() {
    let (router, _dir) = gated(0).await;
    let rows = json!({"containers": [container("a", "A", 10)]});
    let (status, _) = send_push(&router, None, rows).await;
    assert_eq!(status, StatusCode::OK);
}

#[test]
fn the_minimum_comes_from_the_override_or_the_deployed_bundle() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(block::server::min_build(Some(dir.path()), None), 0);
    std::fs::write(dir.path().join("build.json"), r#"{"id": 1798300000}"#).unwrap();
    assert_eq!(
        block::server::min_build(Some(dir.path()), None),
        1_798_300_000
    );
    assert_eq!(block::server::min_build(Some(dir.path()), Some("7")), 7);
    assert_eq!(block::server::min_build(None, Some("0")), 0);
    assert_eq!(block::server::min_build(None, None), 0);
}

fn routine_rows(updated_at: i64) -> Value {
    json!({
        "routines": [{"id": "series-1", "position": 1.0, "started_on": "2026-12-21",
            "pauses": [{"from": "2026-12-28", "to": null}], "archived": 0,
            "created_at": 1, "updated_at": updated_at}],
        "routine_targets": [{"routine_id": "series-1", "effective_from": "2026-12-21",
            "mode": "weekly", "per_week": 3, "weekdays": 0, "created_at": 1,
            "updated_at": updated_at}],
        "routine_checkins": [{"routine_id": "series-1", "date": "2026-12-22",
            "state": "done", "item_id": "task-1", "source": "task", "created_at": 1,
            "updated_at": updated_at}],
    })
}

#[tokio::test]
async fn routines_targets_and_check_ins_sync_with_pauses_as_json() {
    let app = app().await;
    let (status, body) = app.push(routine_rows(5)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let pulled = app.pull(0).await;
    let changes = &pulled["changes"];
    assert_eq!(
        changes["routines"][0]["pauses"],
        json!([{"from": "2026-12-28", "to": null}])
    );
    assert_eq!(changes["routine_targets"][0]["per_week"], json!(3));
    assert_eq!(changes["routine_checkins"][0]["state"], json!("done"));
    assert!(changes["routine_checkins"][0]["rev"].as_i64().unwrap() > 0);
}

#[tokio::test]
async fn the_same_check_in_from_two_devices_is_one_row() {
    let app = app().await;
    app.push(routine_rows(5)).await;
    // A second device records the same day with a later clock and another task link.
    let again = json!({"routine_checkins": [{"routine_id": "series-1", "date": "2026-12-22",
        "state": "done", "item_id": "task-2", "source": "task", "updated_at": 9}]});
    let (status, body) = app.push(again).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let rows = app.pull(0).await["changes"]["routine_checkins"].clone();
    assert_eq!(rows.as_array().unwrap().len(), 1);
    assert_eq!(rows[0]["item_id"], json!("task-2"));
    // An older retry never overwrites the newer row.
    let stale = json!({"routine_checkins": [{"routine_id": "series-1", "date": "2026-12-22",
        "state": "skipped", "updated_at": 3}]});
    app.push(stale).await;
    let rows = app.pull(0).await["changes"]["routine_checkins"].clone();
    assert_eq!(rows[0]["state"], json!("done"));
}

#[tokio::test]
async fn an_undone_check_in_is_a_soft_delete_that_syncs_and_can_come_back() {
    let app = app().await;
    app.push(routine_rows(5)).await;
    let undo = json!({"routine_checkins": [{"routine_id": "series-1", "date": "2026-12-22",
        "state": "done", "updated_at": 6, "deleted_at": 6}]});
    app.push(undo).await;
    let rows = app.pull(0).await["changes"]["routine_checkins"].clone();
    assert_eq!(rows[0]["deleted_at"], json!(6));
    let redo = json!({"routine_checkins": [{"routine_id": "series-1", "date": "2026-12-22",
        "state": "done", "updated_at": 7, "deleted_at": null}]});
    app.push(redo).await;
    let rows = app.pull(0).await["changes"]["routine_checkins"].clone();
    assert_eq!(
        (rows.as_array().unwrap().len(), &rows[0]["deleted_at"]),
        (1, &json!(null))
    );
}

#[tokio::test]
async fn a_check_in_with_an_unknown_state_or_bad_date_is_rejected() {
    let app = app().await;
    app.push(routine_rows(5)).await;
    for (state, date) in [("migrated", "2026-12-23"), ("done", "tomorrow")] {
        let row = json!({"routine_checkins": [{"routine_id": "series-1", "date": date,
            "state": state, "updated_at": 8}]});
        let (status, _) = app.push(row).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{state} {date}");
    }
}

fn entry(id: &str) -> Value {
    json!({"id": id, "start_at": 1, "updated_at": 10})
}

fn tag(id: &str, updated_at: i64) -> Value {
    json!({"id": id, "name": "deep", "color_fg": null, "color_bg": null,
        "updated_at": updated_at, "deleted_at": null})
}

fn entry_tag(entry: &str, tag: &str, updated_at: i64) -> Value {
    json!({"time_entry_id": entry, "tag_id": tag, "updated_at": updated_at, "deleted_at": null})
}

/// The rows of a table that are not deleted, as the given columns joined by a space.
async fn live(app: &App, table: &str, columns: &[&str]) -> Vec<String> {
    let body = app.pull(0).await;
    let mut rows: Vec<String> = body["changes"][table]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|row| row["deleted_at"].is_null())
        .map(|row| {
            let values: Vec<String> = columns
                .iter()
                .map(|column| match &row[*column] {
                    Value::String(text) => text.clone(),
                    other => other.to_string(),
                })
                .collect();
            values.join(" ")
        })
        .collect();
    rows.sort();
    rows
}

const LINK: [&str; 2] = ["time_entry_id", "tag_id"];

/// Two devices that each made the tag "deep" for an entry of their own before syncing.
async fn two_devices_one_tag_name() -> App {
    let app = app().await;
    for (device, at) in [("a", 10), ("b", 20)] {
        let entry_id = format!("entry-{device}");
        let tag_id = format!("tag-{device}");
        let (status, body) = app
            .push(json!({
                "time_entries": [entry(&entry_id)],
                "tags": [tag(&tag_id, at)],
                "time_entry_tags": [entry_tag(&entry_id, &tag_id, at)],
            }))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    app
}

#[tokio::test]
async fn the_same_new_tag_from_two_devices_becomes_one_and_stays_on_both_entries() {
    let app = two_devices_one_tag_name().await;
    assert_eq!(live(&app, "tags", &["id", "name"]).await, ["tag-a deep"]);
    assert_eq!(
        live(&app, "time_entry_tags", &LINK).await,
        ["entry-a tag-a", "entry-b tag-a"]
    );
    // The second device learns to drop its own: both of its rows come back deleted, with a
    // time it takes over its own.
    let changes = app.pull(0).await["changes"].clone();
    for (table, column) in [("tags", "id"), ("time_entry_tags", "tag_id")] {
        let rows = changes[table].as_array().unwrap();
        let lost = rows.iter().find(|row| row[column] == "tag-b").unwrap();
        assert_eq!(lost["deleted_at"], 20, "{table}");
        assert_eq!(lost["updated_at"], 20, "{table}");
    }
}

#[tokio::test]
async fn a_tag_id_that_lost_its_name_still_leads_to_the_tag_that_kept_it() {
    let app = two_devices_one_tag_name().await;
    // Queued before the second device heard of it, and sent without the tag.
    let (status, body) = app
        .push(json!({
            "time_entries": [entry("later")],
            "time_entry_tags": [entry_tag("later", "tag-b", 30)],
        }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // The page-hide send and the next sync carry the same rows twice.
    let (status, body) = app.push(json!({"tags": [tag("tag-b", 20)]})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(live(&app, "tags", &["id", "name"]).await, ["tag-a deep"]);
    assert_eq!(
        live(&app, "time_entry_tags", &LINK).await,
        ["entry-a tag-a", "entry-b tag-a", "later tag-a"]
    );
}

#[tokio::test]
async fn a_new_tag_revives_the_deleted_one_of_its_name_and_keeps_its_colour() {
    let app = app().await;
    let mut old = tag("old", 5);
    old["color_bg"] = json!("#123456");
    old["deleted_at"] = json!(5);
    let item = json!({"id": "i", "container_id": "c", "name": "T", "updated_at": 1});
    let (status, body) = app
        .push(json!({"containers": [container("c", "C", 1)], "items": [item], "tags": [old]}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let link = json!({"item_id": "i", "tag_id": "new", "updated_at": 10, "deleted_at": null});
    let (status, body) = app
        .push(json!({"tags": [tag("new", 10)], "item_tags": [link]}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        live(&app, "tags", &["id", "name", "color_bg"]).await,
        ["old deep #123456"]
    );
    assert_eq!(
        live(&app, "item_tags", &["item_id", "tag_id"]).await,
        ["i old"]
    );
}

fn status_row(id: &str, color: &str, updated_at: i64) -> Value {
    json!({"id": id, "container_id": "c", "name": "Doing", "color": color,
        "updated_at": updated_at, "deleted_at": null})
}

#[tokio::test]
async fn the_same_status_from_two_devices_becomes_one_with_the_newer_values() {
    let app = app().await;
    let columns = ["id", "name", "color"];
    let (status, body) = app
        .push(json!({"containers": [container("c", "C", 1)],
            "statuses": [status_row("a", "red", 20)]}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for (row, expected) in [
        (status_row("older", "grey", 10), "a Doing red"),
        (status_row("newer", "blue", 30), "a Doing blue"),
    ] {
        let (status, body) = app.push(json!({"statuses": [row]})).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(live(&app, "statuses", &columns).await, [expected]);
    }
    // Made and removed again on one device: the other one's status stays.
    let mut gone = status_row("undone", "green", 40);
    gone["deleted_at"] = json!(40);
    let (status, body) = app.push(json!({"statuses": [gone]})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(live(&app, "statuses", &columns).await, ["a Doing blue"]);
}
