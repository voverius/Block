use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Query, Request, State};
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{any, get, post};
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower_http::compression::CompressionLayer;
use tower_http::services::{ServeDir, ServeFile};

use crate::clickup_sync::{self, ClickupSync};
use crate::desk::{self, Desk};
use crate::library;
use crate::push;
use crate::sync::{self, SyncError};

const MAX_BODY_BYTES: usize = 256 * 1024 * 1024;

pub struct ApiError(pub(crate) StatusCode, pub(crate) String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}

impl From<SyncError> for ApiError {
    fn from(error: SyncError) -> Self {
        match error {
            SyncError::BadRequest(message) => Self(StatusCode::BAD_REQUEST, message),
            SyncError::Conflict(message) => Self(StatusCode::CONFLICT, message),
            SyncError::Db(error) => {
                tracing::error!("database error: {error}");
                Self(StatusCode::INTERNAL_SERVER_ERROR, "internal error".into())
            }
        }
    }
}

/// Header the web client sends with its build number (a unix timestamp from the web build).
pub const BUILD_HEADER: &str = "x-block-build";

/// The oldest web build allowed to write: `BLOCK_MIN_BUILD` when set, else the id in the
/// `build.json` of the bundle being served (so a deploy locks out every older client), else 0
/// (nothing is refused). Reads are never refused, so an old client can still fetch its update.
pub fn min_build(static_dir: Option<&Path>, env: Option<&str>) -> u64 {
    if let Some(value) = env {
        return value.trim().parse().unwrap_or(0);
    }
    static_dir
        .and_then(|dir| std::fs::read_to_string(dir.join("build.json")).ok())
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|json| json["id"].as_u64())
        .unwrap_or(0)
}

/// The JSON API, plus the single-page app from `static_dir` when that directory exists.
pub fn router(pool: SqlitePool, static_dir: Option<PathBuf>) -> Router {
    router_with_clickup(pool, static_dir, None, None)
}

/// `router` with the ClickUp sync endpoint configured (without it the endpoint answers 503) and,
/// when there is one, the Desk.
pub fn router_with_clickup(
    pool: SqlitePool,
    static_dir: Option<PathBuf>,
    clickup: Option<ClickupSync>,
    desk: Option<Desk>,
) -> Router {
    let min = min_build(
        static_dir.as_deref(),
        std::env::var("BLOCK_MIN_BUILD").ok().as_deref(),
    );
    let token = std::env::var("BLOCK_AGENT_TOKEN").ok();
    router_full(pool, static_dir, min, clickup, desk, token)
}

/// `router` with an explicit minimum web build for writes.
pub fn router_with(pool: SqlitePool, static_dir: Option<PathBuf>, min_build: u64) -> Router {
    router_full(pool, static_dir, min_build, None, None, None)
}

/// Everything explicit: the minimum web build for writes, the ClickUp sync configuration and the
/// Desk, without which the app shows none, and the token agents must send (without one the
/// Library's side of `/api/agent` is as open as the rest of the API).
pub fn router_full(
    pool: SqlitePool,
    static_dir: Option<PathBuf>,
    min_build: u64,
    clickup: Option<ClickupSync>,
    desk_on: Option<Desk>,
    agent_token: Option<String>,
) -> Router {
    let clickup =
        clickup.unwrap_or_else(|| ClickupSync::new(None, clickup_sync::DEFAULT_BASE_URL, None));
    let api = Router::new()
        .route(
            "/api/health",
            get(move || async move {
                let version = env!("CARGO_PKG_VERSION");
                Json(json!({"ok": true, "min_build": min_build, "version": version}))
            }),
        )
        .route("/api/open", get(open))
        .route("/api/sync", get(pull).post(push))
        .route(
            "/api/clickup/sync",
            post(clickup_sync::handler).layer(Extension(clickup)),
        )
        .merge(push::routes())
        .merge(desk_on.map_or_else(desk::off, |desk| desk.routes(pool.clone())))
        .merge(library::api::routes(agent_token))
        .route("/api/{*rest}", any(not_found))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(middleware::from_fn_with_state(min_build, require_build))
        .with_state(pool);
    let app = match static_dir.filter(|dir| dir.is_dir()) {
        Some(dir) => {
            let index = ServeFile::new(dir.join("index.html"));
            api.fallback_service(ServeDir::new(dir).fallback(index))
                .layer(middleware::from_fn(cache_headers))
        }
        None => api.fallback(not_found),
    };
    app.layer(CompressionLayer::new().gzip(true).br(true))
}

/// Refuses sync pushes from a client whose build is missing, unreadable or older than the
/// minimum (426), before the body is read, so a stale client can never overwrite newer data.
async fn require_build(State(min): State<u64>, request: Request, next: Next) -> Response {
    let path = request.uri().path();
    let write =
        request.method() == Method::POST && (path == "/api/sync" || path == "/api/clickup/sync");
    let build = request
        .headers()
        .get(BUILD_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|text| text.trim().parse::<u64>().ok());
    if write && min > 0 && build.is_none_or(|build| build < min) {
        return (
            StatusCode::UPGRADE_REQUIRED,
            Json(json!({"error": "update required: reload Block", "min_build": min})),
        )
            .into_response();
    }
    next.run(request).await
}

/// Hashed bundles are immutable; everything else (the shell, the service worker, the manifest)
/// must revalidate so a deploy shows on the next load.
async fn cache_headers(request: Request, next: Next) -> Response {
    let immutable = request.uri().path().starts_with("/assets/");
    let api = request.uri().path().starts_with("/api/");
    let mut response = next.run(request).await;
    if !api && response.status().is_success() {
        let value = if immutable {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        };
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static(value));
    }
    response
}

#[derive(Deserialize)]
struct Open {
    #[serde(default)]
    at: String,
}

/// Leads back into the app, to the page `at` names. The app's own copy on the device never asks
/// the server for a page, so a sign-in in front of Block only shows for an address like this.
async fn open(Query(Open { at }): Query<Open>) -> Redirect {
    let safe = at.starts_with("#/") && at.chars().all(|c| c.is_ascii_graphic());
    Redirect::to(&format!("/{}", if safe { at.as_str() } else { "" }))
}

async fn not_found() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "not found".into())
}

async fn pull(
    State(pool): State<SqlitePool>,
    Query(params): Query<HashMap<String, String>>,
) -> Result<Json<Value>, ApiError> {
    let since = params
        .get("since")
        .and_then(|text| text.parse::<i64>().ok())
        .ok_or_else(|| {
            ApiError(
                StatusCode::BAD_REQUEST,
                "since must be an integer rev".into(),
            )
        })?;
    Ok(Json(sync::pull(&pool, since).await?))
}

#[derive(Deserialize)]
struct PushBody {
    changes: BTreeMap<String, Value>,
}

async fn push(State(pool): State<SqlitePool>, body: Bytes) -> Result<Json<Value>, ApiError> {
    let body: PushBody = serde_json::from_slice(&body)
        .map_err(|error| ApiError(StatusCode::BAD_REQUEST, format!("invalid body: {error}")))?;
    let (rev, db_id) = sync::push(&pool, body.changes).await?;
    Ok(Json(json!({"rev": rev, "db_id": db_id})))
}
