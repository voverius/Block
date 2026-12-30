//! `/api/agent`: the way in for agents. The guide it answers with is `docs/agents.md`.

use axum::extract::{Query, Request, State};
use axum::http::{StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::SqlitePool;

use super::files::{Books, Film};
use super::{Facts, Options, Search};
use crate::push::now_ms;
use crate::server::ApiError;

const GUIDE: &str = include_str!("../../docs/agents.md");

/// The routes. With a `token`, every request needs `Authorization: Bearer <token>`.
pub fn routes(token: Option<String>) -> Router<SqlitePool> {
    let token = token.map(|t| t.trim().to_string());
    let token = token.filter(|t| !t.is_empty());
    Router::new()
        .route("/api/agent", get(guide))
        .route("/api/agent/library", get(overview))
        .route("/api/agent/library/titles", get(titles))
        .route("/api/agent/library/books", put(books))
        .route("/api/agent/library/films", put(films))
        .route("/api/agent/library/facts", patch(facts))
        .route("/api/agent/library/alert", post(alert))
        .route_layer(middleware::from_fn_with_state(token, require_token))
}

async fn require_token(
    State(token): State<Option<String>>,
    request: Request,
    next: Next,
) -> Response {
    let sent = request.headers().get(header::AUTHORIZATION);
    let sent = sent
        .and_then(|value| value.to_str().ok())
        .and_then(|text| text.strip_prefix("Bearer "));
    let allowed = match &token {
        None => true,
        Some(token) => sent.is_some_and(|sent| same_secret(sent, token)),
    };
    if !allowed {
        let error = json!({"error": "send Authorization: Bearer <BLOCK_AGENT_TOKEN>"});
        return (StatusCode::UNAUTHORIZED, Json(error)).into_response();
    }
    next.run(request).await
}

/// Compares every byte, so the time it takes does not tell how much of a guess was right.
fn same_secret(sent: &str, token: &str) -> bool {
    let pairs = sent.bytes().zip(token.bytes());
    sent.len() == token.len() && pairs.fold(0, |diff, (a, b)| diff | (a ^ b)) == 0
}

async fn guide() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/markdown; charset=utf-8")],
        GUIDE,
    )
}

type Answer = Result<Json<Value>, ApiError>;

async fn overview(State(pool): State<SqlitePool>) -> Answer {
    Ok(Json(super::overview(&pool).await?))
}

async fn titles(State(pool): State<SqlitePool>, Query(search): Query<Search>) -> Answer {
    Ok(Json(super::search(&pool, search).await?))
}

async fn books(
    State(pool): State<SqlitePool>,
    Query(options): Query<Options>,
    Json(file): Json<Books>,
) -> Answer {
    let report = super::put_books(&pool, file, options, now_ms()).await?;
    Ok(Json(json!(report)))
}

async fn films(
    State(pool): State<SqlitePool>,
    Query(options): Query<Options>,
    Json(file): Json<Vec<Film>>,
) -> Answer {
    let report = super::put_films(&pool, file, options, now_ms()).await?;
    Ok(Json(json!(report)))
}

#[derive(Deserialize)]
struct FactsBody {
    facts: Vec<Facts>,
}

async fn facts(State(pool): State<SqlitePool>, Json(body): Json<FactsBody>) -> Answer {
    let report = super::put_facts(&pool, body.facts, now_ms()).await?;
    Ok(Json(json!(report)))
}

#[derive(Deserialize)]
struct AlertBody {
    message: String,
}

async fn alert(State(pool): State<SqlitePool>, Json(body): Json<AlertBody>) -> Answer {
    let run = super::put_alert(&pool, body.message, now_ms()).await?;
    Ok(Json(json!(run)))
}
