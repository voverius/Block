//! Daily figures and activities of Garmin, written into `garmin_days` and `garmin_activities` of
//! one person. They come from that person's own account (`account`), or once from the database of
//! another program, which is opened read-only. Only figures Garmin actually has are written, so an
//! empty or zero value never replaces a stored one.

pub mod account;

use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

use anyhow::Context;
use serde_json::Value;
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection};
use sqlx::{AssertSqlSafe, Connection, Row, SqlitePool};

/// Rows inserted or changed by one import.
#[derive(Debug, Default)]
pub struct Counts {
    pub days: u64,
    pub activities: u64,
}

#[derive(Default)]
struct Day {
    steps: Option<i64>,
    resting: Option<f64>,
    active: Option<f64>,
    total: Option<f64>,
    weight: Option<f64>,
}

struct Activity {
    id: i64,
    start: String,
    kind: Option<String>,
    figures: Value,
}

/// A figure above zero; anything else counts as not measured.
fn number(value: &Value) -> Option<f64> {
    value.as_f64().filter(|n| *n > 0.0)
}

/// Garmin weighs in grams.
fn kilograms(value: &Value) -> Option<f64> {
    number(value).map(|grams| grams / 1000.0)
}

/// Daily kinds, the most complete and freshest first: each figure comes from the first that has it.
const KINDS: [&str; 5] = [
    "user_summary",
    "daily_summary",
    "steps",
    "weight",
    "weight_all",
];

impl Day {
    fn fill(&mut self, kind: &str, value: &Value) {
        match kind {
            "weight" => {
                let weight = kilograms(&value["latestWeight"]["weight"]);
                self.weight = self.weight.or(weight);
            }
            "weight_all" => {
                let rows = value.as_array().into_iter().flatten().rev();
                let weight = rows.filter_map(|row| kilograms(&row["weight"])).next();
                self.weight = self.weight.or(weight);
            }
            _ => {
                // The summaries of many days at once name the same figures differently.
                let burned = &value["calories"];
                let either = |flat: &str, nested: &Value| number(&value[flat]).or(number(nested));
                let steps = either("totalSteps", &value["movement"]["steps"]["value"]);
                let resting = either("bmrKilocalories", &burned["burnedResting"]);
                let active = either("activeKilocalories", &burned["burnedActive"]);
                let total = either("totalKilocalories", &burned["burnedTotal"]);
                self.steps = self.steps.or(steps.map(|n| n as i64));
                self.resting = self.resting.or(resting);
                self.active = self.active.or(active);
                self.total = self.total.or(total);
            }
        }
    }

    fn is_empty(&self) -> bool {
        self.steps.is_none()
            && self.resting.is_none()
            && self.active.is_none()
            && self.total.is_none()
            && self.weight.is_none()
    }
}

async fn read(path: &Path) -> anyhow::Result<(BTreeMap<String, Day>, Vec<Activity>)> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .read_only(true)
        .busy_timeout(Duration::from_secs(5));
    let mut source = SqliteConnection::connect_with(&options)
        .await
        .with_context(|| format!("opening {}", path.display()))?;

    let mut days: BTreeMap<String, Day> = BTreeMap::new();
    for kind in KINDS {
        let rows = sqlx::query("SELECT date, json FROM daily WHERE kind = ?")
            .bind(kind)
            .fetch_all(&mut source)
            .await?;
        for row in rows {
            let date: String = row.try_get("date")?;
            let json: String = row.try_get("json")?;
            let Ok(value) = serde_json::from_str::<Value>(&json) else {
                tracing::warn!("garmin: unreadable {kind} for {date}");
                continue;
            };
            days.entry(date).or_default().fill(kind, &value);
        }
    }
    days.retain(|_, day| !day.is_empty());

    let rows = sqlx::query("SELECT id, start_local, type, json FROM activities ORDER BY id")
        .fetch_all(&mut source)
        .await?;
    let mut activities = Vec::new();
    for row in rows {
        let json: Option<String> = row.try_get("json")?;
        let start: Option<String> = row.try_get("start_local")?;
        let Some(start) = start.filter(|s| s.get(..10).is_some()) else {
            continue;
        };
        activities.push(Activity {
            id: row.try_get("id")?,
            start,
            kind: row.try_get("type")?,
            figures: json
                .and_then(|j| serde_json::from_str(&j).ok())
                .unwrap_or_default(),
        });
    }
    source.close().await?;
    Ok((days, activities))
}

/// An upsert that keeps stored figures where the new one is empty, and touches the row (and so its
/// `rev`) only when something differs.
fn upsert(table: &str, columns: &[&str]) -> String {
    let merged: Vec<String> = columns
        .iter()
        .map(|c| format!("COALESCE(excluded.{c}, {table}.{c})"))
        .collect();
    let set: Vec<String> = columns
        .iter()
        .zip(&merged)
        .map(|(c, value)| format!("{c} = {value}"))
        .collect();
    let differs: Vec<String> = columns
        .iter()
        .zip(&merged)
        .map(|(c, value)| format!("{value} IS NOT {table}.{c}"))
        .collect();
    format!(
        "INSERT INTO {table} (person_id, id, created_at, updated_at, {}) VALUES (?, ?, ?, ?{}) \
         ON CONFLICT (person_id, id) DO UPDATE SET updated_at = excluded.updated_at, {} WHERE {}",
        columns.join(", "),
        ", ?".repeat(columns.len()),
        set.join(", "),
        differs.join(" OR "),
    )
}

/// Copies everything in the Garmin database at `path` into the rows of `person`.
pub async fn import(
    pool: &SqlitePool,
    person: &str,
    path: &Path,
    now_ms: i64,
) -> anyhow::Result<Counts> {
    let (days, activities) = read(path).await?;
    let mut tx = pool.begin().await?;
    let counts = store(&mut tx, person, &days, &activities, now_ms).await?;
    tx.commit().await?;
    Ok(counts)
}

/// Writes what differs into the rows of one person.
async fn store(
    conn: &mut SqliteConnection,
    person: &str,
    days: &BTreeMap<String, Day>,
    activities: &[Activity],
    now_ms: i64,
) -> sqlx::Result<Counts> {
    let mut counts = Counts::default();
    let sql = upsert(
        "garmin_days",
        &[
            "date",
            "steps",
            "resting_kcal",
            "active_kcal",
            "total_kcal",
            "weight_kg",
        ],
    );
    for (date, day) in days {
        counts.days += sqlx::query(AssertSqlSafe(sql.clone()))
            .bind(person)
            .bind(date)
            .bind(now_ms)
            .bind(now_ms)
            .bind(date)
            .bind(day.steps)
            .bind(day.resting)
            .bind(day.active)
            .bind(day.total)
            .bind(day.weight)
            .execute(&mut *conn)
            .await?
            .rows_affected();
    }

    let sql = upsert(
        "garmin_activities",
        &[
            "date",
            "type",
            "start",
            "seconds",
            "kcal",
            "bmr_kcal",
            "distance_m",
            "avg_hr",
            "max_hr",
        ],
    );
    for activity in activities {
        let figures = &activity.figures;
        counts.activities += sqlx::query(AssertSqlSafe(sql.clone()))
            .bind(person)
            .bind(activity.id.to_string())
            .bind(now_ms)
            .bind(now_ms)
            .bind(&activity.start[..10])
            .bind(&activity.kind)
            .bind(&activity.start)
            .bind(number(&figures["duration"]))
            .bind(number(&figures["calories"]))
            .bind(number(&figures["bmrCalories"]))
            .bind(number(&figures["distance"]))
            .bind(number(&figures["averageHR"]))
            .bind(number(&figures["maxHR"]))
            .execute(&mut *conn)
            .await?
            .rows_affected();
    }
    Ok(counts)
}
