#![allow(dead_code)]

use std::sync::Arc;
use std::time::Duration;

use block::clickup::client::{Client, ClientConfig, Sleeper};
use block::clickup::import::{self, ImportOptions, Summary};
use serde_json::{Value, json};
use sqlx::SqlitePool;
use wiremock::matchers::{method, path, path_regex, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

/// 2026-12-18T00:00:00Z
pub const NOW_MS: i64 = 1_797_552_000_000;
/// 2026-12-17T00:00:00Z
pub const YESTERDAY_MS: i64 = 1_797_465_600_000;
pub const TEAM: &str = "4659381";
pub const USER: i64 = 183;

pub struct Env {
    pub server: MockServer,
    pub pool: SqlitePool,
    pub dir: tempfile::TempDir,
}

/// A mock ClickUp with empty answers for every endpoint (lowest priority), so each test only
/// mounts the data it is about.
pub async fn env() -> Env {
    let server = MockServer::start().await;
    let fallbacks: [(&str, Value); 9] = [
        (
            "^/v2/team$",
            json!({"teams": [{"id": TEAM, "name": "Nemo Notus"}]}),
        ),
        (
            "^/v2/user$",
            json!({"user": {"id": USER, "username": "nemo"}}),
        ),
        ("^/v2/team/[^/]+/space$", json!({"spaces": []})),
        ("^/v2/space/[^/]+/folder$", json!({"folders": []})),
        ("^/v2/(space|folder)/[^/]+/list$", json!({"lists": []})),
        (
            "^/v2/list/[^/]+/task$",
            json!({"tasks": [], "last_page": true}),
        ),
        (
            "^/v2/team/[^/]+/task$",
            json!({"tasks": [], "last_page": true}),
        ),
        ("^/v2/list/[^/]+/field$", json!({"fields": []})),
        ("^/v2/team/[^/]+/time_entries$", json!({"data": []})),
    ];
    for (pattern, body) in fallbacks {
        Mock::given(method("GET"))
            .and(path_regex(pattern))
            .respond_with(ResponseTemplate::new(200).set_body_json(body))
            .with_priority(200)
            .mount(&server)
            .await;
    }
    Mock::given(method("GET"))
        .and(path_regex("^/v2/task/[^/]+$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"attachments": []})))
        .with_priority(200)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path_regex("^/v2/task/[^/]+/comment$"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"comments": []})))
        .with_priority(200)
        .mount(&server)
        .await;
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    Env { server, pool, dir }
}

pub fn client(env: &Env) -> Client {
    let sleeper: Sleeper = Arc::new(|_| Box::pin(async {}));
    let mut config = ClientConfig::new(&env.server.uri(), "test-token");
    config.rate_per_minute = 0;
    config.backoff_base = Duration::ZERO;
    Client::new(config)
        .unwrap()
        .with_sleeper(sleeper)
        .with_clock(Arc::new(|| NOW_MS))
}

pub fn options() -> ImportOptions {
    ImportOptions {
        team: None,
        since: Some(YESTERDAY_MS),
        views_only: false,
        now_ms: NOW_MS,
    }
}

pub async fn run(env: &Env) -> Summary {
    import::run(&client(env), &env.pool, &options())
        .await
        .unwrap()
}

/// Mounts a JSON answer for a path and exact query parameters.
pub async fn mount(env: &Env, url_path: &str, query: &[(&str, &str)], body: Value) {
    let mut mock = Mock::given(method("GET")).and(path(url_path));
    for (key, value) in query {
        mock = mock.and(query_param(*key, *value));
    }
    mock.respond_with(ResponseTemplate::new(200).set_body_json(body))
        .mount(&env.server)
        .await;
}

/// Mounts the `archived=false` and `archived=true` answers of a listing endpoint.
pub async fn mount_archived_pair(env: &Env, url_path: &str, active: Value, archived: Value) {
    mount(env, url_path, &[("archived", "false")], active).await;
    mount(env, url_path, &[("archived", "true")], archived).await;
}

pub async fn count(pool: &SqlitePool, table: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}")))
        .fetch_one(pool)
        .await
        .unwrap()
}

/// The id of the only person of a new database.
pub async fn owner(pool: &SqlitePool) -> String {
    block::people::owner_id(pool).await.unwrap()
}
