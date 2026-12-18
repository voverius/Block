use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower_http::compression::CompressionLayer;
use tower_http::services::{ServeDir, ServeFile};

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

/// The JSON API, plus the single-page app from `static_dir` when that directory exists.
pub fn router(pool: SqlitePool, static_dir: Option<PathBuf>) -> Router {
    let api = Router::new()
        .route("/api/health", get(health))
        .route("/api/sync", get(pull).post(push))
        .merge(push::routes())
        .route("/api/{*rest}", any(not_found))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(pool);
    let app = match static_dir.filter(|dir| dir.is_dir()) {
        Some(dir) => {
            let index = ServeFile::new(dir.join("index.html"));
            api.fallback_service(ServeDir::new(dir).fallback(index))
        }
        None => api.fallback(not_found),
    };
    app.layer(CompressionLayer::new().gzip(true).br(true))
}

async fn health() -> Json<Value> {
    Json(json!({"ok": true}))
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
    let rev = sync::push(&pool, body.changes).await?;
    Ok(Json(json!({"rev": rev})))
}
