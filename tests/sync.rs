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
    assert_eq!((status, body), (StatusCode::OK, json!({"ok": true})));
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
        "INSERT INTO containers (id, name, created_at, updated_at, clickup_id) \
         VALUES ('x', 'X', 1, 1, 'cu1')",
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
    assert!(app.pull(0).await["changes"].as_object().unwrap().is_empty());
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
            "INSERT INTO containers (id, name, created_at, updated_at) VALUES (?, ?, 1, 1)",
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
async fn db_id_survives_reopening_the_database() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("block.db");
    let before = block::db::open(&path).await.unwrap();
    let first = block::sync::pull(&before, 0).await.unwrap()["db_id"].clone();
    before.close().await;
    let after = block::db::open(&path).await.unwrap();
    assert_eq!(block::sync::pull(&after, 0).await.unwrap()["db_id"], first);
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
        "INSERT INTO views (id, clickup_id, location_kind, name, type, settings, created_at, \
         updated_at) VALUES ('v1', 'cu-v1', 'team', 'Release', 'list', '{\"sorting\":[]}', 1, 1)",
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
