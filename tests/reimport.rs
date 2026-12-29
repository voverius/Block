//! Re-running the importer: removals upstream become soft deletes that sync clients can pull,
//! and rows that did not change keep their `rev`.

mod common;

use block::clickup::import;
use common::*;
use serde_json::{Value, json};
use sqlx::SqlitePool;

fn task(checklist_items: &[&str], tag: Option<&str>, with_field: bool) -> Value {
    let items: Vec<Value> = checklist_items
        .iter()
        .map(|id| json!({"id": id, "name": id, "orderindex": 0, "resolved": false}))
        .collect();
    let checklists = if checklist_items.is_empty() {
        json!([])
    } else {
        json!([{"id": "cl1", "name": "Steps", "orderindex": 0, "items": items}])
    };
    let tags = tag.map_or(
        json!([]),
        |name| json!([{"name": name, "tag_fg": "#ffffff", "tag_bg": "#000000"}]),
    );
    let fields = if with_field {
        json!([{"id": "f1", "name": "Hours", "type": "number", "type_config": {}, "value": "2"}])
    } else {
        json!([{"id": "f1", "name": "Hours", "type": "number", "type_config": {}}])
    };
    json!({
        "id": "t1", "name": "Task", "date_created": "1790812800000", "archived": false,
        "status": {"status": "to do", "type": "open"}, "parent": null, "orderindex": "1",
        "start_date": null, "due_date": null, "tags": tags, "checklists": checklists,
        "custom_fields": fields
    })
}

/// One ClickUp answer set; every run gets its own mock server and shares the database.
async fn run_with(pool: &SqlitePool, task: Value, entry_tag: Option<&str>, now_ms: i64) {
    let env = env().await;
    mount_archived_pair(
        &env,
        &format!("/v2/team/{TEAM}/space"),
        json!({"spaces": [{"id": "s1", "name": "Work"}]}),
        json!({"spaces": []}),
    )
    .await;
    mount_archived_pair(
        &env,
        "/v2/space/s1/list",
        json!({"lists": [{"id": "l1", "name": "Tasks"}]}),
        json!({"lists": []}),
    )
    .await;
    for archived in ["false", "true"] {
        let tasks = if archived == "false" {
            json!([task])
        } else {
            json!([])
        };
        mount(
            &env,
            "/v2/list/l1/task",
            &[("archived", archived), ("page", "0")],
            json!({"tasks": tasks, "last_page": true}),
        )
        .await;
    }
    let tags = entry_tag.map_or(json!([]), |name| json!([{"name": name}]));
    mount(
        &env,
        &format!("/v2/team/{TEAM}/time_entries"),
        &[],
        json!({"data": [{
            "id": "e1", "task": {"id": "t1"}, "start": "1797465600000", "duration": "60000",
            "tags": tags, "at": "1797465600000"
        }]}),
    )
    .await;
    let mut options = options();
    options.now_ms = now_ms;
    import::run(&client(&env), pool, &options).await.unwrap();
}

async fn deleted(pool: &SqlitePool, table: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT COUNT(*) FROM {table} WHERE deleted_at IS NOT NULL"
    )))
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

#[tokio::test]
async fn an_unchanged_reimport_touches_no_row() {
    let env = env().await;
    let full = || task(&["a", "b"], Some("deep"), true);
    run_with(&env.pool, full(), Some("deep"), NOW_MS).await;
    let before = rev_counter(&env.pool).await;
    run_with(&env.pool, full(), Some("deep"), NOW_MS + 60_000).await;
    assert_eq!(rev_counter(&env.pool).await, before);
}

#[tokio::test]
async fn removed_tags_field_values_and_entry_tags_are_soft_deleted() {
    let env = env().await;
    run_with(
        &env.pool,
        task(&[], Some("deep"), true),
        Some("deep"),
        NOW_MS,
    )
    .await;
    let before = rev_counter(&env.pool).await;
    run_with(&env.pool, task(&[], None, false), None, NOW_MS + 60_000).await;
    for table in ["item_tags", "time_entry_tags", "field_values"] {
        assert_eq!(count(&env.pool, table).await, 1, "{table} row is kept");
        assert_eq!(deleted(&env.pool, table).await, 1, "{table} soft deleted");
        let rev: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT rev FROM {table}")))
            .fetch_one(&env.pool)
            .await
            .unwrap();
        assert!(rev > before, "{table} rev {rev} must pass {before}");
    }
}

#[tokio::test]
async fn a_returning_tag_is_revived() {
    let env = env().await;
    run_with(
        &env.pool,
        task(&[], Some("deep"), true),
        Some("deep"),
        NOW_MS,
    )
    .await;
    run_with(&env.pool, task(&[], None, false), None, NOW_MS + 1).await;
    run_with(
        &env.pool,
        task(&[], Some("deep"), true),
        Some("deep"),
        NOW_MS + 2,
    )
    .await;
    for table in ["item_tags", "time_entry_tags", "field_values"] {
        assert_eq!(deleted(&env.pool, table).await, 0, "{table}");
        assert_eq!(count(&env.pool, table).await, 1, "{table}");
    }
}

#[tokio::test]
async fn removed_checklist_items_and_checklists_are_soft_deleted() {
    let env = env().await;
    run_with(&env.pool, task(&["a", "b"], None, true), None, NOW_MS).await;
    run_with(&env.pool, task(&["a"], None, true), None, NOW_MS + 1).await;
    assert_eq!(deleted(&env.pool, "checklist_items").await, 1);
    assert_eq!(deleted(&env.pool, "checklists").await, 0);
    run_with(&env.pool, task(&[], None, true), None, NOW_MS + 2).await;
    assert_eq!(deleted(&env.pool, "checklists").await, 1);
    assert_eq!(deleted(&env.pool, "checklist_items").await, 2);
}

#[tokio::test]
async fn a_cancelled_closed_status_keeps_its_source_name() {
    let env = env().await;
    let mut cancelled = task(&[], None, false);
    cancelled["status"] = json!({"status": "cancelled", "type": "closed"});
    run_with(&env.pool, cancelled, None, NOW_MS).await;
    let source: String =
        sqlx::query_scalar("SELECT source_status FROM items WHERE clickup_id = ?1")
            .bind("t1")
            .fetch_one(&env.pool)
            .await
            .unwrap();
    assert_eq!(source, "cancelled");
}
