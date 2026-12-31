//! Budget import: maps the items of a ClickUp budget list (custom fields Cost, Expense Type, Year,
//! Month, Hours) into `expenses`. An item with budget subtasks is a build (`builds`, no amount
//! of its own) and its subtasks are its parts. It reads only what an earlier import stored, so it
//! needs no token and no API call, and it is idempotent on `clickup_id`.

use std::collections::{BTreeMap, HashMap, HashSet};

use anyhow::Context;
use serde_json::Value;
use sqlx::SqlitePool;

use crate::people;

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
    run(pool, now_ms, None).await
}

/// Incremental sync: inserts the expenses and builds of the tasks in `new` (ClickUp ids) and
/// nothing else. A row Block already has is never changed or revived, and no row is removed,
/// so Block edits of amounts, dates, categories and deletions all stay.
pub async fn import_new(
    pool: &SqlitePool,
    now_ms: i64,
    new: &HashSet<String>,
) -> anyhow::Result<Summary> {
    run(pool, now_ms, Some(new)).await
}

async fn run(
    pool: &SqlitePool,
    now_ms: i64,
    only: Option<&HashSet<String>>,
) -> anyhow::Result<Summary> {
    let person = &people::owner_id(pool).await?;
    let lists: Vec<String> = sqlx::query_scalar(
        "SELECT c.id FROM containers c \
         WHERE c.person_id = ? AND c.source_kind = 'list' AND c.deleted_at IS NULL \
         AND (SELECT COUNT(DISTINCT d.name) FROM field_locations l JOIN field_defs d \
              ON d.person_id = l.person_id AND d.id = l.field_def_id \
              WHERE l.person_id = c.person_id AND l.container_id = c.id \
              AND l.deleted_at IS NULL AND d.deleted_at IS NULL AND d.name IN (?, ?)) = 2",
    )
    .bind(person)
    .bind(REQUIRED[0])
    .bind(REQUIRED[1])
    .fetch_all(pool)
    .await?;
    let mut seen = Seen::default();
    let mut skipped = 0;
    for list in &lists {
        skipped += import_list(pool, person, list, now_ms, &mut seen, only).await?;
    }
    if only.is_some() {
        return Ok(Summary {
            counts: BTreeMap::from([("skipped".to_string(), skipped)]),
        });
    }
    // Rows whose ClickUp item vanished or lost its amount stop counting; user rows are untouched.
    let live: Vec<String> = sqlx::query_scalar(
        "SELECT clickup_id FROM expenses \
         WHERE person_id = ? AND clickup_id IS NOT NULL AND deleted_at IS NULL",
    )
    .bind(person)
    .fetch_all(pool)
    .await?;
    for clickup_id in live.iter().filter(|id| !seen.expenses.contains(*id)) {
        sqlx::query(
            "UPDATE expenses SET deleted_at = ?1, updated_at = ?1 \
             WHERE person_id = ?3 AND clickup_id = ?2",
        )
        .bind(now_ms)
        .bind(clickup_id)
        .bind(person)
        .execute(pool)
        .await?;
    }
    let builds: Vec<String> = sqlx::query_scalar(
        "SELECT clickup_id FROM builds \
         WHERE person_id = ? AND clickup_id IS NOT NULL AND deleted_at IS NULL",
    )
    .bind(person)
    .fetch_all(pool)
    .await?;
    for clickup_id in builds.iter().filter(|id| !seen.builds.contains(*id)) {
        sqlx::query(
            "UPDATE builds SET deleted_at = ?1, updated_at = ?1 \
             WHERE person_id = ?3 AND clickup_id = ?2",
        )
        .bind(now_ms)
        .bind(clickup_id)
        .bind(person)
        .execute(pool)
        .await?;
    }
    let mut counts = BTreeMap::new();
    for (key, sql) in [
        (
            "expenses",
            "SELECT COUNT(*) FROM expenses WHERE person_id = ? AND deleted_at IS NULL",
        ),
        (
            "labour_recorded",
            "SELECT COUNT(*) FROM expenses \
             WHERE person_id = ? AND deleted_at IS NULL AND kind = 'labour_recorded'",
        ),
        (
            "builds",
            "SELECT COUNT(*) FROM builds WHERE person_id = ? AND deleted_at IS NULL",
        ),
    ] {
        counts.insert(
            key.to_string(),
            sqlx::query_scalar(sql).bind(person).fetch_one(pool).await?,
        );
    }
    counts.insert("skipped".to_string(), skipped);
    Ok(Summary { counts })
}

/// ClickUp ids written by this run, per table; the rest stop counting.
#[derive(Default)]
struct Seen {
    expenses: HashSet<String>,
    builds: HashSet<String>,
}

async fn import_list(
    pool: &SqlitePool,
    person: &str,
    list: &str,
    now_ms: i64,
    seen: &mut Seen,
    only: Option<&HashSet<String>>,
) -> anyhow::Result<i64> {
    let insert_only = only.is_some();
    let defs = sqlx::query_as::<_, (String, String, String)>(
        "SELECT d.name, d.id, d.config FROM field_locations l JOIN field_defs d \
         ON d.person_id = l.person_id AND d.id = l.field_def_id \
         WHERE l.person_id = ? AND l.container_id = ? AND l.deleted_at IS NULL \
         AND d.deleted_at IS NULL",
    )
    .bind(person)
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
         FROM items i LEFT JOIN items p \
         ON p.person_id = i.person_id AND p.id = i.parent_item_id \
         WHERE i.person_id = ? AND i.container_id = ? AND i.deleted_at IS NULL \
         AND i.clickup_id IS NOT NULL ORDER BY i.position, i.clickup_id",
    )
    .bind(person)
    .bind(list)
    .fetch_all(pool)
    .await?;
    let mut parsed = Vec::new();
    for (id, clickup_id, name, status, source, parent) in items {
        let values: HashMap<String, Value> = sqlx::query_as::<_, (String, String)>(
            "SELECT field_def_id, value FROM field_values \
             WHERE person_id = ? AND item_id = ? AND deleted_at IS NULL",
        )
        .bind(person)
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
    // An item with budget subtasks is a build; a build without a date takes its first part's.
    let known: HashSet<&str> = parsed.iter().map(|p| p.clickup_id.as_str()).collect();
    let parents: HashSet<String> = parsed
        .iter()
        .filter_map(|p| p.parent_clickup_id.clone())
        .filter(|c| known.contains(c.as_str()))
        .collect();
    let mut first_part: HashMap<String, String> = HashMap::new();
    for p in &parsed {
        if let (Some(parent), Some(date)) = (&p.parent_clickup_id, &p.date) {
            let cur = first_part
                .entry(parent.clone())
                .or_insert_with(|| date.clone());
            if date < cur {
                *cur = date.clone();
            }
        }
    }
    let mut skipped = 0;
    let mut builds: HashMap<String, String> = HashMap::new();
    // Builds first so their parts can point at their Block ids.
    parsed.sort_by_key(|p| !parents.contains(&p.clickup_id));
    for p in &parsed {
        let is_build = parents.contains(&p.clickup_id);
        let date = p
            .date
            .clone()
            .or_else(|| dates.get(p.parent_clickup_id.as_deref()?).cloned())
            .or_else(|| first_part.get(&p.clickup_id).cloned().filter(|_| is_build));
        let Some(date) = date else {
            tracing::warn!(
                clickup_id = p.clickup_id,
                "budget item without year and month"
            );
            skipped += 1;
            continue;
        };
        if only.is_some_and(|new| !new.contains(&p.clickup_id)) {
            // Not new: its row stays as Block has it; parts of a build still need its id.
            if is_build && let Some(id) = build_id(pool, person, &p.clickup_id).await? {
                builds.insert(p.clickup_id.clone(), id);
            }
            continue;
        }
        let build = if is_build {
            let id = upsert_build(pool, person, p, &date, now_ms, insert_only).await?;
            builds.insert(p.clickup_id.clone(), id.clone());
            seen.builds.insert(p.clickup_id.clone());
            // A build has no amount; a cost on the ClickUp parent is kept as a part of it.
            if p.amount == 0 {
                continue;
            }
            Some(id)
        } else {
            p.parent_clickup_id
                .as_ref()
                .and_then(|c| builds.get(c))
                .cloned()
        };
        upsert(
            pool,
            person,
            p,
            &date,
            build.as_deref(),
            now_ms,
            insert_only,
        )
        .await?;
        seen.expenses.insert(p.clickup_id.clone());
    }
    Ok(skipped)
}

async fn build_id(
    pool: &SqlitePool,
    person: &str,
    clickup_id: &str,
) -> sqlx::Result<Option<String>> {
    sqlx::query_scalar("SELECT id FROM builds WHERE person_id = ? AND clickup_id = ?")
        .bind(person)
        .bind(clickup_id)
        .fetch_optional(pool)
        .await
}

async fn upsert_build(
    pool: &SqlitePool,
    person: &str,
    p: &Parsed,
    date: &str,
    now_ms: i64,
    insert_only: bool,
) -> anyhow::Result<String> {
    let conflict = if insert_only {
        "DO NOTHING"
    } else {
        "DO UPDATE SET \
         name = excluded.name, date = excluded.date, updated_at = excluded.updated_at, \
         deleted_at = NULL \
         WHERE name IS NOT excluded.name OR date IS NOT excluded.date OR deleted_at IS NOT NULL"
    };
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "INSERT INTO builds (person_id, id, clickup_id, name, date, created_at, updated_at) \
         VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (clickup_id) {conflict}"
    )))
    .bind(person)
    .bind(new_id())
    .bind(&p.clickup_id)
    .bind(&p.name)
    .bind(date)
    .bind(now_ms)
    .bind(now_ms)
    .execute(pool)
    .await?;
    build_id(pool, person, &p.clickup_id)
        .await?
        .context("build row")
}

async fn upsert(
    pool: &SqlitePool,
    person: &str,
    p: &Parsed,
    date: &str,
    build: Option<&str>,
    now_ms: i64,
    insert_only: bool,
) -> anyhow::Result<()> {
    let conflict = if insert_only {
        "DO NOTHING"
    } else {
        "DO UPDATE SET \
         date = excluded.date, amount = excluded.amount, category = excluded.category, \
         name = excluded.name, status = excluded.status, build_id = excluded.build_id, \
         parent_id = NULL, kind = excluded.kind, hours = excluded.hours, \
         updated_at = excluded.updated_at, deleted_at = NULL \
         WHERE date IS NOT excluded.date OR amount IS NOT excluded.amount \
         OR category IS NOT excluded.category OR name IS NOT excluded.name \
         OR status IS NOT excluded.status OR build_id IS NOT excluded.build_id \
         OR parent_id IS NOT NULL OR kind IS NOT excluded.kind OR hours IS NOT excluded.hours \
         OR deleted_at IS NOT NULL"
    };
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "INSERT INTO expenses \
         (person_id, id, clickup_id, date, amount, currency, category, name, status, build_id, \
          repeat, kind, hours, created_at, updated_at) \
         VALUES (?, ?, ?, ?, ?, 'EUR', ?, ?, ?, ?, ?, ?, ?, ?, ?) \
         ON CONFLICT (clickup_id) {conflict}"
    )))
    .bind(person)
    .bind(new_id())
    .bind(&p.clickup_id)
    .bind(date)
    .bind(p.amount)
    .bind(&p.category)
    .bind(&p.name)
    .bind(p.status)
    .bind(build)
    .bind(if p.repeat_hint { "yearly" } else { "none" })
    .bind(p.kind)
    .bind(p.hours)
    .bind(now_ms)
    .bind(now_ms)
    .execute(pool)
    .await?;
    Ok(())
}
