use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower_http::compression::CompressionLayer;
use tower_http::services::{ServeDir, ServeFile};

use crate::clickup_sync::{self, ClickupSync};
use crate::login::{self, Current, Login};
use crate::people::People;
use crate::push;
use crate::sync::{self, SyncError};

const MAX_BODY_BYTES: usize = 256 * 1024 * 1024;

pub struct ApiError(StatusCode, String);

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
/// Header naming the database a push is meant for (the `db_id` of an earlier pull).
pub const DB_HEADER: &str = "x-block-db";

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
    router_with_clickup(pool, static_dir, None)
}

/// `router` with the ClickUp sync endpoint configured (without it the endpoint answers 503).
pub fn router_with_clickup(
    pool: SqlitePool,
    static_dir: Option<PathBuf>,
    clickup: Option<ClickupSync>,
) -> Router {
    router_serve(People::solo(pool), static_dir, clickup, None)
}

/// What `block serve` runs: the people, ClickUp and Google sign-in as configured.
pub fn router_serve(
    people: People,
    static_dir: Option<PathBuf>,
    clickup: Option<ClickupSync>,
    login: Option<Login>,
) -> Router {
    let min = min_build(
        static_dir.as_deref(),
        std::env::var("BLOCK_MIN_BUILD").ok().as_deref(),
    );
    router_people(people, static_dir, min, clickup, login)
}

/// `router` with an explicit minimum web build for writes.
pub fn router_with(pool: SqlitePool, static_dir: Option<PathBuf>, min_build: u64) -> Router {
    router_full(pool, static_dir, min_build, None)
}

/// The minimum web build for writes and the ClickUp sync configuration, without login.
pub fn router_full(
    pool: SqlitePool,
    static_dir: Option<PathBuf>,
    min_build: u64,
    clickup: Option<ClickupSync>,
) -> Router {
    router_login(pool, static_dir, min_build, clickup, None)
}

/// `router_full` with sign-in, for an install with one unnamed owner.
pub fn router_login(
    pool: SqlitePool,
    static_dir: Option<PathBuf>,
    min_build: u64,
    clickup: Option<ClickupSync>,
    login: Option<Login>,
) -> Router {
    router_people(People::solo(pool), static_dir, min_build, clickup, login)
}

/// Everything explicit. Every data route works on the database of one person (see
/// `login::guard`). With `login`, the whole API needs a session, except at the listed home
/// addresses.
pub fn router_people(
    people: People,
    static_dir: Option<PathBuf>,
    min_build: u64,
    clickup: Option<ClickupSync>,
    login: Option<Login>,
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
        .route("/api/sync", get(pull).post(push))
        .route(
            "/api/clickup/sync",
            post(clickup_sync::handler).layer(Extension(clickup)),
        )
        .merge(push::routes())
        .merge(login::routes(login.clone()))
        .route("/api/{*rest}", any(not_found))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES));
    // The last layer runs first: an outdated client gets its 426 before the guard's 401.
    let api = api
        .layer(middleware::from_fn_with_state(
            (login, people.clone()),
            login::guard,
        ))
        .layer(middleware::from_fn_with_state(min_build, require_build))
        .with_state(people);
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

async fn not_found() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "not found".into())
}

async fn pull(
    Extension(Current { pool, .. }): Extension<Current>,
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

async fn push(
    Extension(Current { pool, .. }): Extension<Current>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, ApiError> {
    // The database the client believes it writes to; an unreadable header matches none.
    let expected = headers
        .get(DB_HEADER)
        .map(|value| value.to_str().unwrap_or_default());
    let body: PushBody = serde_json::from_slice(&body)
        .map_err(|error| ApiError(StatusCode::BAD_REQUEST, format!("invalid body: {error}")))?;
    let (rev, db_id) = sync::push(&pool, expected, body.changes).await?;
    Ok(Json(json!({"rev": rev, "db_id": db_id})))
}
