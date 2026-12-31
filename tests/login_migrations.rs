//! What the login table's migration (0023) means for databases and older or newer builds.

use std::path::{Path, PathBuf};

use sqlx::migrate::{MigrateError, Migrator};

/// A copy of the embedded migrations, with or without 0023, plus made-up `extra` versions.
async fn migrator(dir: &Path, with_login: bool, extra: &[u32]) -> Migrator {
    std::fs::create_dir_all(dir).unwrap();
    let source = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("migrations");
    for entry in std::fs::read_dir(source).unwrap() {
        let file = entry.unwrap().path();
        let name = file.file_name().unwrap().to_str().unwrap().to_string();
        if with_login || !name.starts_with("0023_") {
            std::fs::copy(&file, dir.join(name)).unwrap();
        }
    }
    for version in extra {
        let sql = format!("CREATE TABLE later_{version} (id TEXT);");
        std::fs::write(dir.join(format!("{version:04}_later.sql")), sql).unwrap();
    }
    Migrator::new(dir.to_path_buf()).await.unwrap()
}

#[tokio::test]
async fn lower_numbered_migrations_still_apply_after_0023() {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    // The build that brings them holds 0023 too, once both branches are merged.
    let later = migrator(&dir.path().join("m"), true, &[18, 19, 20, 21, 22]).await;
    later.run(&pool).await.unwrap();
    let applied: Vec<i64> =
        sqlx::query_scalar("SELECT version FROM _sqlx_migrations WHERE version >= 18 ORDER BY 1")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(
        applied,
        [
            18, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39
        ]
    );
}

#[tokio::test]
async fn a_build_without_0023_refuses_a_database_that_has_it() {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    let older = migrator(&dir.path().join("m"), false, &[]).await;
    let error = older.run(&pool).await.unwrap_err();
    assert!(matches!(error, MigrateError::VersionMissing(23)), "{error}");
}
