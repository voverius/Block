//! Each person's own Garmin account: the key they enter in Settings, and the figures fetched with
//! it every hour. The key stays on the server, in a table that never syncs. It is never answered,
//! and errors only say what kind of trouble there was.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::body::Bytes;
use axum::http::{HeaderValue, StatusCode, header};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use base64ct::{Base64UrlUnpadded, Encoding};
use reqwest::{RequestBuilder, Response};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::SqlitePool;

use super::{Activity, Day, store};
use crate::food::day_number;
use crate::login::Current;
use crate::people::People;
use crate::push::now_ms;
use crate::server::ApiError;

pub const DEFAULT_BASE_URL: &str = "https://personal.connectapi.garmin.com";
const EVERY: Duration = Duration::from_secs(60 * 60);
const TIMEOUT: Duration = Duration::from_secs(30);
/// What a new key brings in, today included.
const HISTORY_DAYS: i64 = 365;
/// Looked at again each time, as a watch may be synced days late.
const RECENT_DAYS: i64 = 7;
/// The longest stretch asked for at once.
const WINDOW_DAYS: i64 = 180;
const PAGE: usize = 100;
const MAX_PAGES: usize = 50;
const MAX_KEY: usize = 4096;
const HOUR_MS: i64 = 3_600_000;

/// Why nothing came. The word is what the table and the app know it by.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Trouble {
    /// Garmin does not take the key: wrong, replaced or expired.
    Refused,
    /// Too many requests; the next run tries again.
    Busy,
    Unreachable,
    /// An answer in a shape Block does not know.
    Unreadable,
}

impl Trouble {
    fn word(self) -> &'static str {
        match self {
            Self::Refused => "refused",
            Self::Busy => "busy",
            Self::Unreachable => "unreachable",
            Self::Unreadable => "unreadable",
        }
    }
}

struct Token {
    /// Whose key it was made from, so a replaced key never uses it.
    key: String,
    bearer: String,
    expires_ms: i64,
}

#[derive(Default)]
struct Shared {
    tokens: Mutex<HashMap<String, Token>>,
    /// Who is being fetched now.
    running: Mutex<Vec<String>>,
}

fn held<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Says that a person is being fetched, until dropped.
struct Running(Arc<Shared>, String);

impl Drop for Running {
    fn drop(&mut self) {
        held(&self.0.running).retain(|person| *person != self.1);
    }
}

/// Talks to Garmin for everyone here; cheap to clone.
#[derive(Clone)]
pub struct Garmin {
    http: reqwest::Client,
    base_url: String,
    shared: Arc<Shared>,
}

impl Garmin {
    pub fn new(base_url: &str) -> anyhow::Result<Self> {
        Ok(Self {
            // A key or token must never follow a redirect.
            http: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(TIMEOUT)
                .build()?,
            base_url: base_url.trim_end_matches('/').to_string(),
            shared: Arc::default(),
        })
    }

    fn begin(&self, person: &str) -> Option<Running> {
        let mut running = held(&self.shared.running);
        if running.iter().any(|one| one == person) {
            return None;
        }
        running.push(person.to_string());
        Some(Running(self.shared.clone(), person.to_string()))
    }

    fn is_running(&self, person: &str) -> bool {
        held(&self.shared.running).iter().any(|one| one == person)
    }

    fn forget(&self, person: &str) {
        held(&self.shared.tokens).remove(person);
    }

    /// The token of a key, which Garmin gives for a day at most.
    async fn token(&self, person: &str, key: &str) -> Result<String, Trouble> {
        let now = now_ms();
        if let Some(token) = held(&self.shared.tokens).get(person)
            && token.key == key
            && token.expires_ms > now + HOUR_MS
        {
            return Ok(token.bearer.clone());
        }
        let url = format!(
            "{}/personalapitoken-service/personal-api/personal-api-key/token",
            self.base_url
        );
        let request = self
            .http
            .post(url)
            .header(header::AUTHORIZATION, secret("ApiKey", key)?)
            .header(header::CONTENT_LENGTH, 0);
        let answer = send(request).await?;
        match answer.status().as_u16() {
            200..=299 => {}
            408 | 429 => return Err(Trouble::Busy),
            400..=499 => return Err(Trouble::Refused),
            _ => return Err(Trouble::Unreachable),
        }
        let text = answer.text().await.map_err(|_| Trouble::Unreachable)?;
        let bearer = text.trim().trim_matches('"').to_string();
        let expires_ms = expiry(&bearer).ok_or(Trouble::Unreadable)?;
        let token = Token {
            key: key.to_string(),
            bearer: bearer.clone(),
            expires_ms,
        };
        held(&self.shared.tokens).insert(person.to_string(), token);
        Ok(bearer)
    }

    /// One answer; `None` when Garmin has nothing or refuses this one question.
    async fn ask(
        &self,
        person: &str,
        key: &str,
        path: &str,
        query: &[(&str, String)],
    ) -> Result<Option<Value>, Trouble> {
        for attempt in 0..2 {
            let bearer = self.token(person, key).await?;
            let request = self
                .http
                .get(format!("{}{path}", self.base_url))
                .query(query)
                .header(header::ACCEPT, "application/json")
                .header(header::AUTHORIZATION, secret("Bearer", &bearer)?);
            let answer = send(request).await?;
            let status = answer.status().as_u16();
            match status {
                200..=299 => {
                    let body = answer.bytes().await.map_err(|_| Trouble::Unreachable)?;
                    if body.iter().all(u8::is_ascii_whitespace) {
                        return Ok(None);
                    }
                    return serde_json::from_slice(&body)
                        .map(Some)
                        .map_err(|_| Trouble::Unreadable);
                }
                // The token may have ended early: a new one is asked for once.
                401 | 403 if attempt == 0 => self.forget(person),
                401 => return Err(Trouble::Refused),
                408 | 429 => return Err(Trouble::Busy),
                400..=499 => {
                    tracing::warn!("garmin: {status} for {path}");
                    return Ok(None);
                }
                _ => return Err(Trouble::Unreachable),
            }
        }
        Err(Trouble::Refused)
    }

    /// Every figure of the days from `from` to `to`.
    async fn window(
        &self,
        person: &str,
        key: &str,
        from: &str,
        to: &str,
    ) -> Result<(BTreeMap<String, Day>, Vec<Activity>), Trouble> {
        let span = [("startDate", from.to_string()), ("endDate", to.to_string())];
        let mut days: BTreeMap<String, Day> = BTreeMap::new();
        let path = "/usersummary-service/v2/dailysummaries";
        // Nobody with an account is without these, so no answer is an error and not an empty day.
        let summaries = self.ask(person, key, path, &span).await?;
        let summaries = summaries.ok_or(Trouble::Unreadable)?;
        for row in summaries["data"].as_array().ok_or(Trouble::Unreadable)? {
            if let Some(date) = date_of(row) {
                days.entry(date).or_default().fill("daily_summary", row);
            }
        }
        // Someone without a scale may get an error here instead of an empty list.
        let path = format!("/weight-service/weight/all/{from}/{to}");
        let weights = self.ask(person, key, &path, &[]).await?;
        let weights = weights.as_ref().and_then(Value::as_array);
        let mut by_day: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        for row in weights.into_iter().flatten() {
            if let Some(date) = date_of(row) {
                by_day.entry(date).or_default().push(row.clone());
            }
        }
        for (date, mut rows) in by_day {
            rows.sort_by_key(|row| row["timestampGMT"].as_i64());
            let day = days.entry(date).or_default();
            day.fill("weight_all", &Value::Array(rows));
        }
        days.retain(|_, day| !day.is_empty());

        let mut activities = Vec::new();
        for page in 0..MAX_PAGES {
            let mut query = vec![
                ("start", (page * PAGE).to_string()),
                ("limit", PAGE.to_string()),
            ];
            query.extend(span.clone());
            let path = "/activitylist-service/activities/search/activities";
            let answer = self.ask(person, key, path, &query).await?;
            let Some(answer) = answer else { break };
            let rows = answer.as_array().ok_or(Trouble::Unreadable)?;
            activities.extend(rows.iter().filter_map(activity));
            if rows.len() < PAGE {
                break;
            }
        }
        Ok((days, activities))
    }

    /// Fetches what is new for one person. The caller holds `Running`. True when the key was replaced
    /// or removed meanwhile, so that there may be more to do.
    async fn fetch(&self, pool: &SqlitePool, person: &str) -> sqlx::Result<bool> {
        let account: Option<(String, Option<String>)> =
            sqlx::query_as("SELECT api_key, through FROM garmin_accounts WHERE person_id = ?")
                .bind(person)
                .fetch_optional(pool)
                .await?;
        let Some((key, through)) = account else {
            return Ok(false);
        };
        let now = now_ms();
        let today = now.div_euclid(24 * HOUR_MS);
        let oldest = today - HISTORY_DAYS + 1;
        let mut from = through
            .as_deref()
            .and_then(day_number)
            .map_or(oldest, |day| (day.min(today) - RECENT_DAYS + 1).max(oldest));
        let mut trouble = None;
        while from <= today {
            let to = (from + WINDOW_DAYS - 1).min(today);
            match self
                .window(person, &key, &date_text(from), &date_text(to))
                .await
            {
                Ok((days, activities)) => {
                    let mut tx = pool.begin().await?;
                    // The key may have been removed or replaced while Garmin answered.
                    let still: i64 = sqlx::query_scalar(
                        "SELECT COUNT(*) FROM garmin_accounts WHERE person_id = ? AND api_key = ?",
                    )
                    .bind(person)
                    .bind(&key)
                    .fetch_one(&mut *tx)
                    .await?;
                    if still == 0 {
                        return Ok(true);
                    }
                    store(&mut tx, person, &days, &activities, now).await?;
                    tx.commit().await?;
                }
                Err(found) => {
                    trouble = Some(found);
                    break;
                }
            }
            from = to + 1;
        }
        let kept = match trouble {
            None => sqlx::query(
                "UPDATE garmin_accounts SET error = NULL, synced_at = ?, through = ?
                     WHERE person_id = ? AND api_key = ?",
            )
            .bind(now)
            .bind(date_text(today)),
            Some(trouble) => {
                tracing::warn!("garmin: nothing fetched, {}", trouble.word());
                sqlx::query(
                    "UPDATE garmin_accounts SET error = ? WHERE person_id = ? AND api_key = ?",
                )
                .bind(trouble.word())
            }
        }
        .bind(person)
        .bind(&key)
        .execute(pool)
        .await?
        .rows_affected();
        Ok(kept == 0)
    }

    /// Fetches for one person beside the request, unless that is going on already.
    fn fetch_soon(&self, pool: &SqlitePool, person: &str) {
        let Some(running) = self.begin(person) else {
            return;
        };
        let (garmin, pool, person) = (self.clone(), pool.clone(), person.to_string());
        tokio::spawn(async move {
            loop {
                match garmin.fetch(&pool, &person).await {
                    Ok(true) => {}
                    Ok(false) => break,
                    Err(error) => {
                        tracing::error!("garmin: {error}");
                        break;
                    }
                }
            }
            drop(running);
        });
    }

    /// Fetches for everyone with a key, now and then every hour, for as long as the server runs.
    pub async fn run(self, pool: SqlitePool) {
        let mut timer = tokio::time::interval(EVERY);
        loop {
            timer.tick().await;
            if let Err(error) = self.everyone(&pool).await {
                tracing::error!("garmin: {error}");
            }
        }
    }

    async fn everyone(&self, pool: &SqlitePool) -> sqlx::Result<()> {
        // A refused key stays refused until its owner replaces it or asks again.
        let people: Vec<String> = sqlx::query_scalar(
            "SELECT person_id FROM garmin_accounts WHERE error IS NOT 'refused'",
        )
        .fetch_all(pool)
        .await?;
        for person in people {
            if let Some(_running) = self.begin(&person) {
                // One person's trouble does not keep the others waiting.
                while self.fetch(pool, &person).await.unwrap_or_else(|error| {
                    tracing::error!("garmin: {error}");
                    false
                }) {}
            }
        }
        Ok(())
    }
}

/// A header that debug output does not show.
fn secret(scheme: &str, value: &str) -> Result<HeaderValue, Trouble> {
    let mut header =
        HeaderValue::from_str(&format!("{scheme} {value}")).map_err(|_| Trouble::Refused)?;
    header.set_sensitive(true);
    Ok(header)
}

async fn send(request: RequestBuilder) -> Result<Response, Trouble> {
    request.send().await.map_err(|_| Trouble::Unreachable)
}

/// When a token ends (ms), from its own claims.
fn expiry(token: &str) -> Option<i64> {
    let mut parts = token.split('.');
    let (_, claims, _) = (parts.next()?, parts.next()?, parts.next()?);
    let claims = Base64UrlUnpadded::decode_vec(claims.trim_end_matches('=')).ok()?;
    let claims: Value = serde_json::from_slice(&claims).ok()?;
    claims["exp"].as_i64()?.checked_mul(1000)
}

fn date_of(row: &Value) -> Option<String> {
    let date = row["calendarDate"].as_str()?;
    day_number(date).map(|_| date.to_string())
}

/// The date of a day since 1970.
fn date_text(day: i64) -> String {
    let date = i32::try_from(day + 2_440_588)
        .ok()
        .and_then(|day| time::Date::from_julian_day(day).ok())
        .unwrap_or(time::Date::MIN);
    format!(
        "{:04}-{:02}-{:02}",
        date.year(),
        u8::from(date.month()),
        date.day()
    )
}

fn activity(row: &Value) -> Option<Activity> {
    let start = row["startTimeLocal"].as_str()?;
    day_number(start.get(..10)?)?;
    Some(Activity {
        id: row["activityId"].as_i64()?,
        start: start.to_string(),
        kind: row["activityType"]["typeKey"].as_str().map(str::to_string),
        figures: row.clone(),
    })
}

/// What the app may know of an account: everything but the key.
async fn state(garmin: &Garmin, pool: &SqlitePool, person: &str) -> Result<Json<Value>, ApiError> {
    let row: Option<(i64, Option<i64>, Option<String>)> = sqlx::query_as(
        "SELECT added_at, synced_at, error FROM garmin_accounts WHERE person_id = ?",
    )
    .bind(person)
    .fetch_optional(pool)
    .await?;
    let Some((added_at, synced_at, error)) = row else {
        return Ok(Json(json!({"connected": false})));
    };
    Ok(Json(json!({
        "connected": true, "added_at": added_at, "synced_at": synced_at, "error": error,
        "syncing": garmin.is_running(person),
    })))
}

async fn show(
    Extension(garmin): Extension<Garmin>,
    Extension(Current { pool, person }): Extension<Current>,
) -> Result<Json<Value>, ApiError> {
    state(&garmin, &pool, &person.id).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewKey {
    key: String,
}

/// Stores a key that Garmin takes, in place of the one there was, and starts fetching.
async fn connect(
    Extension(garmin): Extension<Garmin>,
    Extension(Current { pool, person }): Extension<Current>,
    body: Bytes,
) -> Result<Json<Value>, ApiError> {
    // Without the parser's words, which could quote the key.
    let refuse = |word: &str| ApiError(StatusCode::BAD_REQUEST, word.into());
    let NewKey { key } = serde_json::from_slice(&body).map_err(|_| refuse("invalid body"))?;
    let key = key.trim();
    if key.is_empty() || key.len() > MAX_KEY || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(refuse(Trouble::Refused.word()));
    }
    if let Err(trouble) = garmin.token(&person.id, key).await {
        let status = match trouble {
            Trouble::Refused => StatusCode::BAD_REQUEST,
            _ => StatusCode::BAD_GATEWAY,
        };
        return Err(ApiError(status, trouble.word().into()));
    }
    sqlx::query(
        "INSERT INTO garmin_accounts (person_id, api_key, added_at) VALUES (?, ?, ?)
         ON CONFLICT (person_id) DO UPDATE SET api_key = excluded.api_key,
             added_at = excluded.added_at, synced_at = NULL, through = NULL, error = NULL",
    )
    .bind(&person.id)
    .bind(key)
    .bind(now_ms())
    .execute(&pool)
    .await?;
    garmin.fetch_soon(&pool, &person.id);
    state(&garmin, &pool, &person.id).await
}

/// Removes the key. The figures it brought stay.
async fn disconnect(
    Extension(garmin): Extension<Garmin>,
    Extension(Current { pool, person }): Extension<Current>,
) -> Result<Json<Value>, ApiError> {
    sqlx::query("DELETE FROM garmin_accounts WHERE person_id = ?")
        .bind(&person.id)
        .execute(&pool)
        .await?;
    garmin.forget(&person.id);
    state(&garmin, &pool, &person.id).await
}

async fn sync_now(
    Extension(garmin): Extension<Garmin>,
    Extension(Current { pool, person }): Extension<Current>,
) -> Result<Json<Value>, ApiError> {
    garmin.fetch_soon(&pool, &person.id);
    state(&garmin, &pool, &person.id).await
}

/// For the person of the request, behind the guard. The server adds the `Garmin` it shares with
/// the hourly run as an extension.
pub fn routes() -> Router<People> {
    Router::new()
        .route("/api/me/garmin", get(show).put(connect).delete(disconnect))
        .route("/api/me/garmin/sync", post(sync_now))
}
