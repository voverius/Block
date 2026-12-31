//! The library of books, movies and shows: what the agent's daily run writes and reads.
//!
//! A run sends its whole file and only the rows that differ are written, so the devices sync just
//! those. The owner's marks and settings are never written here, except by the one-time import.

pub mod api;
pub mod files;

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value, json};
use sqlx::SqlitePool;
use time::Date;
use time::format_description::well_known::Iso8601;

use crate::sync::{self, SyncError};
use files::{Books, Film};

type Row = Map<String, Value>;

/// Facts a run's file usually lacks: once known, a file without them does not clear them.
const LASTING: [&str; 4] = ["about", "year", "pages", "hours"];
/// What a file never holds and must not lose: when and how the owner read a book, and
/// its price.
const READING: [&str; 3] = ["started_on", "read_as", "price"];
/// A file with fewer titles than this share of the stored ones is refused as incomplete.
const MIN_SHARE: f64 = 0.9;
const STAMPS: [&str; 4] = ["created_at", "updated_at", "deleted_at", "rev"];

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(default)]
pub struct Options {
    /// Reports what would change and writes nothing.
    pub dry_run: bool,
    /// Accepts a file that is much smaller than what is stored.
    pub allow_shrink: bool,
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Report {
    pub received: usize,
    pub added: usize,
    pub changed: usize,
    pub removed: usize,
    pub unchanged: usize,
    pub dry_run: bool,
}

/// What the agent knows of its own runs, kept in `library_state` under `run`.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(default)]
pub struct Run {
    pub books_at: Option<i64>,
    pub films_at: Option<i64>,
    pub discovered_at: Option<i64>,
    /// What went wrong in the last run, or null.
    pub alert: Option<String>,
}

fn bad<T>(message: impl Into<String>) -> Result<T, SyncError> {
    Err(SyncError::BadRequest(message.into()))
}

/// The live and deleted rows of one person in a synced table.
async fn rows(pool: &SqlitePool, person: &str, table: &str) -> Result<Vec<Row>, SyncError> {
    let rows = sync::table_rows(pool, person, table).await?;
    let object = |row| match row {
        Value::Object(map) => Some(map),
        _ => None,
    };
    Ok(rows.into_iter().filter_map(object).collect())
}

fn is_live(row: &Row) -> bool {
    row.get("deleted_at").is_none_or(Value::is_null)
}

fn text<'a>(row: &'a Row, key: &str) -> &'a str {
    row.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn is_known(value: Option<&Value>) -> bool {
    value.is_some_and(|v| !v.is_null())
}

/// Pages, hours and how it was read live in `facts`, the other lasting facts are columns.
fn holder<'a>(row: &'a mut Row, key: &str) -> &'a mut Row {
    if !["pages", "hours"].contains(&key) && !READING.contains(&key) {
        return row;
    }
    let facts = row.entry("facts").or_insert_with(|| json!({}));
    if !facts.is_object() {
        *facts = json!({});
    }
    facts.as_object_mut().expect("just made an object")
}

fn same(old: &Row, new: &Row) -> bool {
    new.iter()
        .filter(|(key, _)| !STAMPS.contains(&key.as_str()))
        .all(|(key, value)| old.get(key).unwrap_or(&Value::Null) == value)
}

fn stamp(row: &mut Row, old: Option<&Row>, now: i64) {
    let created = old.and_then(|old| old.get("created_at")).cloned();
    row.insert("created_at".into(), created.unwrap_or(json!(now)));
    row.insert("updated_at".into(), json!(now));
    row.entry("deleted_at").or_insert(Value::Null);
}

/// Writes rows of one table as this person's own push.
async fn write(pool: &SqlitePool, person: &str, table: &str, rows: Value) -> Result<(), SyncError> {
    let changes = BTreeMap::from([(table.to_string(), rows)]);
    sync::push(pool, person, None, changes).await?;
    Ok(())
}

/// Makes the stored titles of these kinds equal to `titles`.
async fn replace(
    pool: &SqlitePool,
    person: &str,
    kinds: &[&str],
    titles: Vec<Value>,
    options: Options,
    now: i64,
) -> Result<Report, SyncError> {
    let stored = rows(pool, person, "titles").await?;
    let old: HashMap<&str, &Row> = stored.iter().map(|row| (text(row, "id"), row)).collect();
    let ours = |row: &&Row| is_live(row) && kinds.contains(&text(row, "kind"));
    let live = stored.iter().filter(ours).count();
    if !options.allow_shrink && (titles.len() as f64) < live as f64 * MIN_SHARE {
        return bad(format!(
            "the file holds {} titles and Block has {live}: it looks incomplete, so nothing was \
             written. Add ?allow_shrink=true if this is right",
            titles.len()
        ));
    }
    let mut report = Report {
        received: titles.len(),
        dry_run: options.dry_run,
        ..Report::default()
    };
    let mut seen = HashSet::new();
    let mut writes = Vec::new();
    for title in titles {
        let Value::Object(mut row) = title else {
            return bad("a title must be an object");
        };
        let id = text(&row, "id").to_string();
        if id.is_empty() || !seen.insert(id.clone()) {
            return bad(format!("title id {id:?} is empty or listed twice"));
        }
        let before = old.get(id.as_str()).copied();
        if let Some(before) = before {
            let mut before = before.clone();
            for key in LASTING.into_iter().chain(READING) {
                let known = holder(&mut before, key).get(key).cloned();
                let into = holder(&mut row, key);
                if !is_known(into.get(key)) && is_known(known.as_ref()) {
                    into.insert(key.into(), known.unwrap_or_default());
                }
            }
        }
        match before {
            Some(before) if is_live(before) && same(before, &row) => {
                report.unchanged += 1;
                continue;
            }
            Some(before) if is_live(before) => report.changed += 1,
            _ => report.added += 1,
        }
        stamp(&mut row, before, now);
        writes.push(Value::Object(row));
    }
    for row in stored.iter().filter(ours) {
        if !seen.contains(text(row, "id")) {
            report.removed += 1;
            let mut row = row.clone();
            row.insert("deleted_at".into(), json!(now));
            row.insert("updated_at".into(), json!(now));
            writes.push(Value::Object(row));
        }
    }
    if !options.dry_run && !writes.is_empty() {
        write(pool, person, "titles", json!(writes)).await?;
    }
    Ok(report)
}

/// Takes in `books.json` of a daily run.
pub async fn put_books(
    pool: &SqlitePool,
    person: &str,
    file: Books,
    options: Options,
    now: i64,
) -> Result<Report, SyncError> {
    let alert = file.alert().map(str::to_string);
    let discovered = file.discovered_at();
    let titles = file.titles().or_else(bad)?;
    let report = replace(pool, person, &["book"], titles, options, now).await?;
    if !options.dry_run {
        let mut run = run(pool, person).await?;
        run.books_at = Some(now);
        run.discovered_at = discovered.max(run.discovered_at);
        run.alert = alert;
        put_state(pool, person, "run", json!(run), now).await?;
    }
    Ok(report)
}

/// Takes in `films.json`: movies and shows.
pub async fn put_films(
    pool: &SqlitePool,
    person: &str,
    file: Vec<Film>,
    options: Options,
    now: i64,
) -> Result<Report, SyncError> {
    let titles = file.into_iter().map(Film::title).collect::<Result<_, _>>();
    let titles = titles.or_else(bad)?;
    let report = replace(pool, person, &["movie", "show"], titles, options, now).await?;
    if !options.dry_run {
        let mut run = run(pool, person).await?;
        run.films_at = Some(now);
        put_state(pool, person, "run", json!(run), now).await?;
    }
    Ok(report)
}

/// Facts found for one title. What is left out stays as it was.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Facts {
    #[serde(default)]
    id: String,
    about: Option<String>,
    year: Option<i64>,
    pages: Option<i64>,
    hours: Option<f64>,
    /// The day the owner started the book.
    #[serde(default, deserialize_with = "date")]
    started_on: Option<String>,
    read_as: Option<ReadAs>,
    /// In euros, as the owner noted it.
    #[serde(default, deserialize_with = "price")]
    price: Option<f64>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum ReadAs {
    Audio,
    Book,
}

fn price<'de, D: Deserializer<'de>>(from: D) -> Result<Option<f64>, D::Error> {
    match Option::<f64>::deserialize(from)? {
        Some(euros) if euros < 0.0 => Err(D::Error::custom("a price cannot be negative")),
        other => Ok(other),
    }
}

/// `YYYY-MM-DD` of a day that exists.
fn date<'de, D: Deserializer<'de>>(from: D) -> Result<Option<String>, D::Error> {
    let text = Option::<String>::deserialize(from)?;
    match text {
        Some(day) if Date::parse(&day, &Iso8601::DATE).is_err() || day.len() != 10 => {
            Err(D::Error::custom(format!("not a date: {day}")))
        }
        other => Ok(other),
    }
}

#[derive(Debug, PartialEq, Serialize)]
pub struct FactsReport {
    pub changed: usize,
    pub unchanged: usize,
    /// Ids that Block does not have; the rest was still written.
    pub unknown: Vec<String>,
}

pub async fn put_facts(
    pool: &SqlitePool,
    person: &str,
    list: Vec<Facts>,
    now: i64,
) -> Result<FactsReport, SyncError> {
    let stored = rows(pool, person, "titles").await?;
    let mut live: HashMap<String, Row> = stored
        .into_iter()
        .filter(is_live)
        .map(|row| (text(&row, "id").to_string(), row))
        .collect();
    let mut report = FactsReport {
        changed: 0,
        unchanged: 0,
        unknown: Vec::new(),
    };
    let mut writes = BTreeMap::new();
    for facts in list {
        let Some(row) = live.get_mut(&facts.id) else {
            report.unknown.push(facts.id);
            continue;
        };
        let before = row.clone();
        let values = [
            ("about", json!(facts.about)),
            ("year", json!(facts.year)),
            ("pages", json!(facts.pages)),
            ("hours", json!(facts.hours)),
            ("started_on", json!(facts.started_on)),
            ("read_as", json!(facts.read_as)),
            ("price", json!(facts.price)),
        ];
        for (key, value) in values {
            if !value.is_null() {
                holder(row, key).insert(key.into(), value);
            }
        }
        if same(&before, row) {
            report.unchanged += 1;
            continue;
        }
        report.changed += 1;
        stamp(row, Some(&before), now);
        writes.insert(facts.id, Value::Object(row.clone()));
    }
    if !writes.is_empty() {
        let writes: Vec<Value> = writes.into_values().collect();
        write(pool, person, "titles", json!(writes)).await?;
    }
    Ok(report)
}

async fn state(pool: &SqlitePool, person: &str, key: &str) -> Result<Value, SyncError> {
    let rows = rows(pool, person, "library_state").await?;
    let row = rows
        .into_iter()
        .find(|r| is_live(r) && text(r, "id") == key);
    Ok(row
        .and_then(|mut r| r.remove("value"))
        .unwrap_or(Value::Null))
}

async fn put_state(
    pool: &SqlitePool,
    person: &str,
    key: &str,
    value: Value,
    now: i64,
) -> Result<(), SyncError> {
    let row = json!([{"id": key, "value": value, "updated_at": now, "deleted_at": null}]);
    write(pool, person, "library_state", row).await
}

pub async fn run(pool: &SqlitePool, person: &str) -> Result<Run, SyncError> {
    Ok(serde_json::from_value(state(pool, person, "run").await?).unwrap_or_default())
}

/// Records a run that failed before it could send a file; the titles stay as they are.
pub async fn put_alert(
    pool: &SqlitePool,
    person: &str,
    alert: String,
    now: i64,
) -> Result<Run, SyncError> {
    let mut run = run(pool, person).await?;
    run.alert = Some(alert);
    put_state(pool, person, "run", json!(run), now).await?;
    Ok(run)
}

/// The owner's settings that steer a run, with the defaults of the app
/// (`web/src/lib/library/settings.ts`).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    min_rating: f64,
    min_votes: i64,
    find_count: i64,
    discover_requested: Option<i64>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            min_rating: 4.0,
            min_votes: 1000,
            find_count: 20,
            discover_requested: None,
        }
    }
}

/// Everything a run needs to know before it starts, small enough to read at a glance.
pub async fn overview(pool: &SqlitePool, person: &str) -> Result<Value, SyncError> {
    let run = run(pool, person).await?;
    let settings: Settings =
        serde_json::from_value(state(pool, person, "settings").await?).unwrap_or_default();
    let mut counts: BTreeMap<String, BTreeMap<String, usize>> = BTreeMap::new();
    let mut gaps: BTreeMap<&str, usize> = LASTING.iter().map(|key| (*key, 0)).collect();
    let mut names = HashMap::new();
    for mut row in rows(pool, person, "titles")
        .await?
        .into_iter()
        .filter(is_live)
    {
        let kind = counts.entry(text(&row, "kind").into()).or_default();
        *kind.entry(text(&row, "state").into()).or_default() += 1;
        for key in LASTING {
            *gaps.entry(key).or_default() += usize::from(lacks(&mut row, key));
        }
        names.insert(text(&row, "id").to_string(), text(&row, "name").to_string());
    }
    let since = run.books_at.unwrap_or(0);
    let mut decided = Vec::new();
    let mut queue = Vec::new();
    for mark in rows(pool, person, "title_marks")
        .await?
        .into_iter()
        .filter(is_live)
    {
        let id = text(&mark, "title_id");
        let entry = |mark: &str| json!({"id": id, "name": names.get(id), "mark": mark});
        for (key, name) in [("got_at", "got"), ("dismissed_at", "not_for_me")] {
            if mark.get(key).and_then(Value::as_i64) > Some(since) {
                decided.push(entry(name));
            }
        }
        if let Some(pos) = mark.get("queue_pos").and_then(Value::as_f64) {
            queue.push((pos, json!({"id": id, "name": names.get(id)})));
        }
    }
    queue.sort_by(|a, b| a.0.total_cmp(&b.0));
    let wanted = settings.discover_requested;
    Ok(json!({
        "run": run,
        "discovery": {
            "requested": wanted.is_some() && wanted > run.discovered_at,
            "min_rating": settings.min_rating,
            "min_votes": settings.min_votes,
            "count": settings.find_count,
        },
        "titles": counts,
        "missing_facts": gaps,
        "decided_since_last_run": decided,
        "queue": queue.into_iter().map(|(_, title)| title).collect::<Vec<_>>(),
    }))
}

/// Whether a fact is worth finding: pages and hours only for books, hours only for audiobooks, and
/// nothing for titles that are done.
fn lacks(row: &mut Row, key: &str) -> bool {
    let book = text(row, "kind") == "book";
    let done = ["finished", "dropped"].contains(&text(row, "state"));
    let audio = row["facts"]["audio"] == true;
    let applies = match key {
        "pages" => book,
        "hours" => audio,
        _ => true,
    };
    applies && !done && !is_known(holder(row, key).get(key))
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Search {
    kind: Option<String>,
    state: Option<String>,
    /// Only titles that lack this fact.
    missing: Option<String>,
    /// Words that must all be in the name or creators.
    q: Option<String>,
    /// Comma separated; everything when left out.
    fields: Option<String>,
    limit: Option<usize>,
    offset: usize,
}

/// Titles as flat objects: columns, facts and the owner's marks side by side, without unknown ones.
pub async fn search(pool: &SqlitePool, person: &str, search: Search) -> Result<Value, SyncError> {
    if let Some(key) = search.missing.as_deref()
        && !LASTING.contains(&key)
    {
        return bad(format!("missing must be one of {}", LASTING.join(", ")));
    }
    let mut marks: HashMap<String, Row> = rows(pool, person, "title_marks")
        .await?
        .into_iter()
        .filter(is_live)
        .map(|row| (text(&row, "title_id").to_string(), row))
        .collect();
    let words = search.q.unwrap_or_default().to_lowercase();
    let words: Vec<&str> = words.split_whitespace().collect();
    let is = |want: &Option<String>, have: &str| want.as_deref().is_none_or(|w| w == have);
    let mut found = Vec::new();
    for mut row in rows(pool, person, "titles")
        .await?
        .into_iter()
        .filter(is_live)
    {
        let hay = format!("{} {}", text(&row, "name"), row["creators"]).to_lowercase();
        let fits = is(&search.kind, text(&row, "kind"))
            && is(&search.state, text(&row, "state"))
            && words.iter().all(|word| hay.contains(word));
        if fits && search.missing.as_deref().is_none_or(|k| lacks(&mut row, k)) {
            found.push(row);
        }
    }
    found.sort_by(|a, b| (text(a, "name"), text(a, "id")).cmp(&(text(b, "name"), text(b, "id"))));
    let fields: Option<Vec<String>> = search
        .fields
        .map(|list| list.split(',').map(|f| f.trim().to_string()).collect());
    let total = found.len();
    let page = found
        .into_iter()
        .skip(search.offset)
        .take(search.limit.unwrap_or(50).min(500));
    let titles: Vec<Row> = page
        .map(|mut row| {
            let id = text(&row, "id").to_string();
            if let Some(Value::Object(facts)) = row.remove("facts") {
                row.extend(facts);
            }
            if let Some(mut mark) = marks.remove(&id) {
                // A half star the owner set refines the whole one from Goodreads.
                if !is_known(mark.get("my_rating")) {
                    mark.remove("my_rating");
                }
                mark.remove("title_id");
                row.extend(mark);
            }
            let wanted =
                |key: &String| key == "id" || fields.as_ref().is_none_or(|list| list.contains(key));
            row.into_iter()
                .filter(|(key, value)| {
                    wanted(key) && !value.is_null() && !STAMPS.contains(&key.as_str())
                })
                .collect()
        })
        .collect();
    Ok(json!({"total": total, "titles": titles}))
}

/// The one file that moves the old Recommendations page into Block.
#[derive(Deserialize)]
pub struct Bundle {
    books: Books,
    films: Vec<Film>,
    #[serde(default)]
    facts: HashMap<String, Facts>,
    /// Half star ratings by title id.
    #[serde(default)]
    halves: HashMap<String, f64>,
    /// What the owner marked on the page, by title id.
    #[serde(default)]
    overrides: HashMap<String, Override>,
    #[serde(default)]
    config: Map<String, Value>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Override {
    uq: Option<f64>,
    dismiss: Option<i64>,
    got: Option<i64>,
}

impl Override {
    fn says_something(&self) -> bool {
        self.uq.is_some() || self.dismiss.is_some() || self.got.is_some()
    }
}

#[derive(Debug, Serialize)]
pub struct Imported {
    pub books: Report,
    pub films: Report,
    pub facts: FactsReport,
    pub marks: usize,
    pub settings: bool,
}

/// Imports the old page. Marks and settings that already exist in Block win, so running it again
/// never undoes a choice made there.
pub async fn import(
    pool: &SqlitePool,
    person: &str,
    bundle: Bundle,
    now: i64,
) -> Result<Imported, SyncError> {
    let books = put_books(pool, person, bundle.books, Options::default(), now).await?;
    let films = put_films(pool, person, bundle.films, Options::default(), now).await?;
    let facts = bundle.facts.into_iter();
    let facts = facts.map(|(id, facts)| Facts { id, ..facts }).collect();
    let facts = put_facts(pool, person, facts, now).await?;

    let known: HashSet<String> = rows(pool, person, "title_marks")
        .await?
        .iter()
        .map(|row| text(row, "title_id").to_string())
        .collect();
    let mut overrides = bundle.overrides;
    for id in bundle.halves.keys() {
        overrides.entry(id.clone()).or_default();
    }
    let marks: Vec<Value> = overrides
        .iter()
        .filter(|(id, _)| !known.contains(*id))
        .filter(|(id, mark)| mark.says_something() || bundle.halves.contains_key(*id))
        .map(|(id, mark)| {
            json!({
                "title_id": id,
                "queue_pos": mark.uq,
                "dismissed_at": mark.dismiss,
                "got_at": mark.got,
                "my_rating": bundle.halves.get(id),
                "updated_at": now,
            })
        })
        .collect();
    let count = marks.len();
    if count > 0 {
        write(pool, person, "title_marks", json!(marks)).await?;
    }

    let mut config = bundle.config;
    if let Some(at) = config.get("discoverRequested").and_then(Value::as_str) {
        let at = files::instant_ms(at);
        config.insert("discoverRequested".into(), json!(at));
    }
    let settings = !config.is_empty() && state(pool, person, "settings").await?.is_null();
    if settings {
        put_state(pool, person, "settings", Value::Object(config), now).await?;
    }
    Ok(Imported {
        books,
        films,
        facts,
        marks: count,
        settings,
    })
}
