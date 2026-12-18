use sqlx::Row;

async fn open_temp() -> (tempfile::TempDir, sqlx::SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("nested").join("block.db"))
        .await
        .unwrap();
    (dir, pool)
}

#[tokio::test]
async fn open_creates_the_file_and_runs_migrations() {
    let (_dir, pool) = open_temp().await;
    let names: Vec<String> = sqlx::query("SELECT name FROM sqlite_master WHERE type = 'table'")
        .fetch_all(&pool)
        .await
        .unwrap()
        .iter()
        .map(|row| row.get("name"))
        .collect();
    for table in [
        "containers",
        "items",
        "time_entries",
        "tags",
        "item_tags",
        "time_entry_tags",
        "checklists",
        "checklist_items",
        "field_defs",
        "field_values",
        "comments",
        "attachments",
        "clickup_raw",
    ] {
        assert!(names.contains(&table.to_string()), "missing table {table}");
    }
}

#[tokio::test]
async fn open_twice_is_a_noop() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("block.db");
    block::db::open(&path).await.unwrap();
    block::db::open(&path).await.unwrap();
}

#[tokio::test]
async fn item_status_is_limited_to_three_values() {
    let (_dir, pool) = open_temp().await;
    sqlx::query(
        "INSERT INTO containers (id, name, created_at, updated_at) VALUES ('c', 'n', 0, 0)",
    )
    .execute(&pool)
    .await
    .unwrap();
    let insert = |status: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query(
                "INSERT INTO items (id, container_id, name, status, created_at, updated_at) \
                 VALUES (?, 'c', 'n', ?, 0, 0)",
            )
            .bind(status)
            .bind(status)
            .execute(&pool)
            .await
        }
    };
    assert!(insert("in_progress").await.is_ok());
    assert!(insert("blocked").await.is_err());
}

#[tokio::test]
async fn clickup_id_is_unique_but_native_rows_may_omit_it() {
    let (_dir, pool) = open_temp().await;
    let insert = |id: &'static str, clickup_id: Option<&'static str>| {
        let pool = pool.clone();
        async move {
            sqlx::query(
                "INSERT INTO containers (id, name, clickup_id, created_at, updated_at) \
                 VALUES (?, 'n', ?, 0, 0)",
            )
            .bind(id)
            .bind(clickup_id)
            .execute(&pool)
            .await
        }
    };
    assert!(insert("a", None).await.is_ok());
    assert!(insert("b", None).await.is_ok());
    assert!(insert("c", Some("x")).await.is_ok());
    assert!(insert("d", Some("x")).await.is_err());
}
