//! What a day aims at: the diet its stretch was made with, else the calories that held the weight
//! then. web/src/lib/dayTargets.ts matches; tests/fixtures/two_people.json is answered by both.

use std::collections::{BTreeMap, HashMap};

use serde_json::{Value, json};

use crate::food::{day_number, live, text};

const KCAL_PER_KG: f64 = 7700.0;
/// The days maintenance is measured over, and how many of them must be logged.
const LOOK_BACK: i64 = 28;
const MEASURED_DAYS: usize = 14;
/// A day with less logged than this was not logged, unless it is a yolo day.
const LOGGED_KCAL: f64 = 1000.0;
/// Protein for a day with no diet, in g per kg of body weight.
const PROTEIN_PER_KG: f64 = 1.6;

const MACROS: [&str; 4] = ["protein", "carbs", "fat", "fibre"];
const KCAL_PER_GRAM: [f64; 4] = [4.0, 4.0, 9.0, 2.0];

/// The synced rows the figures are worked out from.
pub struct Rows {
    pub phases: Vec<Value>,
    pub entries: Vec<Value>,
    pub days: Vec<Value>,
    pub watch: Vec<Value>,
    pub weigh_ins: Vec<Value>,
    /// The settings' `burn`: where the figure for what a day burns comes from.
    pub burn: Value,
}

/// The stretch of a day and which of its days that is. A row without a rule or calories counts
/// as none; the latest start wins, then the latest written.
pub fn stretch_on<'a>(phases: &'a [Value], date: &str) -> Option<(&'a Value, i64)> {
    let at = day_number(date)?;
    let row = phases
        .iter()
        .filter(|row| {
            live(row)
                && row["rule"].is_object()
                && row["kcal"].is_number()
                && day_number(text(row, "start_date")).is_some_and(|start| {
                    (0..row["days"].as_i64().unwrap_or(0)).contains(&(at - start))
                })
        })
        .max_by_key(|row| {
            (
                text(row, "start_date").to_string(),
                row["updated_at"].as_i64(),
            )
        })?;
    Some((row, at - day_number(text(row, "start_date"))? + 1))
}

/// One weight a day; a typed one wins over Garmin's of that day.
fn weights(rows: &Rows) -> BTreeMap<String, f64> {
    let watch = rows.watch.iter().map(|row| (row, "weight_kg"));
    let typed = rows.weigh_ins.iter().map(|row| (row, "kg"));
    watch
        .chain(typed)
        .filter(|(row, _)| live(row))
        .filter_map(|(row, key)| Some((text(row, "date").to_string(), row[key].as_f64()?)))
        .collect()
}

/// The last weigh-in at or before the day.
fn weight_at(scale: &BTreeMap<String, f64>, date: &str) -> Option<f64> {
    scale
        .range(..=date.to_string())
        .next_back()
        .map(|(_, kg)| *kg)
}

/// A figure of the rule as grams; None where it is open, takes the rest or cannot be trusted.
fn typed(amount: &Value, kg: Option<f64>) -> Option<f64> {
    let value = amount["value"].as_f64()?;
    match amount["unit"].as_str()? {
        "g" if (0.0..=1000.0).contains(&value) => Some(value),
        "g_kg" if (0.0..=5.0).contains(&value) => Some((value * kg?).round()),
        _ => None,
    }
}

/// The grams of a diet's rule on a day. At most one of protein, carbs and fat takes the rest of
/// the calories, carbs before fat before protein, and only when the other two are known.
fn grams(rule: &Value, kcal: f64, kg: Option<f64>) -> [Option<f64>; 4] {
    let mut out = MACROS.map(|name| typed(&rule[name], kg));
    let rest = [1, 2, 0].into_iter().find(|&i| rule[MACROS[i]] == "rest");
    if let Some(rest) = rest
        && (0..3).all(|i| i == rest || out[i].is_some())
    {
        let taken: f64 = out
            .iter()
            .zip(KCAL_PER_GRAM)
            .map(|(grams, per)| grams.unwrap_or(0.0) * per)
            .sum();
        out[rest] = Some(((kcal - taken) / KCAL_PER_GRAM[rest]).round().max(0.0));
    }
    out
}

/// What was eaten on a day that was logged.
fn counted(rows: &Rows, date: i64) -> Option<f64> {
    let on = |row: &&Value| live(row) && day_number(text(row, "date")) == Some(date);
    let yolo = rows
        .days
        .iter()
        .find(on)
        .and_then(|row| row["yolo_kcal"].as_f64());
    let logged: f64 = rows
        .entries
        .iter()
        .filter(on)
        .filter_map(|row| row["kcal"].as_f64())
        .map(f64::round)
        .sum();
    match yolo {
        Some(yolo) => Some(logged.max(yolo.round())),
        None => (logged >= LOGGED_KCAL).then_some(logged),
    }
}

fn mean(values: &[f64]) -> f64 {
    values.iter().sum::<f64>() / values.len() as f64
}

/// kg a day of the straight line through the weigh-ins.
fn slope(weighed: &[(i64, f64)]) -> f64 {
    let x: Vec<f64> = weighed
        .iter()
        .map(|(day, _)| (day - weighed[0].0) as f64)
        .collect();
    let y: Vec<f64> = weighed.iter().map(|(_, kg)| *kg).collect();
    let (mx, my) = (mean(&x), mean(&y));
    let top: f64 = x.iter().zip(&y).map(|(x, y)| (x - mx) * (y - my)).sum();
    top / x.iter().map(|x| (x - mx).powi(2)).sum::<f64>()
}

fn rounded(kcal: f64) -> f64 {
    ((kcal / 10.0).round() * 10.0).clamp(1000.0, 5000.0)
}

/// Resting calories by Mifflin-St Jeor, times 1.4 for an ordinary day.
fn body_burn(burn: &Value, kg: f64, date: &str) -> Option<f64> {
    let whole = |key: &str, min: f64, max: f64| {
        burn[key]
            .as_f64()
            .filter(|value| (min..=max).contains(value))
            .map(f64::round)
    };
    let height = whole("height", 100.0, 250.0)?;
    let age = date.get(0..4)?.parse::<f64>().ok()? - whole("birthYear", 1900.0, 2100.0)?;
    let sex = match burn["sex"].as_str()? {
        "male" => 5.0,
        "female" => -161.0,
        _ => return None,
    };
    Some((10.0 * kg + 6.25 * height - 5.0 * age + sex) * 1.4)
}

/// The calories that held the weight going into a day; later days never move it. A typed number
/// or the body's figures, once picked, rule; else measured over 28 days when 14 of them have food
/// between two weigh-ins, else the average burnt figure, else the body's.
fn maintenance(rows: &Rows, scale: &BTreeMap<String, f64>, date: &str) -> Option<f64> {
    let at = day_number(date)?;
    let start = at - LOOK_BACK;
    let source = rows.burn["source"].as_str();
    let of_body = || body_burn(&rows.burn, weight_at(scale, date)?, date).map(rounded);
    if source == Some("typed") {
        let typed = rows.burn["typed"].as_f64();
        if let Some(typed) = typed.filter(|kcal| (1000.0..=5000.0).contains(kcal)) {
            return Some(typed.round());
        }
    }
    if source == Some("body") {
        return of_body();
    }
    let weighed: Vec<(i64, f64)> = scale
        .range(..=date.to_string())
        .filter_map(|(day, kg)| Some((day_number(day)?, *kg)))
        .filter(|(day, _)| *day >= start)
        .collect();
    if let [first, .., last] = weighed[..] {
        let eaten: Vec<f64> = (first.0..=last.0.min(at - 1))
            .filter_map(|day| counted(rows, day))
            .collect();
        if eaten.len() >= MEASURED_DAYS {
            return Some(rounded(mean(&eaten) - slope(&weighed) * KCAL_PER_KG));
        }
    }
    if source != Some("typed") {
        let watched: HashMap<i64, f64> = rows
            .watch
            .iter()
            .filter(|row| live(row))
            .filter_map(|row| Some((day_number(text(row, "date"))?, row["total_kcal"].as_f64()?)))
            .collect();
        let burnt: Vec<f64> = (start..at)
            .filter_map(|day| watched.get(&day).copied())
            .collect();
        if !burnt.is_empty() {
            return Some(rounded(mean(&burnt)));
        }
    }
    if source == Some("typed") {
        return None;
    }
    of_body()
}

/// The targets of a day as the day route gives them.
pub fn targets(rows: &Rows, date: &str) -> Value {
    let scale = weights(rows);
    let kg = weight_at(&scale, date);
    let (kcal, [protein, carbs, fat, fibre]) = match stretch_on(&rows.phases, date) {
        Some((row, _)) => {
            let kcal = row["kcal"].as_f64();
            (kcal, grams(&row["rule"], kcal.unwrap_or(0.0), kg))
        }
        None => (
            maintenance(rows, &scale, date),
            [kg.map(|kg| (PROTEIN_PER_KG * kg).round()), None, None, None],
        ),
    };
    json!({"kcal": kcal, "protein": protein, "carbs": carbs, "fat": fat, "fibre": fibre})
}
