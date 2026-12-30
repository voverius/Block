//! `POST /api/clickup/sync`: the temporary "sync latest from ClickUp" button. The token stays on
//! the server (read from `CLICKUP_TOKEN` at start); one sync runs at a time, inside the request.

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde_json::{Value, json};
use tokio::sync::Mutex;

use crate::clickup::client::{ApiError, Client, ClientConfig};
use crate::clickup::import::sync_latest;
use crate::login::Current;

pub const DEFAULT_BASE_URL: &str = "https://api.clickup.com/api";

type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;

/// Everything the endpoint needs; cheap to clone and shared by all requests.
#[derive(Clone)]
pub struct ClickupSync {
    token: Option<String>,
    base_url: String,
    team: Option<String>,
    rate_per_minute: u32,
    now: Clock,
    running: Arc<Mutex<()>>,
}

impl ClickupSync {
    /// An empty or missing token leaves the endpoint answering 503.
    pub fn new(token: Option<String>, base_url: &str, team: Option<String>) -> Self {
        Self {
            token: token
                .map(|token| token.trim().to_string())
                .filter(|t| !t.is_empty()),
            base_url: base_url.to_string(),
            team,
            rate_per_minute: 100,
            now: Arc::new(|| {
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map_or(0, |elapsed| elapsed.as_millis() as i64)
            }),
            running: Arc::new(Mutex::new(())),
        }
    }

    /// Client-side request throttle per minute; 0 disables it (tests).
    pub fn with_rate_limit(mut self, per_minute: u32) -> Self {
        self.rate_per_minute = per_minute;
        self
    }

    /// Injected clock (ms), so tests are reproducible.
    pub fn with_clock(mut self, now: Clock) -> Self {
        self.now = now;
        self
    }
}

fn reply(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({"error": message}))).into_response()
}

/// A short reason that names neither the token nor the request URL (it can hold ids only, but
/// the response body of ClickUp can hold anything).
fn failure(error: &anyhow::Error) -> Response {
    let reason = error.chain().find_map(|cause| {
        if let Some(api) = cause.downcast_ref::<ApiError>() {
            return Some(match api {
                ApiError::Status { status, .. } => format!("ClickUp answered {status}"),
                ApiError::Transport { .. } => "ClickUp is unreachable".to_string(),
                ApiError::Json { .. } => "ClickUp sent invalid JSON".to_string(),
            });
        }
        None
    });
    if let Some(reason) = reason {
        return reply(StatusCode::BAD_GATEWAY, &reason);
    }
    if error.chain().any(|cause| cause.is::<sqlx::Error>()) {
        tracing::error!("clickup sync database error: {error:#}");
        return reply(StatusCode::INTERNAL_SERVER_ERROR, "internal error");
    }
    // Workspace choice and similar problems found in the answers of ClickUp.
    let text = error.to_string();
    tracing::warn!("clickup sync failed: {text}");
    reply(StatusCode::BAD_GATEWAY, "ClickUp data could not be synced")
}

pub async fn handler(
    Extension(current): Extension<Current>,
    Extension(config): Extension<ClickupSync>,
) -> Response {
    // The token and its workspace are the owner's.
    if !current.person.owner {
        return reply(StatusCode::FORBIDDEN, "ClickUp sync is for the owner");
    }
    let pool = current.pool;
    let Some(token) = config.token.clone() else {
        return reply(StatusCode::SERVICE_UNAVAILABLE, "ClickUp token not set");
    };
    let Ok(guard) = config.running.clone().try_lock_owned() else {
        return reply(StatusCode::CONFLICT, "sync already running");
    };
    // A task of its own: the sync finishes (and frees the lock) even if the caller hangs up,
    // and a panic frees the lock too.
    let job = tokio::spawn(async move {
        let _guard = guard;
        let mut client_config = ClientConfig::new(&config.base_url, &token);
        client_config.rate_per_minute = config.rate_per_minute;
        let client = Client::new(client_config)?;
        let now = (config.now)();
        sync_latest(&client, &pool, config.team.clone(), now).await
    });
    match job.await {
        Ok(Ok(stats)) => Json::<Value>(json!({
            "ok": true,
            "tasks_added": stats.tasks_added,
            "tasks_updated": stats.tasks_updated,
            "entries_added": stats.entries_added,
            "entries_updated": stats.entries_updated,
        }))
        .into_response(),
        Ok(Err(error)) => failure(&error),
        Err(error) => {
            tracing::error!("clickup sync task failed: {error}");
            reply(StatusCode::INTERNAL_SERVER_ERROR, "internal error")
        }
    }
}
