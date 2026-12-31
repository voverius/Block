//! Migration 0030: a database of one person becomes the database of everyone. It is run the way
//! an upgrade runs it, through `db::open`, on a database at 0023 with rows in every table, and on
//! released ones: at 0017, of v0.4.0 (with the Desk) and of v0.5.0 (with the Library too).

use std::path::{Path, PathBuf};

use serde_json::Value;
use sqlx::migrate::Migrator;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{AssertSqlSafe, Connection, Row, SqliteConnection, SqlitePool};

/// The synced tables at 0023, parents first, and the server's own tables that held rows then.
const SYNCED: [&str; 25] = [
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
    "recurrences",
    "reminders",
    "statuses",
    "item_links",
    "field_locations",
    "views",
    "report_cards",
    "builds",
    "expenses",
    "budget_settings",
    "routines",
    "routine_targets",
    "routine_checkins",
];
/// The synced tables of the Library, which no database at 0023 has.
const LIBRARY: [&str; 3] = ["titles", "title_marks", "library_state"];
/// The rows of `budget_settings` that 0030 writes for an owner who never set them.
const MISSING: [&str; 2] = ["budget_categories", "labour_rate"];
const SERVER: [&str; 5] = [
    "push_subscriptions",
    "push_vapid",
    "login_sessions",
    "clickup_raw",
    "rev_counter",
];

/// The embedded migrations up to and including `last`.
async fn migrations_up_to(dir: &Path, last: u32) -> Migrator {
    migrations(dir, |version| version <= last).await
}

/// The embedded migrations whose version `has` accepts.
async fn migrations(dir: &Path, has: impl Fn(u32) -> bool) -> Migrator {
    let copies = dir.join("migrations");
    std::fs::create_dir_all(&copies).unwrap();
    let source = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("migrations");
    for entry in std::fs::read_dir(source).unwrap() {
        let file = entry.unwrap().path();
        let name = file.file_name().unwrap().to_str().unwrap().to_string();
        if has(name[..4].parse().unwrap()) {
            std::fs::copy(&file, copies.join(name)).unwrap();
        }
    }
    Migrator::new(copies).await.unwrap()
}

async fn columns(conn: &mut SqliteConnection, table: &str) -> Vec<(String, String)> {
    sqlx::query(AssertSqlSafe(format!("PRAGMA table_info({table})")))
        .fetch_all(conn)
        .await
        .unwrap()
        .iter()
        .map(|row| (row.get("name"), row.get("type")))
        .collect()
}

/// A value for `column` of the `n`th row of `table`, as an SQL literal: right for its type, its
/// CHECK and its parent, and different per row wherever the column allows it.
fn literal(table: &str, column: &str, kind: &str, n: u32) -> String {
    let parent = |of: &str| format!("'{of}-{n}'");
    match (table, column) {
        (_, "id") => return format!("'{table}-{n}'"),
        // The second row hangs under the first.
        (_, "parent_id" | "parent_item_id" | "parent_comment_id") if n == 1 => {
            return "NULL".into();
        }
        (_, "parent_id" | "parent_item_id" | "parent_comment_id") => return format!("'{table}-1'"),
        (_, "container_id" | "location_id") => return parent("containers"),
        (_, "item_id") => return parent("items"),
        // The second mark outlived its title.
        ("title_marks", "title_id") if n == 1 => return parent("titles"),
        ("title_marks", "title_id") => return "'gone'".into(),
        ("titles", "kind") => return "'book'".into(),
        ("titles", "state") => return "'owned'".into(),
        (_, "creators" | "genres" | "facts" | "taste_off") => {
            return format!("'[\"{column} {n}\"]'");
        }
        (_, "other_item_id") => return format!("'items-{}'", 3 - n),
        (_, "tag_id") => return parent("tags"),
        (_, "time_entry_id") => return parent("time_entries"),
        (_, "checklist_id") => return parent("checklists"),
        (_, "field_def_id") => return parent("field_defs"),
        (_, "build_id") => return parent("builds"),
        (_, "routine_id") => return parent("routines"),
        ("items", "status") => return "'cancelled'".into(),
        ("expenses", "status") => return "'planned'".into(),
        ("expenses", "repeat") => return "'monthly'".into(),
        ("expenses", "kind") => return "'labour_adjust'".into(),
        ("expenses" | "routine_checkins", "state") => return "'skipped'".into(),
        ("expenses", "period") => return format!("'2026-0{n}'"),
        ("routine_checkins", "source") => return "'import'".into(),
        ("routine_targets", "mode") => return "'weekly'".into(),
        ("desk_threads", "body") => return format!("'{{\"title\":\"{n}\"}}'"),
        ("reminders", "kind") => return "'before_due'".into(),
        ("item_links", "kind") => return "'linked'".into(),
        ("views", "type") => return "'board'".into(),
        (_, "location_kind" | "source_kind") => return "'list'".into(),
        (_, "date" | "due" | "paid_on" | "started_on" | "effective_from") => {
            return format!("'2026-01-0{n}'");
        }
        (_, "config" | "value" | "rich" | "pauses" | "settings" | "payload") => {
            return format!("'{{\"{table}\":{n}}}'");
        }
        (_, "archived" | "hidden" | "billable" | "resolved" | "favorite") => return "1".into(),
        (_, "start_has_time" | "due_has_time" | "local_edit") => return "1".into(),
        (_, "priority" | "per_week" | "weekdays") => return n.to_string(),
        _ => {}
    }
    // Distinct per column too, so two columns that changed places would show.
    let seed = column.bytes().map(u32::from).sum::<u32>() * 10 + n;
    match kind {
        "INTEGER" => seed.to_string(),
        "REAL" => format!("{seed}.5"),
        "BLOB" => format!("x'0{n}ff'"),
        _ => format!("'{table} {column} {n}'"),
    }
}

/// Two full rows in every table of a database at 0023.
async fn fill(pool: &SqlitePool) {
    fill_tables(pool, &[&SYNCED[..], &SERVER].concat()).await;
}

async fn fill_tables(pool: &SqlitePool, tables: &[&str]) {
    let mut conn = pool.acquire().await.unwrap();
    for table in tables {
        let rows = match *table {
            "push_vapid" => 1..=1,
            "rev_counter" => continue,
            _ => 1..=2,
        };
        let columns = columns(&mut conn, table).await;
        for n in rows {
            let names: Vec<&str> = columns.iter().map(|(name, _)| name.as_str()).collect();
            let values: Vec<String> = columns
                .iter()
                .map(|(name, kind)| match (*table, name.as_str()) {
                    ("push_vapid", "id") => "1".into(),
                    _ => literal(table, name, kind, n),
                })
                .collect();
            let sql = format!(
                "INSERT INTO {table} ({}) VALUES ({})",
                names.join(", "),
                values.join(", ")
            );
            sqlx::query(AssertSqlSafe(sql.clone()))
                .execute(&mut *conn)
                .await
                .unwrap_or_else(|error| panic!("{sql}: {error}"));
        }
    }
    sqlx::query("INSERT INTO db_meta (key, value) VALUES ('person', 'sam')")
        .execute(&mut *conn)
        .await
        .unwrap();
}

/// Every row of every table, in stored order, `person_id` left out.
async fn contents(pool: &SqlitePool) -> Vec<(String, Vec<Value>)> {
    let tables = [&SYNCED[..], &SERVER].concat();
    contents_of(pool, &tables).await
}

async fn contents_of(pool: &SqlitePool, tables: &[&str]) -> Vec<(String, Vec<Value>)> {
    let mut conn = pool.acquire().await.unwrap();
    let mut all = Vec::new();
    for table in tables {
        let mut names: Vec<String> = columns(&mut conn, table)
            .await
            .into_iter()
            .map(|(name, _)| name)
            .filter(|name| name != "person_id")
            .collect();
        names.sort();
        let pairs: Vec<String> = names
            .iter()
            .map(|name| match name.as_str() {
                "token_hash" => format!("'{name}', hex({name})"),
                _ => format!("'{name}', {name}"),
            })
            .collect();
        let sql = format!(
            "SELECT json_object({}) FROM {table} ORDER BY rowid",
            pairs.join(", ")
        );
        let rows: Vec<String> = sqlx::query_scalar(AssertSqlSafe(sql))
            .fetch_all(&mut *conn)
            .await
            .unwrap();
        let rows: Vec<Value> = rows
            .iter()
            .map(|r| serde_json::from_str(r).unwrap())
            .collect();
        all.push((table.to_string(), rows));
    }
    all
}

/// Nothing that was there changes. The revision counter alone moves on, past what was there, as the
/// shipped catalogue is added after the upgrade.
fn same_as_before(table: &str, was: &[Value], is: &[Value]) {
    if table == "rev_counter" {
        assert!(is[0]["value"].as_i64() > was[0]["value"].as_i64());
    } else {
        assert_eq!(was, is, "{table}");
    }
}

/// A database file at 0023 with rows in every table, closed again, and what it holds.
async fn at_0023(dir: &Path) -> (PathBuf, Vec<(String, Vec<Value>)>) {
    let path = dir.join("block.db");
    let options = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    migrations_up_to(dir, 23).await.run(&pool).await.unwrap();
    fill(&pool).await;
    let held = contents(&pool).await;
    pool.close().await;
    (path, held)
}

#[tokio::test]
async fn everything_already_there_becomes_the_owners_and_keeps_its_rev() {
    let dir = tempfile::tempdir().unwrap();
    let (path, before) = at_0023(dir.path()).await;
    for (table, rows) in &before {
        assert!(!rows.is_empty(), "{table} has no rows to test with");
        for column in rows[0].as_object().unwrap().keys() {
            let filled = rows.iter().any(|row| !row[column].is_null());
            assert!(filled, "{table}.{column} is empty in every row");
        }
    }

    let pool = block::db::open(&path).await.unwrap();

    for ((table, was), (_, mut is)) in before.iter().zip(contents(&pool).await) {
        is.retain(|row| !MISSING.iter().any(|id| row["id"] == *id));
        same_as_before(table, was, &is);
    }
    let people: Vec<(String, String, Option<String>, bool, String)> =
        sqlx::query_as("SELECT id, name, email, is_owner, color FROM people")
            .fetch_all(&pool)
            .await
            .unwrap();
    let [(owner, name, None, true, color)] = people.as_slice() else {
        panic!("not one owner without an email: {people:?}");
    };
    assert_eq!(name, "");
    assert_eq!(color, "blue");
    assert_eq!(owner.len(), 32);
    for table in SYNCED.iter().chain(&["push_subscriptions"]) {
        let ids: Vec<String> = sqlx::query_scalar(AssertSqlSafe(format!(
            "SELECT DISTINCT person_id FROM {table}"
        )))
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(ids, [owner.as_str()], "{table}");
    }
    let marks: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM db_meta WHERE key = 'person'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(marks, 0);
    let broken = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert!(broken.is_empty());
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sqlite_temp_master")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0, "the temporary tables are gone");
}

/// A database at 0023 where `sql` ran, upgraded.
async fn upgraded_from(sql: &str) -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("block.db");
    let options = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    migrations_up_to(dir.path(), 23)
        .await
        .run(&pool)
        .await
        .unwrap();
    sqlx::raw_sql(AssertSqlSafe(sql.to_string()))
        .execute(&pool)
        .await
        .unwrap();
    pool.close().await;
    let pool = block::db::open(&path).await.unwrap();
    (dir, pool)
}

/// The rows of `settings` or `budget_settings` as `{id: value}`, and the newest edit of any.
async fn values(pool: &SqlitePool, table: &str) -> (Value, i64) {
    let sql = format!(
        "SELECT json_group_object(id, json(value)), coalesce(max(updated_at), 0) FROM {table}"
    );
    let (all, newest): (String, i64) = sqlx::query_as(AssertSqlSafe(sql))
        .fetch_one(pool)
        .await
        .unwrap();
    (serde_json::from_str(&all).unwrap(), newest)
}

/// The same literal as in web/src/data/dbUpgrade.test.ts: a device splits its copy like this.
const APP: &str = r#"{"weekStart":0,"showWeekends":false,"timeZone":"Asia/Tokyo","workDays":[1,2],
    "workStart":480,"workEnd":1020,"reportLayout":{"order":["p:month"],"size":{}},"later":null}"#;

#[tokio::test]
async fn the_one_settings_row_becomes_a_row_for_each_setting() {
    let (_dir, pool) = upgraded_from(&format!(
        "INSERT INTO budget_settings (id, value, created_at, updated_at) VALUES
         ('app', '{APP}', 5, 7), ('year_list', '\"Swim\"', 5, 8), ('sub:1', '{{}}', 5, 9)"
    ))
    .await;
    let (settings, newest) = values(&pool, "settings").await;
    let expected = serde_json::json!({
        "weekStart": 0,
        "showWeekends": false,
        "timeZone": "Asia/Tokyo",
        "workDays": [1, 2],
        "workHours": {"start": 480, "end": 1020},
        "reportLayout": {"order": ["p:month"], "size": {}},
        "later": null,
        "yearList": "Swim",
    });
    assert_eq!(settings, expected);
    assert_eq!(
        newest, 8,
        "an edit waiting on a device is told from an older one"
    );
    let (left, _) = values(&pool, "budget_settings").await;
    assert_eq!(left, serde_json::json!({"sub:1": {}}));
}

const SPACES: &str = "INSERT INTO containers (id, parent_id, name, created_at, updated_at) VALUES
    ('s1', NULL, 'Sabbath', 1, 1), ('w1', NULL, 'Work', 1, 1), ('l1', 'w1', 'Sabbath', 1, 1);";

#[tokio::test]
async fn an_owner_with_data_keeps_what_was_never_stored() {
    let (_dir, pool) = upgraded_from(SPACES).await;
    let (settings, newest) = values(&pool, "settings").await;
    let expected = serde_json::json!({
        "timeZone": "Europe/Madrid", "holidays": "malaga", "yearList": "gym",
    });
    assert_eq!(settings, expected);
    assert_eq!(newest, 0, "older than any edit waiting on a device");
    let (budget, newest) = values(&pool, "budget_settings").await;
    let expected = serde_json::json!({
        "labour_rate": [{"valid_from": "2020-01-01", "rate": 5000}],
        "labour_scope": {"container_ids": ["s1"]},
        "budget_categories": ["Software", "Hardware"],
    });
    assert_eq!(budget, expected);
    assert_eq!(newest, 0);
    let ahead: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM settings WHERE rev < 1 OR rev > (SELECT value FROM rev_counter)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(ahead, 0);
}

#[tokio::test]
async fn what_the_owner_stored_is_kept() {
    let (_dir, pool) = upgraded_from(&format!(
        "{SPACES} INSERT INTO budget_settings (id, value, created_at, updated_at, deleted_at)
         VALUES ('labour_rate', '[1]', 1, 2, NULL), ('labour_scope', '[2]', 1, 2, NULL),
         ('budget_categories', '[3]', 1, 2, 3), ('year_list', '\"\"', 1, 2, NULL),
         ('app', '{{\"timeZone\":\"UTC\"}}', 1, 2, NULL)"
    ))
    .await;
    let (settings, _) = values(&pool, "settings").await;
    let expected = serde_json::json!({"timeZone": "UTC", "holidays": "malaga", "yearList": ""});
    assert_eq!(settings, expected);
    let (budget, _) = values(&pool, "budget_settings").await;
    let expected = serde_json::json!({
        "labour_rate": [1], "labour_scope": [2],
        // A removed one counted as never set.
        "budget_categories": ["Software", "Hardware"],
    });
    assert_eq!(budget, expected);
}

#[tokio::test]
async fn an_empty_database_gets_nobodys_values() {
    let dir = tempfile::tempdir().unwrap();
    let new = block::db::open(&dir.path().join("block.db")).await.unwrap();
    let (_old, old) = upgraded_from("SELECT 1").await;
    for pool in [new, old] {
        for table in ["settings", "budget_settings"] {
            assert_eq!(
                values(&pool, table).await.0,
                serde_json::json!({}),
                "{table}"
            );
        }
    }
}

/// The triggers are back: a write takes the next rev, as it did before.
#[tokio::test]
async fn revs_go_on_from_where_they_were() {
    let dir = tempfile::tempdir().unwrap();
    let (path, _) = at_0023(dir.path()).await;
    let pool = block::db::open(&path).await.unwrap();
    for table in SYNCED.iter().chain(&["settings"]) {
        let counter: i64 = sqlx::query_scalar("SELECT value FROM rev_counter")
            .fetch_one(&pool)
            .await
            .unwrap();
        let sql = format!("UPDATE {table} SET updated_at = 7 WHERE rowid = 1 RETURNING rowid");
        sqlx::query(AssertSqlSafe(sql))
            .fetch_one(&pool)
            .await
            .unwrap();
        let rev: i64 = sqlx::query_scalar(AssertSqlSafe(format!(
            "SELECT rev FROM {table} WHERE rowid = 1"
        )))
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(rev, counter + 1, "{table}");
    }
}

async fn one(path: &Path, sql: &str) -> i64 {
    let options = SqliteConnectOptions::new().filename(path).read_only(true);
    let mut conn = SqliteConnection::connect_with(&options).await.unwrap();
    let value = sqlx::query_scalar(AssertSqlSafe(sql.to_string()))
        .fetch_one(&mut conn)
        .await
        .unwrap();
    conn.close().await.unwrap();
    value
}

const NEWEST: &str = "SELECT MAX(version) FROM _sqlx_migrations";

#[tokio::test]
async fn an_upgrade_leaves_a_copy_of_the_database_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let (path, _) = at_0023(dir.path()).await;
    let pool = block::db::open(&path).await.unwrap();
    pool.close().await;

    let copy = dir.path().join("before-39.db");
    assert_eq!(one(&copy, NEWEST).await, 23);
    assert_eq!(one(&copy, "SELECT COUNT(*) FROM items").await, 2);
    assert_eq!(one(&path, NEWEST).await, 39);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&copy).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600, "others can read it");
    }

    // Nothing is pending any more: opening again makes no other copy.
    block::db::open(&path).await.unwrap().close().await;
    assert_eq!(copies(dir.path()), ["before-39.db"]);
}

fn copies(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.starts_with("before-"))
        .collect();
    names.sort();
    names
}

#[tokio::test]
async fn a_new_database_needs_no_copy() {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    pool.close().await;
    assert!(copies(dir.path()).is_empty());
}

/// The migration must not run without the copy.
#[tokio::test]
async fn an_upgrade_stops_when_the_copy_cannot_be_made() {
    let dir = tempfile::tempdir().unwrap();
    let (path, _) = at_0023(dir.path()).await;
    // A folder sits where the copy is written first.
    std::fs::create_dir_all(dir.path().join("before-39.db.part").join("x")).unwrap();
    let error = block::db::open(&path).await.unwrap_err();
    assert!(format!("{error:#}").contains("before-39.db"), "{error:#}");
    assert_eq!(one(&path, NEWEST).await, 23);
}

/// Starting again after a failed upgrade uses the copy that is there. A copy of something else,
/// left by an earlier upgrade that was undone, is neither trusted nor overwritten.
#[tokio::test]
async fn a_copy_is_reused_only_when_it_is_of_this_database_as_it_is_now() {
    let dir = tempfile::tempdir().unwrap();
    let (path, _) = at_0023(dir.path()).await;
    let copy = dir.path().join("before-39.db");
    std::fs::copy(&path, &copy).unwrap();
    let was = std::fs::metadata(&copy).unwrap().modified().unwrap();
    let undo = std::fs::read(&path).unwrap();
    block::db::open(&path).await.unwrap().close().await;
    assert_eq!(copies(dir.path()), ["before-39.db"]);
    assert_eq!(std::fs::metadata(&copy).unwrap().modified().unwrap(), was);

    std::fs::write(&path, undo).unwrap();
    let mut conn = SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(&path))
        .await
        .unwrap();
    sqlx::query("UPDATE items SET name = 'written after going back'")
        .execute(&mut conn)
        .await
        .unwrap();
    conn.close().await.unwrap();
    block::db::open(&path).await.unwrap().close().await;
    assert_eq!(copies(dir.path()), ["before-39-2.db", "before-39.db"]);
    let written = "SELECT COUNT(*) FROM items WHERE name = 'written after going back'";
    assert_eq!(one(&copy, written).await, 0);
    assert_eq!(one(&dir.path().join("before-39-2.db"), written).await, 2);
}

/// Going back to the version before the upgrade: the copy is put in place as it was, because the
/// older version refuses a database it does not know. Upgrading once more starts a new owner.
#[tokio::test]
async fn the_copy_from_before_goes_back_without_being_upgraded() {
    let dir = tempfile::tempdir().unwrap();
    let (path, before) = at_0023(dir.path()).await;
    let owner = "SELECT id FROM people WHERE is_owner = 1";
    let pool = block::db::open(&path).await.unwrap();
    let first: String = sqlx::query_scalar(owner).fetch_one(&pool).await.unwrap();
    pool.close().await;

    let copy = dir.path().join("before-39.db");
    let now = 1_797_567_906_000;
    block::backup::restore(&copy, &path, now).await.unwrap();
    assert_eq!(one(&path, NEWEST).await, 23);

    let pool = block::db::open(&path).await.unwrap();
    let again: String = sqlx::query_scalar(owner).fetch_one(&pool).await.unwrap();
    assert_ne!(again, first);
    let items: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM items")
        .fetch_one(&pool)
        .await
        .unwrap();
    let had = before.iter().find(|(name, _)| name == "items").unwrap();
    assert_eq!(items, had.1.len() as i64);
}

/// A released database: the migrations `had` accepts ran, and those of sign-in and people are
/// missing. Its rows are the owner's afterwards, unchanged, and its schema that of a new one.
async fn takes_in_people(had: impl Fn(u32) -> bool) {
    const DESK: [&str; 2] = ["desk_threads", "desk_told"];
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("block.db");
    let options = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    // Sports and food came after people, so no released database has them.
    let released = migrations(dir.path(), |version| version <= 31 && had(version)).await;
    released.run(&pool).await.unwrap();
    let mut there = [&SYNCED[..], &["push_subscriptions", "clickup_raw"]].concat();
    if had(25) {
        there.extend(LIBRARY);
    }
    if had(28) {
        there.extend(DESK);
    }
    fill_tables(&pool, &there).await;
    there.push("rev_counter");
    let before = contents_of(&pool, &there).await;
    pool.close().await;

    let pool = block::db::open(&path).await.unwrap();
    assert_eq!(copies(dir.path()), ["before-39.db"]);
    let copy = dir.path().join("before-39.db");
    let applied = "SELECT COUNT(*) FROM _sqlx_migrations";
    assert_eq!(one(&copy, applied).await, released.iter().count() as i64);
    assert_eq!(one(&copy, "SELECT COUNT(*) FROM items").await, 2);

    let owner = block::people::owner_id(&pool).await.unwrap();
    let after = contents_of(&pool, &there).await;
    for ((table, was), (_, mut is)) in before.iter().zip(after) {
        is.retain(|row| !MISSING.iter().any(|id| row["id"] == *id));
        same_as_before(table, was, &is);
    }
    let personal = |table: &&&str| !DESK.contains(table) && !SERVER.contains(table);
    for table in there.iter().filter(personal).chain(&["push_subscriptions"]) {
        let sql = format!("SELECT COUNT(*) FROM {table} WHERE person_id != ?");
        let of_others: i64 = sqlx::query_scalar(AssertSqlSafe(sql))
            .bind(&owner)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(of_others, 0, "{table}");
    }

    // Whichever ran first, the schema is that of a new database.
    let fresh = tempfile::tempdir().unwrap();
    let new = block::db::open(&fresh.path().join("block.db"))
        .await
        .unwrap();
    let schema = async |pool: &SqlitePool| {
        sqlx::query_as::<_, (String, String)>(
            "SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name",
        )
        .fetch_all(pool)
        .await
        .unwrap()
    };
    assert_eq!(schema(&pool).await, schema(&new).await);
}

#[tokio::test]
async fn a_database_at_0017_takes_in_people_after_a_copy() {
    takes_in_people(|version| version <= 17).await;
}

#[tokio::test]
async fn a_database_that_has_the_desk_already_takes_in_people_after_a_copy() {
    takes_in_people(|version| ![23, 25, 26, 27, 30, 31, 32, 33].contains(&version)).await;
}

/// v0.5.0: the Library's marks stay, also the one whose title is gone.
#[tokio::test]
async fn a_database_that_has_the_library_already_takes_in_people_after_a_copy() {
    takes_in_people(|version| ![23, 30, 31, 32, 33].contains(&version)).await;
}

/// A database of v0.7.0 with two people: the upgrade gives both the shipped catalogue, and what
/// one of them deletes from it stays deleted at every later start.
#[tokio::test]
async fn an_upgrade_gives_everyone_the_catalogue_once() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("block.db");
    let options = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    migrations_up_to(dir.path(), 31)
        .await
        .run(&pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO people (id, name, color, created_at) VALUES ('sam', 'Sam', 'teal', 1)",
    )
    .execute(&pool)
    .await
    .unwrap();
    pool.close().await;

    const TABLES: [&str; 3] = ["workout_plans", "workout_templates", "template_exercises"];
    let counts = async |pool: &SqlitePool| {
        let mut counts = Vec::new();
        for table in TABLES {
            let sql = format!(
                "SELECT COUNT(*) FROM {table} GROUP BY person_id ORDER BY person_id = 'sam'"
            );
            let each: Vec<i64> = sqlx::query_scalar(AssertSqlSafe(sql))
                .fetch_all(pool)
                .await
                .unwrap();
            assert_eq!(each.len(), 2, "{table}");
            assert_eq!(each[0], each[1], "{table}");
            counts.push(each[0]);
        }
        counts
    };
    let pool = block::db::open(&path).await.unwrap();
    let common: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM exercises")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(common, 121, "one row for everybody");
    let first = counts(&pool).await;
    assert_eq!(first, [2, 12, 72]);
    sqlx::query(
        "UPDATE workout_plans SET deleted_at = 5, updated_at = 1800000000000
         WHERE person_id = 'sam'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let rev = "SELECT value FROM rev_counter";
    let was: i64 = sqlx::query_scalar(rev).fetch_one(&pool).await.unwrap();
    pool.close().await;

    let pool = block::db::open(&path).await.unwrap();
    assert_eq!(counts(&pool).await, first);
    let is: i64 = sqlx::query_scalar(rev).fetch_one(&pool).await.unwrap();
    assert_eq!(is, was, "nothing was written again");
    let live: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM workout_plans WHERE person_id = 'sam' AND deleted_at IS NULL",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(live, 0);
    let broken = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert!(broken.is_empty());
}
