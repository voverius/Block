//! Food on the server: the agent's way to log a meal and the import of foods and recipes.
//! Everything written here goes through `sync::push`, so it reaches devices like any change.
//! The agent's routes are the owner's. Foods and recipes are everyone's, added by the owner here.
//! The rules match web/src/lib/food.ts.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::Context;
use axum::extract::rejection::JsonRejection;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha1::{Digest, Sha1};
use sqlx::SqlitePool;
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::diet;
use crate::people;
use crate::server::ApiError;
use crate::sync;

/// The web derives the same ids from the same namespace (web/src/lib/food.ts).
const NAMESPACE: &str = "b10c4e00-5b0e-5000-8000-0000000000f0";
const SLOTS: [&str; 3] = ["breakfast", "lunch", "dinner"];

/// One agent request at a time, so two retries cannot both find nothing logged yet.
static LOGGING: Mutex<()> = Mutex::const_new(());

fn uuid5(name: &str) -> String {
    let namespace = Uuid::parse_str(NAMESPACE).expect("a fixed, valid uuid");
    let hash = Sha1::new()
        .chain_update(namespace.as_bytes())
        .chain_update(name.as_bytes())
        .finalize();
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&hash[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes).to_string()
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as i64)
}

/// Days since 1970 of a real calendar date written YYYY-MM-DD.
pub(crate) fn day_number(text: &str) -> Option<i64> {
    let bytes = text.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let month = time::Month::try_from(text.get(5..7)?.parse::<u8>().ok()?).ok()?;
    let date = time::Date::from_calendar_date(
        text.get(0..4)?.parse().ok()?,
        month,
        text.get(8..10)?.parse().ok()?,
    )
    .ok()?;
    Some(i64::from(date.to_julian_day()) - 2_440_588)
}

pub(crate) fn text<'a>(row: &'a Value, key: &str) -> &'a str {
    row[key].as_str().unwrap_or_default()
}

pub(crate) fn live(row: &Value) -> bool {
    row["deleted_at"].is_null()
}

fn normal(name: &str) -> String {
    name.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

async fn all(pool: &SqlitePool, person: &str, table: &str) -> Result<Vec<Value>, ApiError> {
    Ok(sync::table_rows(pool, person, table).await?)
}

async fn owner(pool: &SqlitePool) -> Result<String, ApiError> {
    people::owner_id(pool)
        .await
        .map_err(|error| sync::SyncError::from(error).into())
}

fn find<'a>(rows: &'a [Value], id: &str) -> Option<&'a Value> {
    rows.iter().find(|row| text(row, "id") == id)
}

/// What activities burnt above resting on a day, and typed cardio; web/src/lib/progress.ts
/// `workoutKcalOn` matches. Recorded walks count as moving.
fn workout_kcal(days: &[Value], activities: &[Value], workouts: &[Value], date: &str) -> f64 {
    let resting_day = days
        .iter()
        .find(|row| live(row) && text(row, "date") == date)
        .and_then(|row| row["resting_kcal"].as_f64())
        .unwrap_or(0.0);
    let measured: f64 = activities
        .iter()
        .filter(|a| live(a) && text(a, "date") == date && !text(a, "type").contains("walking"))
        .filter_map(|a| {
            let resting = a["bmr_kcal"]
                .as_f64()
                .unwrap_or_else(|| resting_day * a["seconds"].as_f64().unwrap_or(0.0) / 86_400.0);
            Some((a["kcal"].as_f64()? - resting).max(0.0))
        })
        .sum();
    // Typed cardio always carries its day.
    let typed: f64 = workouts
        .iter()
        .filter(|w| {
            live(w)
                && text(w, "type") != "weights"
                && w["garmin_activity_id"].is_null()
                && text(w, "day") == date
        })
        .filter_map(|w| w["kcal"].as_f64())
        .sum();
    measured + typed + 0.0
}

/// What sport adds to a day's calories: half, in tens, at most 500 (`sportRoom` on the web).
fn sport_room(workout_kcal: f64) -> f64 {
    ((workout_kcal / 20.0).floor() * 10.0).clamp(0.0, 500.0)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Log {
    request_id: String,
    date: String,
    time: Option<String>,
    slot: Option<String>,
    name: String,
    /// The totals eaten, not per portion.
    kcal: f64,
    protein: Option<f64>,
    carbs: Option<f64>,
    fat: Option<f64>,
    fibre: Option<f64>,
    alcohol: Option<f64>,
    portions: Option<f64>,
    note: Option<String>,
    recipe_id: Option<String>,
}

fn refuse<T>(message: impl Into<String>) -> Result<T, ApiError> {
    Err(ApiError(StatusCode::BAD_REQUEST, message.into()))
}

fn clock(text: &str) -> bool {
    let Some((hours, minutes)) = text.split_once(':') else {
        return false;
    };
    let two = |part: &str, max: u8| {
        part.len() == 2 && part.parse::<u8>().is_ok_and(|number| number <= max)
    };
    two(hours, 23) && two(minutes, 59)
}

fn check(log: &Log) -> Result<(), ApiError> {
    if log.request_id.trim().is_empty() || log.request_id.len() > 200 {
        return refuse("request_id: needs 1 to 200 characters");
    }
    if day_number(&log.date).is_none() {
        return refuse("date: expected YYYY-MM-DD");
    }
    if log.time.as_deref().is_some_and(|time| !clock(time)) {
        return refuse("time: expected HH:MM");
    }
    if log
        .slot
        .as_deref()
        .is_some_and(|slot| !SLOTS.contains(&slot))
    {
        return refuse("slot: expected breakfast, lunch or dinner");
    }
    if log.name.trim().is_empty() || log.name.len() > 200 {
        return refuse("name: needs 1 to 200 characters");
    }
    if log.note.as_deref().is_some_and(|note| note.len() > 2000) {
        return refuse("note: at most 2000 characters");
    }
    for (field, value, max) in [
        ("kcal", Some(log.kcal), 20_000.0),
        ("protein", log.protein, 2000.0),
        ("carbs", log.carbs, 2000.0),
        ("fat", log.fat, 2000.0),
        ("fibre", log.fibre, 2000.0),
        ("alcohol", log.alcohol, 2000.0),
    ] {
        if value.is_some_and(|value| !(0.0..=max).contains(&value)) {
            return refuse(format!("{field}: expected 0 to {max}"));
        }
    }
    if log.portions.is_some_and(|n| !(n > 0.0 && n <= 100.0)) {
        return refuse("portions: expected more than 0, at most 100");
    }
    Ok(())
}

async fn log_food(
    State(pool): State<SqlitePool>,
    body: Result<Json<Log>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let Json(log) = body.map_err(|error| ApiError(StatusCode::BAD_REQUEST, error.body_text()))?;
    check(&log)?;
    let _turn = LOGGING.lock().await;
    let db = |error: sqlx::Error| ApiError::from(sync::SyncError::from(error));

    let person = owner(&pool).await?;

    let entries = all(&pool, &person, "food_entries").await?;
    let seen: Option<String> = sqlx::query_scalar(
        "SELECT entry_id FROM food_requests WHERE person_id = ? AND request_id = ?",
    )
    .bind(&person)
    .bind(&log.request_id)
    .fetch_optional(&pool)
    .await
    .map_err(db)?;
    if let Some(id) = seen {
        return Ok(Json(
            json!({"created": false, "entry": find(&entries, &id)}),
        ));
    }

    let recipe_id = log.recipe_id.clone();
    if let Some(id) = &recipe_id
        && !find(&all(&pool, &person, "recipes").await?, id).is_some_and(live)
    {
        return refuse("recipe_id: no such recipe");
    }

    // A crash between the two writes leaves the entry under an id a retry finds again.
    let id = uuid5(&format!("agent|{}", log.request_id));
    if let Some(entry) = find(&entries, &id) {
        remember(&pool, &person, &log.request_id, &id).await?;
        return Ok(Json(json!({"created": false, "entry": entry})));
    }

    finish(&pool, &person, &log, recipe_id, id).await
}

async fn remember(
    pool: &SqlitePool,
    person: &str,
    request: &str,
    entry: &str,
) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT OR IGNORE INTO food_requests (person_id, request_id, entry_id, created_at)
         VALUES (?, ?, ?, ?)",
    )
    .bind(person)
    .bind(request)
    .bind(entry)
    .bind(now_ms())
    .execute(pool)
    .await
    .map_err(sync::SyncError::from)?;
    Ok(())
}

/// Writes the entry. The day row is Yolo's alone, so a log never replaces it.
async fn finish(
    pool: &SqlitePool,
    person: &str,
    log: &Log,
    recipe_id: Option<String>,
    id: String,
) -> Result<Json<Value>, ApiError> {
    let stamp = now_ms();
    // A drink said in any of its words is logged as the app names it, with its size.
    let drink = match recipe_id {
        None => spoken(&log.name),
        Some(_) => None,
    };
    let name = drink.map_or(log.name.trim(), |(name, _)| name);
    let note = log
        .note
        .clone()
        .or_else(|| drink.map(|(_, size)| size.to_string()));
    let entry = json!({
        "id": id, "date": log.date, "time": log.time, "slot": log.slot,
        "name": name, "portions": log.portions.unwrap_or(1.0), "kcal": log.kcal,
        "protein": log.protein, "carbs": log.carbs, "fat": log.fat, "fibre": log.fibre,
        "alcohol": log.alcohol, "recipe_id": recipe_id, "source": "agent",
        "note": note,
        "created_at": stamp, "updated_at": stamp, "deleted_at": null,
    });
    let changes = BTreeMap::from([("food_entries".to_string(), json!([entry]))]);
    sync::push(pool, person, None, changes).await?;
    remember(pool, person, &log.request_id, &id).await?;
    Ok(Json(json!({"created": true, "entry": entry})))
}

/// One click of each drink, as the app logs it (web/src/lib/food.ts): name, size, kcal, grams
/// of alcohol, grams of carbs. Protein, fat and fibre are none; mixers are zero.
const DRINKS: [(&str, &str, u32, u32, u32); 3] = [
    ("Beer", "330 ml", 130, 13, 10),
    ("Wine", "150 ml", 125, 15, 4),
    ("Spirit", "50 ml", 110, 16, 0),
];

/// The words a voice note may use for a drink, with the name and size they stand for.
fn spoken(name: &str) -> Option<(&'static str, &'static str)> {
    Some(match normal(name).as_str() {
        "beer" | "cerveza" | "tercio" => ("Beer", "330 ml"),
        "caña" | "cana" => ("Beer", "200 ml"),
        "wine" | "vino" => ("Wine", "150 ml"),
        "spirit" | "copa" => ("Spirit", "50 ml"),
        "chupito" => ("Spirit", "25 ml"),
        _ => return None,
    })
}

#[derive(Deserialize)]
struct DayQuery {
    date: Option<String>,
}

async fn day(
    State(pool): State<SqlitePool>,
    Query(query): Query<DayQuery>,
) -> Result<Json<Value>, ApiError> {
    let date = query.date.unwrap_or_default();
    if day_number(&date).is_none() {
        return refuse("date: expected ?date=YYYY-MM-DD");
    }
    let person = owner(&pool).await?;
    let days = all(&pool, &person, "food_days").await?;
    let settings = all(&pool, &person, "settings").await?;
    let burn = find(&settings, "burn")
        .filter(|row| live(row))
        .map_or(Value::Null, |row| row["value"].clone());
    let rows = diet::Rows {
        phases: all(&pool, &person, "food_phases").await?,
        entries: all(&pool, &person, "food_entries").await?,
        days,
        watch: all(&pool, &person, "garmin_days").await?,
        weigh_ins: all(&pool, &person, "weigh_ins").await?,
        burn,
    };
    let targets = diet::targets(&rows, &date);
    let sport = sport_room(workout_kcal(
        &rows.watch,
        &all(&pool, &person, "garmin_activities").await?,
        &all(&pool, &person, "workouts").await?,
        &date,
    ));
    let base = targets["kcal"].as_f64();
    let budget = json!({"base": base, "sport": sport, "total": base.map(|base| base + sport)});
    let phase = diet::stretch_on(&rows.phases, &date)
        .map(|(row, day)| json!({"kind": row["kind"], "day": day, "days": row["days"]}));
    let yolo = rows
        .days
        .iter()
        .find(|row| live(row) && text(row, "date") == date)
        .and_then(|row| row["yolo_kcal"].as_f64());

    let mut today: Vec<&Value> = rows
        .entries
        .iter()
        .filter(|e| live(e) && text(e, "date") == date)
        .collect();
    today.sort_by_key(|e| (text(e, "time").to_string(), e["created_at"].as_i64()));
    let logged: Map<String, Value> = ["kcal", "protein", "carbs", "fat", "fibre", "alcohol"]
        .iter()
        .map(|key| {
            let sum: f64 = today.iter().filter_map(|e| e[*key].as_f64()).sum::<f64>() + 0.0;
            ((*key).to_string(), json!(sum))
        })
        .collect();
    let total = logged["kcal"]
        .as_f64()
        .unwrap_or(0.0)
        .max(yolo.unwrap_or(0.0));

    // Macros that some calories came without, so their sums are only part of the day.
    let unknown: Vec<&str> = ["protein", "carbs", "fat", "fibre"]
        .into_iter()
        .filter(|key| {
            today
                .iter()
                .any(|e| e[*key].is_null() && e["kcal"].as_f64().is_some_and(|kcal| kcal > 0.0))
        })
        .collect();
    let drinks: Vec<Value> = DRINKS
        .iter()
        .map(|(name, size, kcal, alcohol, carbs)| {
            json!({"name": name, "size": size, "kcal": kcal, "alcohol": alcohol, "carbs": carbs,
                "protein": 0, "fat": 0, "fibre": 0})
        })
        .collect();

    let recipes = all(&pool, &person, "recipes").await?;
    let marks = all(&pool, &person, "recipe_marks").await?;
    let hidden: HashSet<&str> = marks
        .iter()
        .filter(|mark| live(mark) && mark["hidden"] == 1)
        .map(|mark| text(mark, "recipe_id"))
        .collect();
    let names: Vec<Value> = recipes
        .iter()
        .filter(|recipe| live(recipe) && !hidden.contains(text(recipe, "id")))
        .map(|recipe| json!({"id": recipe["id"], "title": recipe["title"]}))
        .collect();
    Ok(Json(json!({
        "date": date, "targets": targets, "yolo_kcal": yolo, "total_kcal": total,
        "logged": logged, "unknown": unknown, "drinks": drinks, "entries": today,
        "recipes": names, "phase": phase, "budget": budget,
    })))
}

pub fn routes() -> Router<SqlitePool> {
    Router::new()
        .route("/api/food/log", post(log_food))
        .route("/api/food/day", get(day))
}

/// The files to import; each is optional.
#[derive(Debug, Default)]
pub struct Files {
    /// Found recipes: `{"recipes": [..]}`
    pub recipes: Option<PathBuf>,
    /// The owner's own recipes: a list
    pub own: Option<PathBuf>,
    pub foods: Option<PathBuf>,
}

#[derive(Debug, Default)]
pub struct Counts {
    /// Rows written per table
    pub written: BTreeMap<&'static str, usize>,
    /// Recipes and foods left alone because the owner changed or deleted them
    pub kept: usize,
}

#[derive(Deserialize)]
struct FoodIn {
    name: String,
    #[serde(default)]
    aliases: Vec<String>,
    aisle: Option<String>,
    #[serde(default)]
    staple: bool,
    kcal: Option<f64>,
    protein_g: Option<f64>,
    carbs_g: Option<f64>,
    fat_g: Option<f64>,
    fibre_g: Option<f64>,
    g_per_piece: Option<f64>,
    g_per_ml: Option<f64>,
}

#[derive(Deserialize, Default)]
struct Per {
    kcal: Option<f64>,
    protein_g: Option<f64>,
    carbs_g: Option<f64>,
    fat_g: Option<f64>,
    fibre_g: Option<f64>,
}

#[derive(Deserialize)]
struct IngredientIn {
    name: String,
    food: Option<String>,
    amount: Option<f64>,
    unit: Option<String>,
    grams: Option<f64>,
    aisle: Option<String>,
    staple: Option<bool>,
    optional: Option<bool>,
}

#[derive(Deserialize)]
struct FoundIn {
    title: String,
    url: Option<String>,
    meal: Option<String>,
    phase: Option<String>,
    portions: Option<f64>,
    minutes: Option<i64>,
    #[serde(flatten)]
    per: Per,
    #[serde(default)]
    ingredients: Vec<IngredientIn>,
}

/// One serving of something that tops a day up, such as a tub of curd.
#[derive(Deserialize)]
struct AddonIn {
    name: String,
    serving: Option<f64>,
    unit: Option<String>,
    #[serde(flatten)]
    per: Per,
    aisle: Option<String>,
}

#[derive(Deserialize)]
struct FoundFile {
    recipes: Vec<FoundIn>,
    #[serde(default)]
    addons: Vec<AddonIn>,
}

#[derive(Deserialize)]
struct OwnIn {
    title: String,
    source_url: Option<String>,
    meal: Option<String>,
    portions: Option<f64>,
    minutes: Option<i64>,
    #[serde(default)]
    favourite: bool,
    #[serde(default)]
    per_portion: Per,
    figures_basis: Option<String>,
    #[serde(default)]
    ingredients: Vec<IngredientIn>,
}

struct RecipeIn {
    row: Map<String, Value>,
    favourite: bool,
    ingredients: Vec<IngredientIn>,
}

fn read<T: serde::de::DeserializeOwned>(path: &Path) -> anyhow::Result<T> {
    let text =
        std::fs::read_to_string(path).with_context(|| format!("cannot read {}", path.display()))?;
    serde_json::from_str(&text).with_context(|| format!("unexpected content in {}", path.display()))
}

fn object(value: Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap_or_default()
}

// What a meal is, by the rule of web/src/lib/mealTypes.ts; migration 0039 holds it too.
// Change the three together: tests/fixtures/meal_types.json checks them.
const DESSERT: &[&str] = &[
    " cake",
    "cheesecake",
    "cupcake",
    "cookie",
    "tiramisu",
    "mousse",
    "jelly",
    "dessert",
    "slushy",
    "brownie",
    "pudding",
    "ice cream",
];
const MORNING: &[&str] = &[
    "omelet",
    "porridge",
    " oat",
    " breakfast ",
    "pancake",
    "granola",
];
const LIGHT: &[&str] = &["soup", "salad", " wrap", "sandwich", " bowl "];
const NIBBLE: &[&str] = &[
    " snack", "hummus", " jerky", " dip ", " nuts ", " bites ", " bar ", " bars ",
];
/// The first row whose words are in the title gives the ingredient.
const BY_NAME: [(&str, &[&str]); 6] = [
    ("Soups & veg", &["soup", "salad"]),
    (
        "Pasta & rice",
        &[
            "pasta",
            "spaghetti",
            "ramen",
            "noodle",
            " rice ",
            "risotto",
            "sushi",
            "gnocchi",
            "lasagn",
        ],
    ),
    (
        "Fish",
        &[
            "salmon", "tuna", "prawn", "shrimp", "mahi", " fish ", " cod ",
        ],
    ),
    ("Chicken", &["chicken", "turkey"]),
    (
        "Meat",
        &[
            "beef", "pork", "steak", " lamb ", " ham ", "ragu", "kebab", "sausage", "bacon",
            "chorizo", " fuet ", " meat",
        ],
    ),
    (
        "Soups & veg",
        &[
            "veg",
            "mushroom",
            "potato",
            "cabbage",
            "chickpea",
            "lentil",
            " bean",
            "tofu",
            " peas ",
            " peppers ",
            "cucumber",
            " dhal ",
        ],
    ),
];
const MORNING_FOOD: [(&str, &[&str]); 3] = [
    (
        "Eggs",
        &["omelet", " egg ", " eggs ", "frittata", "shakshuka"],
    ),
    (
        "Oats & yoghurt",
        &[
            " oat", "porridge", "yoghurt", "yogurt", "granola", "skyr", " chia ",
        ],
    ),
    (
        "Bread & pancakes",
        &["pancake", "toast", " bread ", "waffle", "bagel", "crepe"],
    ),
];

/// The tags of a meal nobody judged: its type, then its main ingredient where the title says one.
fn meal_tags(title: &str, meal: Option<&str>, kcal: Option<f64>) -> Vec<&'static str> {
    let name = format!(" {} ", title.to_lowercase());
    let has = |words: &[&str]| words.iter().any(|word| name.contains(word));
    let by_name = |table: &[(&'static str, &[&str])]| {
        table
            .iter()
            .find(|(_, words)| has(words))
            .map(|(ingredient, _)| *ingredient)
    };
    let kind = if has(DESSERT) {
        "Dessert"
    } else if meal == Some("breakfast") || has(MORNING) {
        "Breakfast"
    } else if has(LIGHT) {
        "Lunch"
    } else if has(NIBBLE) {
        "Snack"
    } else if has(&[" egg ", " eggs "]) {
        "Breakfast"
    } else {
        let veg = by_name(&BY_NAME) == Some("Soups & veg");
        match kcal {
            Some(kcal) if kcal < 400.0 || (veg && kcal < 500.0) => "Lunch",
            _ => "Dinner",
        }
    };
    let table: &[(&str, &[&str])] = if kind == "Breakfast" {
        &MORNING_FOOD
    } else {
        &BY_NAME
    };
    std::iter::once(kind).chain(by_name(table)).collect()
}

#[allow(clippy::too_many_arguments)]
fn recipe_row(
    title: &str,
    url: Option<String>,
    own: bool,
    meal: Option<&str>,
    portions: Option<f64>,
    minutes: Option<i64>,
    per: &Per,
    basis: &str,
) -> Map<String, Value> {
    let slots: Vec<&str> = SLOTS.iter().copied().filter(|s| Some(*s) == meal).collect();
    let tags = meal_tags(title, meal, per.kcal);
    object(json!({
        "id": uuid5(&format!("recipe|{}", normal(title))), "title": title.trim(), "url": url,
        "own": i64::from(own), "slots": slots, "phase": null, "portions": portions,
        "minutes": minutes, "kcal": per.kcal,
        "protein": per.protein_g, "carbs": per.carbs_g, "fat": per.fat_g, "fibre": per.fibre_g,
        "figures_basis": basis, "addon": 0,
        "suggestable": 1,
        "tags": tags,
        "deleted_at": null,
    }))
}

/// The own recipes first, so they win where a found one has the same title.
fn recipes_in(files: &Files) -> anyhow::Result<Vec<RecipeIn>> {
    let mut out = Vec::new();
    if let Some(path) = &files.own {
        for r in read::<Vec<OwnIn>>(path)? {
            let basis = r.figures_basis.as_deref().unwrap_or("unknown");
            let row = recipe_row(
                &r.title,
                r.source_url,
                true,
                r.meal.as_deref(),
                r.portions,
                r.minutes,
                &r.per_portion,
                basis,
            );
            out.push(RecipeIn {
                row,
                favourite: r.favourite,
                ingredients: r.ingredients,
            });
        }
    }
    if let Some(path) = &files.recipes {
        let found = read::<FoundFile>(path)?;
        for r in found.recipes {
            let basis = if r.per.kcal.is_some() {
                "stated"
            } else {
                "unknown"
            };
            let mut row = recipe_row(
                &r.title,
                r.url,
                false,
                r.meal.as_deref(),
                r.portions,
                r.minutes,
                &r.per,
                basis,
            );
            let phase = match r.phase.as_deref() {
                Some("keto") => Some("keto"),
                Some("high protein") => Some("high_protein"),
                _ => None,
            };
            row.insert("phase".into(), json!(phase));
            out.push(RecipeIn {
                row,
                favourite: false,
                ingredients: r.ingredients,
            });
        }
        for a in found.addons {
            let basis = if a.per.kcal.is_some() {
                "stated"
            } else {
                "unknown"
            };
            let mut row = recipe_row(&a.name, None, false, None, Some(1.0), None, &a.per, basis);
            row.insert("addon".into(), json!(1));
            row.insert("tags".into(), json!([]));
            let ingredient = IngredientIn {
                name: a.name,
                food: None,
                amount: a.serving,
                unit: a.unit,
                grams: None,
                aisle: a.aisle,
                staple: None,
                optional: None,
            };
            out.push(RecipeIn {
                row,
                favourite: false,
                ingredients: vec![ingredient],
            });
        }
    }
    let mut titles = HashSet::new();
    out.retain(|r| titles.insert(r.row["id"].to_string()));
    Ok(out)
}

/// Whether the stored row already says everything the new one does.
fn same(old: &Value, new: &Map<String, Value>) -> bool {
    new.iter()
        .all(|(key, value)| match (old[key].as_f64(), value.as_f64()) {
            (Some(a), Some(b)) => (a - b).abs() <= 1e-9 * a.abs().max(1.0),
            _ => old[key] == *value,
        })
}

/// The row to write, if any. A newer stamp than the last import's wins on the devices.
fn stamped(old: Option<&Value>, mut new: Map<String, Value>, now: i64) -> Option<Value> {
    if old.is_some_and(|old| same(old, &new)) {
        return None;
    }
    let stamp = old
        .and_then(|old| old["updated_at"].as_i64())
        .map_or(now, |last| last + 1);
    let created = old.map_or(json!(stamp), |old| old["created_at"].clone());
    new.insert("created_at".into(), created);
    new.insert("updated_at".into(), json!(stamp));
    Some(Value::Object(new))
}

/// A row the owner changed (or deleted) in the app since it was imported.
fn edited(old: Option<&Value>) -> bool {
    old.is_some_and(|old| old["imported_at"] != old["updated_at"])
}

/// Imports foods and recipes by stable ids from their names, so a re-run changes only what
/// changed in the files and never what the owner edited.
pub async fn import(pool: &SqlitePool, files: &Files, now: i64) -> anyhow::Result<Counts> {
    let mut counts = Counts::default();
    let person = people::owner_id(pool).await?;
    let stored_foods = sync::table_rows(pool, &person, "foods").await?;
    let stored_recipes = sync::table_rows(pool, &person, "recipes").await?;
    let stored_ingredients = sync::table_rows(pool, &person, "recipe_ingredients").await?;
    let by_id = |rows: &[Value]| -> HashMap<String, Value> {
        rows.iter()
            .map(|row| (text(row, "id").to_string(), row.clone()))
            .collect()
    };
    let old_foods = by_id(&stored_foods);
    let old_recipes = by_id(&stored_recipes);
    let old_ingredients = by_id(&stored_ingredients);

    // Every name and alias, to the food's id, aisle and staple mark.
    let mut names: HashMap<String, (String, Value, Value)> = HashMap::new();
    let mut foods = Vec::new();
    let mut aliases = Vec::new();
    for row in stored_foods.iter().filter(|row| live(row)) {
        let found = (
            text(row, "id").to_string(),
            row["aisle"].clone(),
            row["staple"].clone(),
        );
        names.insert(normal(text(row, "name")), found);
    }
    if let Some(path) = &files.foods {
        for food in read::<Vec<FoodIn>>(path)? {
            let id = uuid5(&format!("food|{}", normal(&food.name)));
            let staple = json!(i64::from(food.staple));
            let found = (id.clone(), json!(food.aisle), staple.clone());
            names.insert(normal(&food.name), found.clone());
            aliases.extend(food.aliases.iter().map(|a| (normal(a), found.clone())));
            let old = old_foods.get(&id);
            if edited(old) {
                counts.kept += 1;
                continue;
            }
            let new = object(json!({
                "id": id, "name": food.name.trim(), "aliases": food.aliases,
                "aisle": food.aisle, "staple": staple, "kcal": food.kcal,
                "protein": food.protein_g, "carbs": food.carbs_g, "fat": food.fat_g,
                "fibre": food.fibre_g, "g_per_piece": food.g_per_piece,
                "g_per_ml": food.g_per_ml, "deleted_at": null,
            }));
            if let Some(mut row) = stamped(old, new, now) {
                row["imported_at"] = row["updated_at"].clone();
                foods.push(row);
            }
        }
    }
    // A food's own name beats another one's alias.
    for (alias, found) in aliases {
        names.entry(alias).or_insert(found);
    }

    let stored_marks = sync::table_rows(pool, &person, "recipe_marks").await?;
    let marked: HashSet<&str> = stored_marks
        .iter()
        .map(|mark| text(mark, "recipe_id"))
        .collect();
    let mut recipes = Vec::new();
    let mut marks = Vec::new();
    let mut ingredients = Vec::new();
    for recipe in recipes_in(files)? {
        let id = text(&Value::Object(recipe.row.clone()), "id").to_string();
        // Once: whatever the owner says of a recipe later stays.
        if recipe.favourite && !marked.contains(id.as_str()) {
            marks.push(json!({"recipe_id": id, "favourite": 1, "hidden": 0,
                "created_at": now, "updated_at": now}));
        }
        let old = old_recipes.get(&id);
        if edited(old) {
            counts.kept += 1;
            continue;
        }
        if let Some(mut row) = stamped(old, recipe.row, now) {
            row["imported_at"] = row["updated_at"].clone();
            recipes.push(row);
        }
        let mut kept = HashSet::new();
        for (at, i) in recipe.ingredients.into_iter().enumerate() {
            let position = at as i64 + 1;
            let ingredient = uuid5(&format!("ingredient|{id}|{position}"));
            let food = names.get(&normal(i.food.as_deref().unwrap_or(&i.name)));
            let grams = i
                .grams
                .or(i.amount.filter(|_| i.unit.as_deref() == Some("g")));
            let aisle = i
                .aisle
                .map_or_else(|| food.map_or(Value::Null, |f| f.1.clone()), Value::from);
            let staple = i.staple.map_or_else(
                || food.map_or(json!(0), |f| f.2.clone()),
                |staple| json!(i64::from(staple)),
            );
            let new = object(json!({
                "id": ingredient, "recipe_id": id, "position": position,
                "food_id": food.map(|f| &f.0), "name": i.name, "amount": i.amount,
                "unit": i.unit, "grams": grams, "aisle": aisle, "staple": staple,
                "optional": i64::from(i.optional.unwrap_or(false)), "deleted_at": null,
            }));
            ingredients.extend(stamped(old_ingredients.get(&ingredient), new, now));
            kept.insert(ingredient);
        }
        for row in &stored_ingredients {
            if text(row, "recipe_id") == id && live(row) && !kept.contains(text(row, "id")) {
                let mut gone = row.clone();
                let stamp = now.max(row["updated_at"].as_i64().unwrap_or(0) + 1);
                gone["deleted_at"] = json!(stamp);
                gone["updated_at"] = json!(stamp);
                ingredients.push(gone);
            }
        }
    }

    let mut changes = BTreeMap::new();
    for (table, rows) in [
        ("foods", foods),
        ("recipes", recipes),
        ("recipe_marks", marks),
        ("recipe_ingredients", ingredients),
    ] {
        if !rows.is_empty() {
            counts.written.insert(table, rows.len());
            changes.insert(table.to_string(), Value::Array(rows));
        }
    }
    if !changes.is_empty() {
        sync::push(pool, &person, None, changes).await?;
    }
    Ok(counts)
}
