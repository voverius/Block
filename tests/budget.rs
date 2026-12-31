//! Budget import from stored ClickUp data: field mapping, labour rules, builds, idempotence.

use block::clickup::budget;
use serde_json::json;
use sqlx::SqlitePool;

const NOW: i64 = 1_797_552_000_000;

async fn exec(pool: &SqlitePool, sql: &'static str, binds: &[&str]) {
    let binds: Vec<String> = binds.iter().map(|b| b.to_string()).collect();
    let mut query = sqlx::query(sql);
    for bind in &binds {
        query = query.bind(bind);
    }
    query.execute(pool).await.unwrap();
}

async fn fixture() -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    exec(
        &pool,
        "INSERT INTO containers (person_id, id, name, source_kind, clickup_id, created_at, \
         updated_at) \
         VALUES ((SELECT id FROM people), 'l1', 'Budget', 'list', 'cl1', 1, 1)",
        &[],
    )
    .await;
    let options = |names: &[&str]| {
        let all: Vec<_> = names
            .iter()
            .enumerate()
            .map(|(i, n)| json!({"id": format!("o{i}"), "name": n, "orderindex": i}))
            .collect();
        json!({"options": all}).to_string()
    };
    let years = options(&["2020", "2021", "2022", "2023", "2024", "2025", "2026"]);
    let months = options(&[
        "Junuary",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    ]);
    let types = options(&["Hardware", "Software", "Labour"]);
    for (id, name, kind, config) in [
        ("fy", "Year", "drop_down", years.as_str()),
        ("fm", "Month", "drop_down", months.as_str()),
        ("ft", "Expense Type", "drop_down", types.as_str()),
        ("fc", "Cost", "currency", "{}"),
        ("fh", "Hours", "number", "{}"),
    ] {
        exec(
            &pool,
            "INSERT INTO field_defs (person_id, id, name, type, config, created_at, updated_at) \
             VALUES ((SELECT id FROM people), ?, ?, ?, ?, 1, 1)",
            &[id, name, kind, config],
        )
        .await;
        exec(
            &pool,
            "INSERT INTO field_locations (person_id, field_def_id, container_id, created_at, \
             updated_at) \
             VALUES ((SELECT id FROM people), ?, 'l1', 1, 1)",
            &[id],
        )
        .await;
    }
    (dir, pool)
}

/// Fields are (year index, month index, type index, cost, hours); `None` leaves one unset.
async fn item(
    pool: &SqlitePool,
    id: &str,
    name: &str,
    source: &str,
    parent: Option<&str>,
    fields: [Option<&str>; 5],
) {
    let status = if source == "paid" { "complete" } else { "todo" };
    sqlx::query(
        "INSERT INTO items (person_id, id, container_id, parent_item_id, name, status, \
         source_status, \
         clickup_id, created_at, updated_at) \
         VALUES ((SELECT id FROM people), ?, 'l1', ?, ?, ?, ?, ?, 1, 1)",
    )
    .bind(id)
    .bind(parent)
    .bind(name)
    .bind(status)
    .bind(source)
    .bind(format!("c-{id}"))
    .execute(pool)
    .await
    .unwrap();
    for (def, value) in ["fy", "fm", "ft", "fc", "fh"].into_iter().zip(fields) {
        if let Some(value) = value {
            exec(
                pool,
                "INSERT INTO field_values (person_id, item_id, field_def_id, value, created_at, \
                 updated_at) \
                 VALUES ((SELECT id FROM people), ?, ?, ?, 1, 1)",
                &[id, def, value],
            )
            .await;
        }
    }
}

type Row = (
    String,
    i64,
    String,
    String,
    String,
    String,
    Option<String>,
    Option<f64>,
);

async fn rows(pool: &SqlitePool) -> Vec<Row> {
    sqlx::query_as(
        "SELECT date, amount, category, name, status, kind, build_id, hours FROM expenses \
         WHERE deleted_at IS NULL ORDER BY date, name",
    )
    .fetch_all(pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn maps_year_month_cost_type_and_status() {
    let (_dir, pool) = fixture().await;
    item(
        &pool,
        "a",
        "Disk",
        "paid",
        None,
        [Some("2"), Some("4"), Some("0"), Some("\"270\""), None],
    )
    .await;
    item(
        &pool,
        "b",
        "Tool",
        "to be paid",
        None,
        [Some("6"), Some("0"), Some("1"), Some("12.5"), None],
    )
    .await;
    budget::import(&pool, NOW).await.unwrap();
    let got = rows(&pool).await;
    assert_eq!(got.len(), 2);
    assert_eq!(got[0].0, "2022-05-01");
    assert_eq!(got[0].1, 27_000);
    assert_eq!((got[0].2.as_str(), got[0].4.as_str()), ("Hardware", "paid"));
    assert_eq!(got[1].0, "2026-01-01");
    assert_eq!(got[1].1, 1_250);
    assert_eq!(
        (got[1].2.as_str(), got[1].4.as_str()),
        ("Software", "planned")
    );
}

#[tokio::test]
async fn labour_with_cost_is_recorded_and_without_cost_is_left_out() {
    let (_dir, pool) = fixture().await;
    let labour = |year, month, cost, hours| [Some(year), Some(month), Some("2"), cost, hours];
    item(
        &pool,
        "a",
        "Labour",
        "paid",
        None,
        labour("5", "6", Some("\"5600\""), Some("\"112\"")),
    )
    .await;
    item(
        &pool,
        "b",
        "Labour",
        "paid",
        None,
        labour("5", "7", None, None),
    )
    .await;
    item(
        &pool,
        "c",
        "Labour",
        "to be paid",
        None,
        labour("6", "10", None, None),
    )
    .await;
    budget::import(&pool, NOW).await.unwrap();
    let got = rows(&pool).await;
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].0, "2025-07-01");
    assert_eq!(got[0].1, 560_000);
    assert_eq!(got[0].5, "labour_recorded");
    assert_eq!(got[0].7, Some(112.0));
}

#[tokio::test]
async fn builds_group_their_parts_and_parts_without_a_date_follow_the_build() {
    let (_dir, pool) = fixture().await;
    item(
        &pool,
        "p",
        "Beast 1.0",
        "paid",
        None,
        [Some("0"), Some("2"), Some("0"), None, None],
    )
    .await;
    item(
        &pool,
        "k",
        "GPU",
        "paid",
        Some("p"),
        [Some("0"), Some("3"), Some("0"), Some("900"), None],
    )
    .await;
    item(
        &pool,
        "n",
        "Case",
        "paid",
        Some("p"),
        [None, None, Some("0"), Some("100"), None],
    )
    .await;
    let summary = budget::import(&pool, NOW).await.unwrap();
    assert_eq!(summary.counts["builds"], 1);
    let got = rows(&pool).await;
    assert_eq!(got.len(), 2, "the build itself is no expense");
    let (build, name, date): (String, String, String) =
        sqlx::query_as("SELECT id, name, date FROM builds WHERE clickup_id = 'c-p'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!((name.as_str(), date.as_str()), ("Beast 1.0", "2020-03-01"));
    assert_eq!(got[0].3, "Case");
    assert_eq!(got[0].0, "2020-03-01");
    assert_eq!(got[0].6.as_deref(), Some(build.as_str()));
    assert_eq!(got[1].3, "GPU");
    assert_eq!(got[1].0, "2020-04-01");
    assert_eq!(got[1].6.as_deref(), Some(build.as_str()));
    // A rerun changes nothing; a vanished build stops counting.
    budget::import(&pool, NOW + 1).await.unwrap();
    assert_eq!(rows(&pool).await, got);
    exec(&pool, "UPDATE items SET deleted_at = 5 WHERE id = 'p'", &[]).await;
    budget::import(&pool, NOW + 2).await.unwrap();
    let live: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM builds WHERE deleted_at IS NULL")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(live, 0);
}

#[tokio::test]
async fn a_cost_on_a_build_parent_stays_as_a_part_of_the_build() {
    let (_dir, pool) = fixture().await;
    item(
        &pool,
        "p",
        "Sin 1.0",
        "paid",
        None,
        [Some("1"), Some("0"), Some("0"), Some("50"), None],
    )
    .await;
    item(
        &pool,
        "k",
        "RAM",
        "paid",
        Some("p"),
        [Some("1"), Some("0"), Some("0"), Some("42"), None],
    )
    .await;
    budget::import(&pool, NOW).await.unwrap();
    let got = rows(&pool).await;
    assert_eq!(got.iter().map(|r| r.1).sum::<i64>(), 9_200);
    assert!(got.iter().all(|r| r.6.is_some()));
}

#[tokio::test]
async fn software_repeated_across_years_is_a_yearly_subscription() {
    let (_dir, pool) = fixture().await;
    for (id, year) in [("a", "4"), ("b", "5"), ("c", "6")] {
        item(
            &pool,
            id,
            "Cursor",
            "paid",
            None,
            [Some(year), Some("1"), Some("1"), Some("20"), None],
        )
        .await;
    }
    item(
        &pool,
        "d",
        "Once",
        "paid",
        None,
        [Some("5"), Some("1"), Some("1"), Some("5"), None],
    )
    .await;
    budget::import(&pool, NOW).await.unwrap();
    let repeats: Vec<(String, String)> =
        sqlx::query_as("SELECT name, repeat FROM expenses ORDER BY name, date")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(
        repeats
            .iter()
            .filter(|(n, r)| n == "Cursor" && r == "yearly")
            .count(),
        3
    );
    assert_eq!(repeats.iter().find(|(n, _)| n == "Once").unwrap().1, "none");
}

#[tokio::test]
async fn a_rerun_changes_nothing_and_keeps_user_fields_and_rows() {
    let (_dir, pool) = fixture().await;
    item(
        &pool,
        "a",
        "Disk",
        "paid",
        None,
        [Some("2"), Some("4"), Some("0"), Some("270"), None],
    )
    .await;
    budget::import(&pool, NOW).await.unwrap();
    exec(
        &pool,
        "UPDATE expenses SET notes = 'mine', repeat = 'monthly'",
        &[],
    )
    .await;
    exec(
        &pool,
        "INSERT INTO expenses (person_id, id, date, category, name, created_at, updated_at) \
         VALUES ((SELECT id FROM people), 'own', '2026-01-01', 'Software', 'Mine', 1, 1)",
        &[],
    )
    .await;
    let rev = |pool: &SqlitePool| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, i64>("SELECT rev FROM expenses WHERE clickup_id = 'c-a'")
                .fetch_one(&pool)
                .await
                .unwrap()
        }
    };
    let before = rev(&pool).await;
    let summary = budget::import(&pool, NOW + 1000).await.unwrap();
    assert_eq!(rev(&pool).await, before);
    assert_eq!(summary.counts["expenses"], 2);
    let (notes, repeat): (String, String) =
        sqlx::query_as("SELECT notes, repeat FROM expenses WHERE clickup_id = 'c-a'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!((notes.as_str(), repeat.as_str()), ("mine", "monthly"));
    exec(
        &pool,
        "UPDATE field_values SET value = '300' WHERE field_def_id = 'fc'",
        &[],
    )
    .await;
    budget::import(&pool, NOW + 2000).await.unwrap();
    assert!(rev(&pool).await > before);
    let amount: i64 = sqlx::query_scalar("SELECT amount FROM expenses WHERE clickup_id = 'c-a'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(amount, 30_000);
}

#[tokio::test]
async fn an_item_that_disappears_is_soft_deleted() {
    let (_dir, pool) = fixture().await;
    item(
        &pool,
        "a",
        "Disk",
        "paid",
        None,
        [Some("2"), Some("4"), Some("0"), Some("270"), None],
    )
    .await;
    budget::import(&pool, NOW).await.unwrap();
    exec(&pool, "UPDATE items SET deleted_at = 5", &[]).await;
    budget::import(&pool, NOW + 1).await.unwrap();
    assert!(rows(&pool).await.is_empty());
}

#[tokio::test]
async fn lists_without_budget_fields_are_ignored() {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    let summary = budget::import(&pool, NOW).await.unwrap();
    assert_eq!(summary.counts["expenses"], 0);
}

#[tokio::test]
async fn a_payment_keeps_the_due_date_it_paid_and_a_rerun_leaves_it() {
    let (_dir, pool) = fixture().await;
    item(
        &pool,
        "a",
        "Cursor",
        "paid",
        None,
        [Some("6"), Some("0"), Some("1"), Some("20"), None],
    )
    .await;
    budget::import(&pool, NOW).await.unwrap();
    exec(&pool, "UPDATE expenses SET due = '2027-01-01'", &[]).await;
    budget::import(&pool, NOW + 1).await.unwrap();
    let due: Option<String> = sqlx::query_scalar("SELECT due FROM expenses")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(due.as_deref(), Some("2027-01-01"));
    let bad = sqlx::query("UPDATE expenses SET due = 'soon'")
        .execute(&pool)
        .await;
    assert!(bad.is_err());
}

#[tokio::test]
async fn import_new_inserts_only_new_items_and_keeps_every_block_edit() {
    let (_dir, pool) = fixture().await;
    let fields = |cost| [Some("2"), Some("4"), Some("0"), Some(cost), None];
    item(&pool, "a", "Disk", "paid", None, fields("270")).await;
    item(&pool, "b", "Cable", "paid", None, fields("10")).await;
    budget::import(&pool, NOW).await.unwrap();
    // The owner edits one expense and deletes the other in Block.
    exec(
        &pool,
        "UPDATE expenses SET amount = 5, category = 'Mine' WHERE name = 'Disk'",
        &[],
    )
    .await;
    exec(
        &pool,
        "UPDATE expenses SET deleted_at = 9 WHERE name = 'Cable'",
        &[],
    )
    .await;
    item(&pool, "c", "Fan", "paid", None, fields("20")).await;
    let new =
        std::collections::HashSet::from(["c-a".to_string(), "c-b".to_string(), "c-c".to_string()]);
    budget::import_new(&pool, NOW + 1, &new).await.unwrap();
    let got = rows(&pool).await;
    let names: Vec<&str> = got.iter().map(|row| row.3.as_str()).collect();
    assert_eq!(names, ["Disk", "Fan"]);
    assert_eq!((got[0].1, got[0].2.as_str()), (5, "Mine"));
    assert_eq!(got[1].1, 2_000);
    // An item that ClickUp no longer reports is not removed either.
    exec(&pool, "DELETE FROM field_values WHERE item_id = 'c'", &[]).await;
    budget::import_new(&pool, NOW + 2, &std::collections::HashSet::new())
        .await
        .unwrap();
    assert_eq!(rows(&pool).await.len(), 2);
}
