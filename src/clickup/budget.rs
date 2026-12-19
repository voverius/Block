//! Budget import: maps the items of a ClickUp budget list (custom fields Cost, Expense Type, Year,
//! Month, Hours) into `expenses`. It reads only what an earlier import stored, so it needs no
//! token and no API call, and it is idempotent on `clickup_id`.

use std::collections::{BTreeMap, HashMap, HashSet};

use anyhow::Context;
use serde_json::Value;
use sqlx::SqlitePool;

use super::import::Summary;
use super::parse;
use super::store::new_id;

/// A budget list is any list that has both the Cost and the Expense Type field.
const REQUIRED: [&str; 2] = ["Cost", "Expense Type"];

struct Def {
    id: String,
    options: Vec<(i64, String, String)>,
}

impl Def {
    fn new(id: String, config: &str) -> Self {
        let config: Value = serde_json::from_str(config).unwrap_or(Value::Null);
        let options = config["options"]
            .as_array()
            .map(|all| {
                all.iter()
                    .filter_map(|o| {
                        let index = parse::int(o.get("orderindex"))?;
                        let id = o["id"].as_str().unwrap_or_default().to_string();
                        Some((
                            index,
                            id,
                            o["name"].as_str().unwrap_or_default().to_string(),
                        ))
                    })
                    .collect()
            })
            .unwrap_or_default();
        Self { id, options }
    }

    /// Name of the chosen option; the stored value is its order index (or its id).
    fn choice(&self, value: &Value) -> Option<&str> {
        let by_index = parse::int(Some(value));
        self.options
            .iter()
            .find(|(index, id, _)| Some(*index) == by_index || value.as_str() == Some(id))
            .map(|(_, _, name)| name.as_str())
    }

    /// Order index of the chosen option.
    fn index(&self, value: &Value) -> Option<i64> {
        let by_index = parse::int(Some(value));
        self.options
            .iter()
            .find(|(index, id, _)| Some(*index) == by_index || value.as_str() == Some(id))
            .map(|(index, _, _)| *index)
    }
}

struct Parsed {
    clickup_id: String,
    parent_clickup_id: Option<String>,
    name: String,
    date: Option<String>,
    amount: i64,
    category: String,
    status: &'static str,
    kind: &'static str,
    hours: Option<f64>,
    repeat_hint: bool,
}

/// Month `index` (0 = January) of `year` as the first-of-month date.
pub fn first_of_month(year: i64, month_index: i64) -> String {
    format!("{year:04}-{:02}-01", month_index + 1)
}

/// Whole currency units as written in ClickUp to integer cents.
pub fn cents(amount: f64) -> i64 {
    (amount * 100.0).round() as i64
}

pub async fn import(pool: &SqlitePool, now_ms: i64) -> anyhow::Result<Summary> {
    let lists: Vec<String> = sqlx::query_scalar(
        "SELECT c.id FROM containers c WHERE c.source_kind = 'list' AND c.deleted_at IS NULL \
         AND (SELECT COUNT(DISTINCT d.name) FROM field_locations l JOIN field_defs d \
              ON d.id = l.field_def_id WHERE l.container_id = c.id AND l.deleted_at IS NULL \
              AND d.deleted_at IS NULL AND d.name IN (?, ?)) = 2",
    )
    .bind(REQUIRED[0])
    .bind(REQUIRED[1])
    .fetch_all(pool)
    .await?;
    let mut seen = HashSet::new();
    let mut skipped = 0;
    for list in &lists {
        skipped += import_list(pool, list, now_ms, &mut seen).await?;
    }
    // Rows whose ClickUp item vanished or lost its amount stop counting; user rows are untouched.
    let live: Vec<String> = sqlx::query_scalar(
        "SELECT clickup_id FROM expenses WHERE clickup_id IS NOT NULL AND deleted_at IS NULL",
    )
    .fetch_all(pool)
    .await?;
    for clickup_id in live.iter().filter(|id| !seen.contains(*id)) {
        sqlx::query("UPDATE expenses SET deleted_at = ?1, updated_at = ?1 WHERE clickup_id = ?2")
            .bind(now_ms)
            .bind(clickup_id)
            .execute(pool)
            .await?;
    }
    let mut counts = BTreeMap::new();
    for (key, sql) in [
        (
            "expenses",
            "SELECT COUNT(*) FROM expenses WHERE deleted_at IS NULL",
        ),
        (
            "labour_recorded",
            "SELECT COUNT(*) FROM expenses WHERE deleted_at IS NULL AND kind = 'labour_recorded'",
        ),
    ] {
        counts.insert(
            key.to_string(),
            sqlx::query_scalar(sql).fetch_one(pool).await?,
        );
    }
    counts.insert("skipped".to_string(), skipped);
    Ok(Summary { counts })
}

async fn import_list(
    pool: &SqlitePool,
    list: &str,
    now_ms: i64,
    seen: &mut HashSet<String>,
) -> anyhow::Result<i64> {
    let defs = sqlx::query_as::<_, (String, String, String)>(
        "SELECT d.name, d.id, d.config FROM field_locations l JOIN field_defs d \
         ON d.id = l.field_def_id WHERE l.container_id = ? AND l.deleted_at IS NULL \
         AND d.deleted_at IS NULL",
    )
    .bind(list)
    .fetch_all(pool)
    .await?;
    let defs: HashMap<String, Def> = defs
        .into_iter()
        .map(|(name, id, config)| (name, Def::new(id, &config)))
        .collect();
    let items = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
        ),
    >(
        "SELECT i.id, i.clickup_id, i.name, i.status, i.source_status, p.clickup_id \
         FROM items i LEFT JOIN items p ON p.id = i.parent_item_id \
         WHERE i.container_id = ? AND i.deleted_at IS NULL AND i.clickup_id IS NOT NULL \
         ORDER BY i.position, i.clickup_id",
    )
    .bind(list)
    .fetch_all(pool)
    .await?;
    let mut parsed = Vec::new();
    for (id, clickup_id, name, status, source, parent) in items {
        let values: HashMap<String, Value> = sqlx::query_as::<_, (String, String)>(
            "SELECT field_def_id, value FROM field_values WHERE item_id = ? AND deleted_at IS NULL",
        )
        .bind(&id)
        .fetch_all(pool)
        .await?
        .into_iter()
        .filter_map(|(def, text)| Some((def, serde_json::from_str(&text).ok()?)))
        .collect();
        let get = |field: &str| {
            defs.get(field)
                .and_then(|d| values.get(&d.id).map(|v| (d, v)))
        };
        let category = get("Expense Type")
            .and_then(|(d, v)| d.choice(v))
            .map(str::to_string);
        let year = get("Year")
            .and_then(|(d, v)| d.choice(v))
            .and_then(|name| name.trim().parse::<i64>().ok());
        let month = get("Month").and_then(|(d, v)| d.index(v));
        let cost = get("Cost").and_then(|(_, v)| parse::float(Some(v)));
        let hours = get("Hours").and_then(|(_, v)| parse::float(Some(v)));
        let category = category.unwrap_or_else(|| "Other".to_string());
        let labour = category == "Labour";
        let paid = source
            .as_deref()
            .is_some_and(|s| s.eq_ignore_ascii_case("paid"))
            || status == "complete";
        // Labour without a Cost is a month to compute, not a recorded amount.
        if labour && cost.is_none() {
            continue;
        }
        parsed.push(Parsed {
            clickup_id,
            parent_clickup_id: parent,
            name,
            date: year.zip(month).map(|(y, m)| first_of_month(y, m)),
            amount: cents(cost.unwrap_or(0.0)),
            category,
            status: if paid { "paid" } else { "planned" },
            kind: if labour { "labour_recorded" } else { "expense" },
            hours: if labour { hours } else { None },
            repeat_hint: false,
        });
    }
    // A software item that comes back under the same name in other years is a subscription.
    let mut years: HashMap<(String, String), HashSet<&str>> = HashMap::new();
    for p in &parsed {
        if let Some(date) = p.date.as_deref() {
            years
                .entry((p.category.clone(), p.name.to_lowercase()))
                .or_default()
                .insert(&date[..4]);
        }
    }
    let hints: Vec<bool> = parsed
        .iter()
        .map(|p| {
            p.category == "Software"
                && years
                    .get(&(p.category.clone(), p.name.to_lowercase()))
                    .is_some_and(|y| y.len() > 1)
        })
        .collect();
    for (p, hint) in parsed.iter_mut().zip(hints) {
        p.repeat_hint = hint;
    }
    // A subtask without a date of its own takes its parent's.
    let dates: HashMap<String, String> = parsed
        .iter()
        .filter_map(|p| Some((p.clickup_id.clone(), p.date.clone()?)))
        .collect();
    let mut skipped = 0;
    let mut ids: HashMap<String, String> = HashMap::new();
    // Parents first so children can point at their Block ids.
    parsed.sort_by_key(|p| p.parent_clickup_id.is_some());
    for p in &parsed {
        let date = p
            .date
            .clone()
            .or_else(|| dates.get(p.parent_clickup_id.as_deref()?).cloned());
        let Some(date) = date else {
            tracing::warn!(
                clickup_id = p.clickup_id,
                "budget item without year and month"
            );
            skipped += 1;
            continue;
        };
        let parent = p
            .parent_clickup_id
            .as_ref()
            .and_then(|c| ids.get(c))
            .cloned();
        let id = upsert(pool, p, &date, parent.as_deref(), now_ms).await?;
        ids.insert(p.clickup_id.clone(), id);
        seen.insert(p.clickup_id.clone());
    }
    Ok(skipped)
}

async fn upsert(
    pool: &SqlitePool,
    p: &Parsed,
    date: &str,
    parent: Option<&str>,
    now_ms: i64,
) -> anyhow::Result<String> {
    sqlx::query(
        "INSERT INTO expenses \
         (id, clickup_id, date, amount, currency, category, name, status, parent_id, repeat, \
          kind, hours, created_at, updated_at) \
         VALUES (?, ?, ?, ?, 'EUR', ?, ?, ?, ?, ?, ?, ?, ?, ?) \
         ON CONFLICT (clickup_id) DO UPDATE SET \
         date = excluded.date, amount = excluded.amount, category = excluded.category, \
         name = excluded.name, status = excluded.status, parent_id = excluded.parent_id, \
         kind = excluded.kind, hours = excluded.hours, updated_at = excluded.updated_at, \
         deleted_at = NULL \
         WHERE date IS NOT excluded.date OR amount IS NOT excluded.amount \
         OR category IS NOT excluded.category OR name IS NOT excluded.name \
         OR status IS NOT excluded.status OR parent_id IS NOT excluded.parent_id \
         OR kind IS NOT excluded.kind OR hours IS NOT excluded.hours \
         OR deleted_at IS NOT NULL",
    )
    .bind(new_id())
    .bind(&p.clickup_id)
    .bind(date)
    .bind(p.amount)
    .bind(&p.category)
    .bind(&p.name)
    .bind(p.status)
    .bind(parent)
    .bind(if p.repeat_hint { "yearly" } else { "none" })
    .bind(p.kind)
    .bind(p.hours)
    .bind(now_ms)
    .bind(now_ms)
    .execute(pool)
    .await?;
    sqlx::query_scalar("SELECT id FROM expenses WHERE clickup_id = ?")
        .bind(&p.clickup_id)
        .fetch_one(pool)
        .await
        .context("expense row")
}
