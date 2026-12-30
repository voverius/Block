use sqlx::SqlitePool;

async fn open() -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    (dir, pool)
}

async fn exec(pool: &SqlitePool, sql: &str) {
    sqlx::query(sqlx::AssertSqlSafe(sql.to_string()))
        .execute(pool)
        .await
        .unwrap();
}

async fn rev(pool: &SqlitePool, sql: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(sql.to_string()))
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn counter(pool: &SqlitePool) -> i64 {
    rev(pool, "SELECT value FROM rev_counter").await
}

const CONTAINER: &str = "INSERT INTO containers (person_id, id, name, created_at, updated_at) \
                         VALUES ((SELECT id FROM people), 'c1', 'n', 1, 1)";

#[tokio::test]
async fn every_insert_gets_a_fresh_increasing_rev() {
    let (_dir, pool) = open().await;
    let start = counter(&pool).await;
    exec(&pool, CONTAINER).await;
    exec(&pool, &CONTAINER.replace("c1", "c2")).await;
    let first = rev(&pool, "SELECT rev FROM containers WHERE id = 'c1'").await;
    let second = rev(&pool, "SELECT rev FROM containers WHERE id = 'c2'").await;
    assert_eq!((first, second), (start + 1, start + 2));
    assert_eq!(counter(&pool).await, start + 2);
}

#[tokio::test]
async fn an_update_bumps_the_rev_above_every_other_table() {
    let (_dir, pool) = open().await;
    exec(&pool, CONTAINER).await;
    exec(
        &pool,
        "INSERT INTO items (person_id, id, container_id, name, created_at, updated_at) \
         VALUES ((SELECT id FROM people), 'i1', 'c1', 'n', 1, 1)",
    )
    .await;
    exec(&pool, "UPDATE containers SET name = 'x' WHERE id = 'c1'").await;
    let container = rev(&pool, "SELECT rev FROM containers").await;
    let item = rev(&pool, "SELECT rev FROM items").await;
    assert!(container > item);
    assert_eq!(container, counter(&pool).await);
}

#[tokio::test]
async fn an_upsert_bumps_rev_only_when_the_row_changes() {
    let (_dir, pool) = open().await;
    let upsert = "INSERT INTO containers (person_id, id, name, created_at, updated_at, \
    clickup_id) \
                  VALUES ((SELECT id FROM people), 'c1', 'n', 1, 1, 'x') \
                  ON CONFLICT (clickup_id) DO UPDATE \
                  SET name = excluded.name WHERE excluded.updated_at > containers.updated_at";
    exec(&pool, upsert).await;
    let before = rev(&pool, "SELECT rev FROM containers").await;
    exec(&pool, &upsert.replace("1, 1,", "1, 2,")).await;
    assert!(rev(&pool, "SELECT rev FROM containers").await > before);
}

#[tokio::test]
async fn junction_rows_get_rev_and_updated_at() {
    let (_dir, pool) = open().await;
    exec(&pool, CONTAINER).await;
    exec(
        &pool,
        "INSERT INTO items (person_id, id, container_id, name, created_at, updated_at) \
         VALUES ((SELECT id FROM people), 'i1', 'c1', 'n', 1, 1)",
    )
    .await;
    exec(
        &pool,
        "INSERT INTO tags (person_id, id, name, created_at, updated_at) \
         VALUES ((SELECT id FROM people), 't1', 't', 1, 1)",
    )
    .await;
    exec(
        &pool,
        "INSERT INTO item_tags (person_id, item_id, tag_id) \
         VALUES ((SELECT id FROM people), 'i1', 't1')",
    )
    .await;
    assert_eq!(
        rev(&pool, "SELECT rev FROM item_tags").await,
        counter(&pool).await
    );
    assert!(rev(&pool, "SELECT updated_at FROM item_tags").await > 1_700_000_000_000);
    exec(&pool, "UPDATE item_tags SET deleted_at = 5").await;
    assert_eq!(
        rev(&pool, "SELECT rev FROM item_tags").await,
        counter(&pool).await
    );
}

mod common;

#[tokio::test]
async fn re_importing_a_changed_object_bumps_its_rev() {
    use serde_json::json;
    use wiremock::matchers::{method, path, query_param};
    use wiremock::{Mock, ResponseTemplate};
    let env = common::env().await;
    let url = format!("/v2/team/{}/space", common::TEAM);
    for (name, once) in [("Work", true), ("Renamed", false)] {
        let mock = Mock::given(method("GET"))
            .and(path(url.as_str()))
            .and(query_param("archived", "false"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_json(json!({"spaces": [{"id": "s1", "name": name}]})),
            );
        let mock = if once { mock.up_to_n_times(1) } else { mock };
        mock.mount(&env.server).await;
    }
    common::run(&env).await;
    let first = rev(&env.pool, "SELECT rev FROM containers").await;
    assert!(first > 1);
    common::run(&env).await;
    let second = rev(&env.pool, "SELECT rev FROM containers").await;
    assert!(second > first, "{second} <= {first}");
}
