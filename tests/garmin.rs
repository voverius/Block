//! Garmin figures: read from a copy of the Garmin database, written by the server only and pulled
//! by devices. Every figure here is invented.

use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::body::Body;
use axum::http::Request;
use block::garmin;
use clap::Parser;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection};
use sqlx::{AssertSqlSafe, Connection, SqlitePool};
use tower::ServiceExt;

async fn open() -> (SqlitePool, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    (pool, dir)
}

async fn connect(path: &Path) -> SqliteConnection {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true);
    SqliteConnection::connect_with(&options).await.unwrap()
}

async fn run(conn: &mut SqliteConnection, sql: &str, binds: &[&str]) {
    let mut query = sqlx::query(AssertSqlSafe(sql.to_string()));
    for bind in binds {
        query = query.bind(bind.to_string());
    }
    query.execute(conn).await.unwrap();
}

async fn daily(path: &Path, kind: &str, date: &str, value: Value) {
    let mut conn = connect(path).await;
    let sql = "INSERT OR REPLACE INTO daily VALUES (?, ?, ?, '2026-03-05T08:00:00+00:00')";
    run(&mut conn, sql, &[kind, date, &value.to_string()]).await;
    conn.close().await.unwrap();
}

async fn activity(path: &Path, id: i64, start: &str, value: Value) {
    let mut conn = connect(path).await;
    let sql = "INSERT OR REPLACE INTO activities (id, start_local, type, json, fetched_at) \
               VALUES (CAST(? AS INTEGER), ?, ?, ?, '2026-03-05T08:00:00+00:00')";
    let kind = value["activityType"]["typeKey"].as_str().unwrap_or("other");
    let binds = [&id.to_string(), start, kind, &value.to_string()];
    run(&mut conn, sql, &binds).await;
    conn.close().await.unwrap();
}

/// A small database with the layout the sync script creates.
async fn source(dir: &Path) -> PathBuf {
    let path = dir.join("garmin.db");
    let mut conn = connect(&path).await;
    for sql in [
        "CREATE TABLE daily(kind TEXT, date TEXT, json TEXT, fetched_at TEXT, \
         PRIMARY KEY(kind, date))",
        "CREATE TABLE activities(id INTEGER PRIMARY KEY, start_local TEXT, type TEXT, \
         json TEXT, fetched_at TEXT, detail TEXT, workouts TEXT, fit TEXT)",
        "CREATE TABLE meta(key TEXT PRIMARY KEY, json TEXT, fetched_at TEXT)",
    ] {
        run(&mut conn, sql, &[]).await;
    }
    conn.close().await.unwrap();
    daily(
        &path,
        "user_summary",
        "2026-03-02",
        json!({"calendarDate": "2026-03-02", "totalSteps": 9100, "bmrKilocalories": 1900.0,
            "activeKilocalories": 620.0, "totalKilocalories": 2520.0}),
    )
    .await;
    daily(
        &path,
        "weight",
        "2026-03-02",
        json!({"summaryDate": "2026-03-02", "latestWeight": {"weight": 81400.0}}),
    )
    .await;
    // Only the range kinds for this day, and most of it empty.
    daily(
        &path,
        "daily_summary",
        "2026-03-03",
        json!({"calendarDate": "2026-03-03", "totalSteps": null, "bmrKilocalories": 1900,
            "activeKilocalories": 0, "totalKilocalories": null}),
    )
    .await;
    daily(
        &path,
        "weight_all",
        "2026-03-03",
        json!([{"calendarDate": "2026-03-03", "weight": 81200.0}]),
    )
    .await;
    daily(
        &path,
        "user_summary",
        "2026-03-04",
        json!({"totalSteps": 0}),
    )
    .await;
    daily(&path, "user_summary", "2026-03-05", Value::Null).await;
    activity(
        &path,
        501,
        "2026-03-02 18:05:00",
        json!({"activityId": 501, "activityType": {"typeKey": "strength_training"},
            "duration": 3300.5, "calories": 410.0, "bmrCalories": 80.0, "distance": 0.0, "averageHR": 112.0,
            "maxHR": 156.0}),
    )
    .await;
    path
}

async fn call(pool: &SqlitePool, request: Request<Body>) -> (u16, Value) {
    let app = block::server::router(pool.clone(), None);
    let response = app.oneshot(request).await.unwrap();
    let status = response.status().as_u16();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn changes(pool: &SqlitePool, since: i64) -> Value {
    let path = format!("/api/sync?since={since}");
    call(pool, Request::get(path).body(Body::empty()).unwrap())
        .await
        .1
}

fn pick(row: &Value, keys: &[&str]) -> Value {
    keys.iter().map(|k| row[*k].clone()).collect()
}

const DAY: [&str; 6] = [
    "id",
    "steps",
    "resting_kcal",
    "active_kcal",
    "total_kcal",
    "weight_kg",
];

#[tokio::test]
async fn days_and_activities_are_read_and_empty_values_are_left_out() {
    let (pool, dir) = open().await;
    let path = source(dir.path()).await;
    let counts = garmin::import(&pool, &path, 10).await.unwrap();
    assert_eq!((counts.days, counts.activities), (2, 1));

    let pulled = changes(&pool, 0).await;
    let days = pulled["changes"]["garmin_days"].as_array().unwrap();
    let days: Vec<Value> = days.iter().map(|d| pick(d, &DAY)).collect();
    assert_eq!(
        days,
        vec![
            json!(["2026-03-02", 9100, 1900.0, 620.0, 2520.0, 81.4]),
            json!(["2026-03-03", null, 1900.0, null, null, 81.2]),
        ]
    );
    let keys = [
        "id",
        "date",
        "type",
        "start",
        "seconds",
        "kcal",
        "distance_m",
        "avg_hr",
        "max_hr",
    ];
    assert_eq!(
        pick(&pulled["changes"]["garmin_activities"][0], &keys),
        json!([
            "501",
            "2026-03-02",
            "strength_training",
            "2026-03-02 18:05:00",
            3300.5,
            410.0,
            null,
            112.0,
            156.0
        ])
    );
}

#[tokio::test]
async fn a_second_run_changes_nothing_and_revised_days_are_updated() {
    let (pool, dir) = open().await;
    let path = source(dir.path()).await;
    garmin::import(&pool, &path, 10).await.unwrap();
    let rev = changes(&pool, 0).await["rev"].as_i64().unwrap();

    let again = garmin::import(&pool, &path, 20).await.unwrap();
    assert_eq!((again.days, again.activities), (0, 0));
    assert_eq!(changes(&pool, 0).await["rev"].as_i64().unwrap(), rev);

    // Garmin revises the day, and drops a figure it had before.
    daily(
        &path,
        "user_summary",
        "2026-03-02",
        json!({"totalSteps": 9600, "totalKilocalories": 2600.0, "activeKilocalories": null}),
    )
    .await;
    let third = garmin::import(&pool, &path, 30).await.unwrap();
    assert_eq!((third.days, third.activities), (1, 0));
    let pulled = changes(&pool, rev).await;
    let day = &pulled["changes"]["garmin_days"][0];
    assert_eq!(
        pick(day, &DAY),
        json!(["2026-03-02", 9600, 1900.0, 620.0, 2600.0, 81.4])
    );
    assert_eq!(day["updated_at"], json!(30));
    assert_eq!(day["created_at"], json!(10));
}

#[tokio::test]
async fn devices_cannot_push_garmin_rows() {
    let (pool, _dir) = open().await;
    for table in ["garmin_days", "garmin_activities"] {
        let body = json!({"changes": {table: [{"id": "2026-03-02", "date": "2026-03-02",
            "updated_at": 5}]}});
        let request = Request::post("/api/sync")
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        assert_eq!(call(&pool, request).await.0, 400, "{table}");
    }
    assert_eq!(
        changes(&pool, 0).await["changes"]["garmin_days"],
        json!(null)
    );
}

#[tokio::test]
async fn the_source_is_never_written_and_a_missing_one_is_an_error() {
    let (pool, dir) = open().await;
    let path = source(dir.path()).await;
    let before = std::fs::read(&path).unwrap();
    garmin::import(&pool, &path, 10).await.unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), before);

    let missing = dir.path().join("nothing.db");
    assert!(garmin::import(&pool, &missing, 10).await.is_err());
    assert!(!missing.exists());
}

#[tokio::test]
async fn the_cli_command_imports() {
    let dir = tempfile::tempdir().unwrap();
    let path = source(dir.path()).await;
    let db = dir.path().join("block.db");
    let cli = block::cli::Cli::parse_from([
        "block",
        "import",
        "garmin",
        "--db",
        db.to_str().unwrap(),
        path.to_str().unwrap(),
    ]);
    block::cli::run(cli).await.unwrap();
    let pool = block::db::open(&db).await.unwrap();
    let days: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM garmin_days")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(days, 2);
}

#[tokio::test]
async fn the_periodic_run_survives_a_missing_file_and_imports_once_it_appears() {
    let (pool, dir) = open().await;
    let path = dir.path().join("garmin.db");
    let task = tokio::spawn(garmin::run(
        pool.clone(),
        path.clone(),
        Duration::from_millis(50),
    ));
    tokio::time::sleep(Duration::from_millis(150)).await;
    source(dir.path()).await;
    let mut days = 0_i64;
    for _ in 0..100 {
        tokio::time::sleep(Duration::from_millis(50)).await;
        days = sqlx::query_scalar("SELECT COUNT(*) FROM garmin_days")
            .fetch_one(&pool)
            .await
            .unwrap();
        if days == 2 {
            break;
        }
    }
    task.abort();
    assert_eq!(days, 2);
}

#[tokio::test]
async fn an_activity_keeps_its_resting_calories() {
    let (pool, dir) = open().await;
    garmin::import(&pool, &source(dir.path()).await, 1_000)
        .await
        .unwrap();
    let all = changes(&pool, 0).await;
    assert_eq!(
        all["changes"]["garmin_activities"][0]["bmr_kcal"],
        json!(80.0)
    );
}

/// The import is the owner's: somebody else's rows under the same ids stay theirs.
#[tokio::test]
async fn an_import_writes_the_owners_rows_alone() {
    let (pool, dir) = open().await;
    let path = source(dir.path()).await;
    sqlx::query("UPDATE people SET name = 'Alex' WHERE is_owner = 1")
        .execute(&pool)
        .await
        .unwrap();
    block::people::People::new(pool.clone(), None)
        .add("sam", None, Some("sam"))
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO garmin_days (person_id, id, date, steps, created_at, updated_at)
         VALUES ('sam', '2026-03-02', '2026-03-02', 7, 1, 1)",
    )
    .execute(&pool)
    .await
    .unwrap();

    garmin::import(&pool, &path, 10).await.unwrap();

    let rows: Vec<(bool, i64)> = sqlx::query_as(
        "SELECT person_id = 'sam', steps FROM garmin_days WHERE id = '2026-03-02'
         ORDER BY 1",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(rows, [(false, 9100), (true, 7)]);
    let others: i64 =
        sqlx::query_scalar("SELECT count(*) FROM garmin_activities WHERE person_id = 'sam'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(others, 0);
}
