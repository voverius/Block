//! Threads of Claude projects, which run in the cloud and report to the Desk themselves.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::SqlitePool;

use crate::push::now_ms;
use crate::server::ApiError;
use crate::sync::SyncError;

const HOUR: i64 = 3_600_000;
/// A thread reports when its state changes. One at work without a word for this long has
/// probably ended without saying so.
const QUIET: i64 = HOUR;
/// A thread nobody heard of for this long is forgotten.
const FORGOTTEN: i64 = 30 * 24 * HOUR;
// A card is read at a glance, so what does not fit in one is refused.
const LONGEST_NAME: usize = 80;
const LONGEST_QUESTION: usize = 120;
const LONGEST_CONTEXT: usize = 240;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Is {
    Working,
    /// Cannot go on until the owner answers.
    Blocked,
    /// Waits for the owner's look, and nothing else is held up.
    Review,
    Done,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Report {
    project: String,
    title: String,
    state: Is,
    /// What it does now, in a few words.
    #[serde(default)]
    doing: String,
    /// What it needs from the owner.
    #[serde(default)]
    question: String,
    #[serde(default)]
    context: String,
    /// Where the owner opens the thread.
    #[serde(default)]
    url: String,
}

impl Report {
    fn fault(&self) -> Option<&'static str> {
        let blank = |text: &str| text.trim().is_empty();
        let long = |text: &str, most: usize| text.chars().count() > most;
        if blank(&self.project) || blank(&self.title) {
            Some("project and title are needed")
        } else if matches!(self.state, Is::Blocked | Is::Review) && blank(&self.question) {
            Some("say in question what you need from the owner")
        } else if !self.url.is_empty() && !self.url.starts_with("https://") {
            Some("url must start with https://")
        } else if self.question.matches('?').count() > 1 {
            Some("ask one thing: a report holds one question")
        } else if [&self.project, &self.title, &self.doing]
            .iter()
            .any(|text| long(text, LONGEST_NAME))
            || long(&self.question, LONGEST_QUESTION)
            || long(&self.context, LONGEST_CONTEXT)
        {
            Some("too long: 120 characters for question, 240 for context, 80 for the others")
        } else {
            None
        }
    }
}

/// Keeps a thread's report in place of its last one. One that is done leaves the Desk.
pub async fn put(
    State(pool): State<SqlitePool>,
    Path(id): Path<String>,
    Json(report): Json<Report>,
) -> Result<StatusCode, ApiError> {
    if let Some(fault) = report.fault() {
        return Err(ApiError(StatusCode::BAD_REQUEST, fault.into()));
    }
    let now = now_ms();
    if matches!(report.state, Is::Done) {
        sqlx::query("DELETE FROM desk_threads WHERE id = ? OR heard < ?")
            .bind(id)
            .bind(now - FORGOTTEN)
            .execute(&pool)
            .await
            .map_err(SyncError::from)?;
        return Ok(StatusCode::NO_CONTENT);
    }
    // The age is that of the state, or of the question when another one is asked.
    sqlx::query(
        "INSERT INTO desk_threads (id, body, since, heard) VALUES (?1, ?2, ?3, ?3)
         ON CONFLICT (id) DO UPDATE SET
           since = CASE WHEN body ->> 'state' = excluded.body ->> 'state'
             AND body ->> 'question' = excluded.body ->> 'question'
             THEN since ELSE excluded.since END,
           body = excluded.body,
           heard = excluded.heard",
    )
    .bind(id)
    .bind(json!(report).to_string())
    .bind(now)
    .execute(&pool)
    .await
    .map_err(SyncError::from)?;
    Ok(StatusCode::NO_CONTENT)
}

/// Every thread that is not done, with its age and whether it has gone quiet.
pub async fn all(pool: &SqlitePool) -> Result<Vec<Value>, SyncError> {
    let now = now_ms();
    let rows: Vec<(String, String, i64, i64)> = sqlx::query_as(
        "SELECT id, body, since, heard FROM desk_threads WHERE heard >= ? ORDER BY id",
    )
    .bind(now - FORGOTTEN)
    .fetch_all(pool)
    .await?;
    let shown = rows.into_iter().filter_map(|(id, body, since, heard)| {
        let mut thread: Value = serde_json::from_str(&body).ok()?;
        thread["id"] = json!(id);
        thread["since"] = json!(since);
        thread["heard"] = json!(heard);
        thread["quiet"] = json!(thread["state"] == "working" && now - heard > QUIET);
        Some(thread)
    });
    Ok(shown.collect())
}
