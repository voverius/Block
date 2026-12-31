//! Migration 0013: builds become their own records and the parts point at them.

use sqlx::SqlitePool;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

const CONVERT: &str = include_str!("../migrations/0013_builds.sql");

/// A database as it was before 0030, when no row named a person.
async fn open() -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let options = SqliteConnectOptions::new()
        .filename(dir.path().join("block.db"))
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    let mut old = sqlx::migrate!("./migrations");
    old.migrations = old
        .migrations
        .iter()
        .filter(|m| m.version < 30)
        .cloned()
        .collect();
    old.run(&pool).await.unwrap();
    (dir, pool)
}

async fn exec(pool: &SqlitePool, sql: &'static str) {
    sqlx::query(sql).execute(pool).await.unwrap();
}

/// The data part of the migration, run again on rows written the old way (parent_id).
async fn convert(pool: &SqlitePool) {
    let at = CONVERT.find("-- convert existing builds").unwrap();
    sqlx::raw_sql(sqlx::AssertSqlSafe(&CONVERT[at..]))
        .execute(pool)
        .await
        .unwrap();
}

async fn legacy(pool: &SqlitePool) {
    exec(
        pool,
        "INSERT INTO expenses (id, clickup_id, date, amount, category, name, created_at, \
         updated_at) VALUES \
         ('beast', 'c-beast', '2020-03-01', 0, 'Hardware', 'Beast 1.0', 1, 1), \
         ('sin', 'c-sin', '2021-01-01', 5000, 'Hardware', 'Sin 1.0', 1, 1), \
         ('disk', NULL, '2022-01-01', 700, 'Hardware', 'Disk', 1, 1)",
    )
    .await;
    exec(
        pool,
        "INSERT INTO expenses (id, date, amount, category, name, parent_id, created_at, \
         updated_at) VALUES \
         ('gpu', '2020-03-01', 90000, 'Hardware', 'GPU', 'beast', 1, 1), \
         ('case', '2020-03-01', 10000, 'Hardware', 'Case', 'beast', 1, 1), \
         ('ram', '2021-01-01', 4200, 'Hardware', 'RAM', 'sin', 1, 1)",
    )
    .await;
}

#[tokio::test]
async fn parents_become_builds_and_every_cent_counts_once() {
    let (_dir, pool) = open().await;
    legacy(&pool).await;
    convert(&pool).await;
    let builds: Vec<(String, String, String, Option<String>)> =
        sqlx::query_as("SELECT id, name, date, clickup_id FROM builds ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(
        builds,
        vec![
            (
                "beast".into(),
                "Beast 1.0".into(),
                "2020-03-01".into(),
                Some("c-beast".into())
            ),
            (
                "sin".into(),
                "Sin 1.0".into(),
                "2021-01-01".into(),
                Some("c-sin".into())
            ),
        ]
    );
    let parts: Vec<(String, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT id, build_id, parent_id FROM expenses WHERE deleted_at IS NULL ORDER BY id",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        parts,
        vec![
            ("case".into(), Some("beast".into()), None),
            ("disk".into(), None, None),
            ("gpu".into(), Some("beast".into()), None),
            ("ram".into(), Some("sin".into()), None),
            ("sin".into(), Some("sin".into()), None),
        ]
    );
    let total: i64 =
        sqlx::query_scalar("SELECT SUM(amount) FROM expenses WHERE deleted_at IS NULL")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(total, 90000 + 10000 + 4200 + 5000 + 700);
    let rev: i64 = sqlx::query_scalar("SELECT rev FROM builds WHERE id = 'beast'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(rev > 1);
    convert(&pool).await;
    let again: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM builds")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(again, 2);
}

#[tokio::test]
async fn builds_are_synced() {
    assert!(block::sync::TABLES.iter().any(|t| t.name == "builds"));
    let at = |name: &str| block::sync::TABLES.iter().position(|t| t.name == name);
    assert!(at("builds") < at("expenses"));
}
