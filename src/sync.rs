//! Revision-based sync: clients pull rows with `rev` above the last one they saw and push rows
//! that win by last-writer-wins on `updated_at`.

use std::collections::BTreeMap;

use serde_json::{Map, Value};
use sqlx::sqlite::SqliteConnection;
use sqlx::{AssertSqlSafe, Row, SqlitePool};

pub struct Table {
    pub name: &'static str,
    pub key: &'static [&'static str],
    /// Columns stored as JSON text that travel as JSON values.
    pub json: &'static [&'static str],
}

const fn table(
    name: &'static str,
    key: &'static [&'static str],
    json: &'static [&'static str],
) -> Table {
    Table { name, key, json }
}

/// Synced tables in foreign-key order. `clickup_raw` is deliberately absent.
pub const TABLES: [Table; 28] = [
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
    table("routines", &["id"], &["pauses"]),
    table("routine_targets", &["routine_id", "effective_from"], &[]),
    table("routine_checkins", &["routine_id", "date"], &[]),
    table("titles", &["id"], &["creators", "genres", "facts"]),
    table("title_marks", &["title_id"], &["taste_off"]),
    table("library_state", &["id"], &["value"]),
];

/// Columns a client never writes: ClickUp identity and the server-assigned revision.
const READ_ONLY: [&str; 2] = ["clickup_id", "rev"];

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

/// The rows of one synced table with `rev > since` as JSON objects, oldest change first.
async fn select(
    conn: &mut SqliteConnection,
    table: &Table,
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
    let sql = format!(
        "SELECT json_object({}) FROM {} WHERE rev > ? ORDER BY rev",
        pairs.join(", "),
        table.name
    );
    let rows: Vec<String> = sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(since)
        .fetch_all(conn)
        .await?;
    rows.iter()
        .map(|row| serde_json::from_str(row).map_err(|e| SyncError::BadRequest(e.to_string())))
        .collect()
}

/// Every row of one synced table, soft-deleted rows included.
pub async fn table_rows(pool: &SqlitePool, name: &str) -> Result<Vec<Value>, SyncError> {
    let Some(table) = TABLES.iter().find(|table| table.name == name) else {
        return bad(format!("table {name:?} is not syncable"));
    };
    select(&mut *pool.acquire().await?, table, 0).await
}

/// Every row of every synced table with `rev > since`, soft-deleted rows included.
pub async fn pull(pool: &SqlitePool, since: i64) -> Result<Value, SyncError> {
    let mut tx = pool.begin().await?;
    let rev = current_rev(&mut tx).await?;
    let db_id = db_id(&mut tx).await?;
    let mut changes = Map::new();
    for table in &TABLES {
        let rows = select(&mut tx, table, since).await?;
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

/// Applies a client push in one transaction and returns the new global rev and the database id.
pub async fn push(
    pool: &SqlitePool,
    changes: BTreeMap<String, Value>,
) -> Result<(i64, String), SyncError> {
    for name in changes.keys() {
        if !TABLES.iter().any(|table| table.name == name) {
            return bad(format!("table {name:?} is not syncable"));
        }
    }
    let mut tx = pool.begin().await?;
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
            upsert(&mut tx, table, &known, row).await?;
        }
    }
    let rev = current_rev(&mut tx).await?;
    let db_id = db_id(&mut tx).await?;
    tx.commit().await?;
    Ok((rev, db_id))
}

async fn upsert(
    conn: &mut SqliteConnection,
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
    let present: Vec<&Column> = known
        .iter()
        .filter(|c| !READ_ONLY.contains(&c.name.as_str()) && row.contains_key(&c.name))
        .collect();
    let names: Vec<String> = present.iter().map(|c| format!("\"{}\"", c.name)).collect();
    let updates: Vec<String> = present
        .iter()
        .filter(|c| !table.key.contains(&c.name.as_str()))
        .map(|c| format!("\"{0}\" = excluded.\"{0}\"", c.name))
        .collect();
    let sql = format!(
        "INSERT INTO {name} ({}) VALUES ({}) ON CONFLICT ({}) DO UPDATE SET {} \
         WHERE excluded.updated_at >= {name}.updated_at",
        names.join(", "),
        vec!["?"; present.len()].join(", "),
        table.key.join(", "),
        updates.join(", "),
    );
    let mut query = sqlx::query(AssertSqlSafe(sql));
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
