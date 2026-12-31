//! Revision-based sync: clients pull rows with `rev` above the last one they saw and push rows
//! that win by last-writer-wins on `updated_at`. Both only ever touch the rows of one person, and
//! those of the common tables, which everyone reads and writes.

use std::collections::BTreeMap;

use serde_json::{Map, Value};
use sqlx::sqlite::SqliteConnection;
use sqlx::{AssertSqlSafe, Row, SqlitePool};

pub struct Table {
    pub name: &'static str,
    pub key: &'static [&'static str],
    /// Columns stored as JSON text that travel as JSON values.
    pub json: &'static [&'static str],
    /// Its rows are everyone's: it has no `person_id`.
    pub common: bool,
}

const fn table(
    name: &'static str,
    key: &'static [&'static str],
    json: &'static [&'static str],
) -> Table {
    Table {
        name,
        key,
        json,
        common: false,
    }
}

/// A table all people of the install share. What one of them thinks of a row, such as hiding it,
/// goes in a personal table beside it.
const fn common(
    name: &'static str,
    key: &'static [&'static str],
    json: &'static [&'static str],
) -> Table {
    Table {
        name,
        key,
        json,
        common: true,
    }
}

/// Synced tables in foreign-key order, each keyed by `person_id` and then `key`, or by `key` alone
/// when it is common. `clickup_raw` is deliberately absent.
pub const TABLES: [Table; 46] = [
    table("containers", &["id"], &[]),
    table("items", &["id"], &[]),
    table("time_entries", &["id"], &[]),
    table("tags", &["id"], &[]),
    table("item_tags", &["item_id", "tag_id"], &[]),
    table("time_entry_tags", &["time_entry_id", "tag_id"], &[]),
    table("checklists", &["id"], &[]),
    table("checklist_items", &["id"], &[]),
    table("field_defs", &["id"], &["config"]),
    table("field_values", &["item_id", "field_def_id"], &["value"]),
    table("comments", &["id"], &["rich"]),
    table("attachments", &["id"], &[]),
    table("recurrences", &["id"], &["rule"]),
    table("reminders", &["id"], &[]),
    table("statuses", &["id"], &[]),
    table("item_links", &["item_id", "other_item_id", "kind"], &[]),
    table("field_locations", &["field_def_id", "container_id"], &[]),
    table("views", &["id"], &["settings"]),
    table("report_cards", &["id"], &["config"]),
    table("builds", &["id"], &[]),
    table("expenses", &["id"], &[]),
    table("budget_settings", &["id"], &["value"]),
    table("settings", &["id"], &["value"]),
    table("routines", &["id"], &["pauses"]),
    table("routine_targets", &["routine_id", "effective_from"], &[]),
    table("routine_checkins", &["routine_id", "date"], &[]),
    table("titles", &["id"], &["creators", "genres", "facts"]),
    table("title_marks", &["title_id"], &["taste_off"]),
    table("library_state", &["id"], &["value"]),
    common("exercises", &["id"], &["muscles"]),
    table("exercise_marks", &["exercise_id"], &[]),
    table("workout_plans", &["id"], &[]),
    table("workout_templates", &["id"], &[]),
    table("template_exercises", &["id"], &[]),
    table("workouts", &["id"], &["variants", "settings", "snapshot"]),
    table("workout_sets", &["id"], &[]),
    common("foods", &["id"], &["aliases"]),
    common("recipes", &["id"], &["slots", "tags"]),
    table("recipe_marks", &["recipe_id"], &[]),
    common("recipe_ingredients", &["id"], &[]),
    table("food_phases", &["id"], &["rule"]),
    table("food_entries", &["id"], &[]),
    table("food_days", &["id"], &[]),
    table("garmin_days", &["id"], &[]),
    table("garmin_activities", &["id"], &[]),
    table("weigh_ins", &["id"], &[]),
];

/// Tables only the server writes: devices receive them through pull, pushes of them are refused.
const SERVER_ONLY: [&str; 2] = ["garmin_days", "garmin_activities"];

/// Columns a client never writes: ClickUp identity and the server-assigned revision.
const READ_ONLY: [&str; 2] = ["clickup_id", "rev"];

/// Who added a common row: whoever sends it first, whatever the row says.
const CREATOR: &str = "created_by";

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    #[error("{0}")]
    BadRequest(String),
    #[error("{0}")]
    Conflict(String),
    #[error(transparent)]
    Db(sqlx::Error),
}

impl From<sqlx::Error> for SyncError {
    fn from(error: sqlx::Error) -> Self {
        use sqlx::error::ErrorKind;
        let Some(db) = error.as_database_error() else {
            return Self::Db(error);
        };
        let message = db.message().to_string();
        match db.kind() {
            ErrorKind::UniqueViolation => Self::Conflict(message),
            ErrorKind::ForeignKeyViolation
            | ErrorKind::NotNullViolation
            | ErrorKind::CheckViolation => Self::BadRequest(message),
            _ => Self::Db(error),
        }
    }
}

struct Column {
    name: String,
    kind: String,
}

/// The columns that travel. Whose row it is never does: the request says who is asking.
async fn columns(conn: &mut SqliteConnection, table: &str) -> Result<Vec<Column>, SyncError> {
    let rows = sqlx::query(AssertSqlSafe(format!("PRAGMA table_info({table})")))
        .fetch_all(conn)
        .await?;
    Ok(rows
        .iter()
        .map(|row| Column {
            name: row.get("name"),
            kind: row.get::<String, _>("type").to_uppercase(),
        })
        .filter(|column| column.name != "person_id")
        .collect())
}

async fn current_rev(conn: &mut SqliteConnection) -> Result<i64, SyncError> {
    Ok(sqlx::query_scalar("SELECT value FROM rev_counter")
        .fetch_one(conn)
        .await?)
}

async fn db_id(conn: &mut SqliteConnection) -> Result<String, SyncError> {
    Ok(
        sqlx::query_scalar("SELECT value FROM db_meta WHERE key = 'db_id'")
            .fetch_one(conn)
            .await?,
    )
}

/// One person's rows, or everyone's of a common table, with `rev > since` as JSON objects, oldest change first.
async fn select(
    conn: &mut SqliteConnection,
    table: &Table,
    person: &str,
    since: i64,
) -> Result<Vec<Value>, SyncError> {
    let pairs: Vec<String> = columns(conn, table.name)
        .await?
        .iter()
        .map(|column| {
            let name = &column.name;
            if table.json.contains(&name.as_str()) {
                format!("'{name}', json(\"{name}\")")
            } else {
                format!("'{name}', \"{name}\"")
            }
        })
        .collect();
    let whose = if table.common {
        ""
    } else {
        "person_id = ? AND "
    };
    let sql = format!(
        "SELECT json_object({}) FROM {} WHERE {whose}rev > ? ORDER BY rev",
        pairs.join(", "),
        table.name
    );
    let mut query = sqlx::query_scalar(AssertSqlSafe(sql));
    if !table.common {
        query = query.bind(person);
    }
    let rows: Vec<String> = query.bind(since).fetch_all(conn).await?;
    rows.iter()
        .map(|row| serde_json::from_str(row).map_err(|e| SyncError::BadRequest(e.to_string())))
        .collect()
}

/// Every row of this person in one synced table, soft-deleted rows included.
pub async fn table_rows(
    pool: &SqlitePool,
    person: &str,
    name: &str,
) -> Result<Vec<Value>, SyncError> {
    let Some(table) = TABLES.iter().find(|table| table.name == name) else {
        return bad(format!("table {name:?} is not syncable"));
    };
    select(&mut *pool.acquire().await?, table, person, 0).await
}

/// Every row of this person with `rev > since`, soft-deleted rows included.
pub async fn pull(pool: &SqlitePool, person: &str, since: i64) -> Result<Value, SyncError> {
    let mut tx = pool.begin().await?;
    let rev = current_rev(&mut tx).await?;
    let db_id = db_id(&mut tx).await?;
    let mut changes = Map::new();
    for table in &TABLES {
        let rows = select(&mut tx, table, person, since).await?;
        if !rows.is_empty() {
            changes.insert(table.name.to_string(), Value::Array(rows));
        }
    }
    tx.commit().await?;
    Ok(serde_json::json!({"rev": rev, "db_id": db_id, "changes": changes}))
}

fn bad<T>(message: String) -> Result<T, SyncError> {
    Err(SyncError::BadRequest(message))
}

/// Applies a push of this person in one transaction and returns the new global rev and the
/// database id.
/// A push meant for another database (`expected`) is refused and writes nothing.
pub async fn push(
    pool: &SqlitePool,
    person: &str,
    expected: Option<&str>,
    changes: BTreeMap<String, Value>,
) -> Result<(i64, String), SyncError> {
    for name in changes.keys() {
        if !TABLES.iter().any(|table| table.name == name) {
            return bad(format!("table {name:?} is not syncable"));
        }
        if SERVER_ONLY.contains(&name.as_str()) {
            return bad(format!("table {name:?} is written by the server only"));
        }
    }
    let mut tx = pool.begin().await?;
    let db_id = db_id(&mut tx).await?;
    if expected.is_some_and(|expected| expected != db_id) {
        return Err(SyncError::Conflict("database".into()));
    }
    sqlx::query("PRAGMA defer_foreign_keys = ON")
        .execute(&mut *tx)
        .await?;
    for table in &TABLES {
        let Some(rows) = changes.get(table.name) else {
            continue;
        };
        let Some(rows) = rows.as_array() else {
            return bad(format!("{}: expected an array of rows", table.name));
        };
        let known = columns(&mut tx, table.name).await?;
        for row in rows {
            write(&mut tx, person, table, &known, row).await?;
        }
    }
    let rev = current_rev(&mut tx).await?;
    tx.commit().await?;
    Ok((rev, db_id))
}

/// Starts the name of a row that lost it, as `\x1f<id that kept it>\x1f<own id>`. The row is
/// deleted, the name stays unique, and later rows that point at its id can be led on.
const RETIRED: char = '\u{1f}';

/// The columns that make a row's name unique beyond its id.
fn unique_name(table: &str) -> &'static [&'static str] {
    match table {
        "tags" => &["name"],
        "statuses" => &["container_id", "name"],
        _ => &[],
    }
}

/// Writes one pushed row. Two devices can each make a tag or status of the same name before
/// they sync, so the row already there keeps the name: a live newcomer is applied to it, the
/// newcomer's own id is stored as deleted, and links to that id go to the one that stayed.
/// The pull that follows brings the device in line.
async fn write(
    conn: &mut SqliteConnection,
    person: &str,
    table: &Table,
    known: &[Column],
    row: &Value,
) -> Result<(), SyncError> {
    let Some(fields) = row.as_object() else {
        return upsert(conn, person, table, known, row).await;
    };
    let (column, kept) = if matches!(table.name, "item_tags" | "time_entry_tags") {
        ("tag_id", tag_that_kept(conn, person, fields).await?)
    } else {
        (
            "id",
            holder_of_name(conn, person, table.name, fields).await?,
        )
    };
    let Some(kept) = kept else {
        return upsert(conn, person, table, known, row).await;
    };
    let is_link = column == "tag_id";
    let deleted = fields.get("deleted_at").is_some_and(|at| !at.is_null());
    // Removing a link is meant for the tag; deleting one's own duplicate is not.
    if is_link || !deleted {
        let mut moved = fields.clone();
        // An empty colour of the newcomer does not clear the one there.
        moved.retain(|name, value| name == "deleted_at" || !value.is_null());
        moved.insert(column.into(), kept.clone().into());
        upsert(conn, person, table, known, &Value::Object(moved)).await?;
    }
    let mut retired = fields.clone();
    if !deleted {
        let at = fields.get("updated_at").cloned().unwrap_or_default();
        retired.insert("deleted_at".into(), at);
    }
    if !is_link {
        let own = fields.get("id").and_then(Value::as_str).unwrap_or_default();
        let name = format!("{RETIRED}{kept}{RETIRED}{own}");
        retired.insert("name".into(), name.into());
    }
    upsert(conn, person, table, known, &Value::Object(retired)).await
}

/// The id of another row of this person that already has this row's name.
async fn holder_of_name(
    conn: &mut SqliteConnection,
    person: &str,
    table: &str,
    row: &Map<String, Value>,
) -> Result<Option<String>, SyncError> {
    let columns = unique_name(table);
    let values: Vec<&str> = columns
        .iter()
        .filter_map(|column| row.get(*column).and_then(Value::as_str))
        .collect();
    let Some(id) = row.get("id").and_then(Value::as_str) else {
        return Ok(None);
    };
    if columns.is_empty() || values.len() < columns.len() {
        return Ok(None);
    }
    let same: Vec<String> = columns.iter().map(|c| format!("{c} = ?")).collect();
    let sql = format!(
        "SELECT id FROM {table} WHERE person_id = ? AND {} AND id <> ?",
        same.join(" AND ")
    );
    let mut query = sqlx::query_scalar(AssertSqlSafe(sql)).bind(person);
    for value in values.into_iter().chain([id]) {
        query = query.bind(value.to_string());
    }
    Ok(query.fetch_optional(conn).await?)
}

/// For a link to a tag that lost its name: the id of the tag that kept it.
async fn tag_that_kept(
    conn: &mut SqliteConnection,
    person: &str,
    link: &Map<String, Value>,
) -> Result<Option<String>, SyncError> {
    let Some(id) = link.get("tag_id").and_then(Value::as_str) else {
        return Ok(None);
    };
    let name: Option<String> =
        sqlx::query_scalar("SELECT name FROM tags WHERE person_id = ? AND id = ?")
            .bind(person)
            .bind(id)
            .fetch_optional(conn)
            .await?;
    Ok(name
        .as_deref()
        .and_then(|name| name.strip_prefix(RETIRED))
        .and_then(|rest| rest.split_once(RETIRED))
        .map(|(kept, _)| kept.to_string()))
}

async fn upsert(
    conn: &mut SqliteConnection,
    person: &str,
    table: &Table,
    known: &[Column],
    row: &Value,
) -> Result<(), SyncError> {
    let name = table.name;
    let Some(row) = row.as_object() else {
        return bad(format!("{name}: every row must be an object"));
    };
    for required in table.key.iter().chain(&["updated_at"]) {
        if row.get(*required).is_none_or(Value::is_null) {
            return bad(format!("{name}: row is missing {required}"));
        }
    }
    let mut row = row.clone();
    if !row.contains_key("created_at") && known.iter().any(|c| c.name == "created_at") {
        row.insert("created_at".into(), row["updated_at"].clone());
    }
    if known.iter().any(|c| c.name == CREATOR) {
        row.insert(CREATOR.into(), person.into());
    }
    let present: Vec<&Column> = known
        .iter()
        .filter(|c| !READ_ONLY.contains(&c.name.as_str()) && row.contains_key(&c.name))
        .collect();
    let names: Vec<String> = present.iter().map(|c| format!("\"{}\"", c.name)).collect();
    let updates: Vec<String> = present
        .iter()
        .filter(|c| !table.key.contains(&c.name.as_str()) && c.name != CREATOR)
        .map(|c| format!("\"{0}\" = excluded.\"{0}\"", c.name))
        .collect();
    let (whose, stamp) = if table.common {
        ("", "")
    } else {
        ("person_id, ", "?, ")
    };
    let sql = format!(
        "INSERT INTO {name} ({whose}{}) VALUES ({stamp}{}) \
         ON CONFLICT ({whose}{}) DO UPDATE SET {} \
         WHERE excluded.updated_at >= {name}.updated_at",
        names.join(", "),
        vec!["?"; present.len()].join(", "),
        table.key.join(", "),
        updates.join(", "),
    );
    let mut query = sqlx::query(AssertSqlSafe(sql));
    if !table.common {
        query = query.bind(person);
    }
    for column in &present {
        let is_json = table.json.contains(&column.name.as_str());
        query = bind(query, name, column, is_json, &row[&column.name])?;
    }
    query.execute(conn).await?;
    Ok(())
}

type Query<'q> = sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments>;

fn bind<'q>(
    query: Query<'q>,
    table: &str,
    column: &Column,
    is_json: bool,
    value: &Value,
) -> Result<Query<'q>, SyncError> {
    let wrong = || bad(format!("{table}.{}: unexpected value {value}", column.name));
    if is_json {
        return Ok(match value {
            Value::Null => query.bind(None::<String>),
            other => query.bind(other.to_string()),
        });
    }
    Ok(match (value, column.kind.as_str()) {
        (Value::Null, _) => query.bind(None::<String>),
        (Value::Bool(flag), "INTEGER") => query.bind(i64::from(*flag)),
        (Value::Number(number), "INTEGER") => match number.as_i64() {
            Some(int) => query.bind(int),
            None => return wrong(),
        },
        (Value::Number(number), "REAL") => query.bind(number.as_f64().unwrap_or_default()),
        (Value::String(text), "TEXT") => query.bind(text.clone()),
        _ => return wrong(),
    })
}
