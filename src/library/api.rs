//! `/api/agent`: the way in for agents. The guide it answers with is `docs/agents.md`.

use axum::extract::{Query, State};
use axum::http::header;
use axum::response::IntoResponse;
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::SqlitePool;

use super::files::{Books, Film};
use super::{Facts, Options, Search};
use crate::people::owner_id;
use crate::push::now_ms;
use crate::server::ApiError;

const GUIDE: &str = include_str!("../../docs/agents.md");

/// The routes. They work on the owner's rows; who may call them is for `server` to say.
pub fn routes() -> Router<SqlitePool> {
    Router::new()
        .route("/api/agent", get(guide))
        .route("/api/agent/library", get(overview))
        .route("/api/agent/library/titles", get(titles))
        .route("/api/agent/library/books", put(books))
        .route("/api/agent/library/films", put(films))
        .route("/api/agent/library/facts", patch(facts))
        .route("/api/agent/library/alert", post(alert))
}

async fn guide() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/markdown; charset=utf-8")],
        GUIDE,
    )
}

type Answer = Result<Json<Value>, ApiError>;

async fn overview(State(pool): State<SqlitePool>) -> Answer {
    let owner = owner_id(&pool).await?;
    Ok(Json(super::overview(&pool, &owner).await?))
}

async fn titles(State(pool): State<SqlitePool>, Query(search): Query<Search>) -> Answer {
    let owner = owner_id(&pool).await?;
    Ok(Json(super::search(&pool, &owner, search).await?))
}

async fn books(
    State(pool): State<SqlitePool>,
    Query(options): Query<Options>,
    Json(file): Json<Books>,
) -> Answer {
    let owner = owner_id(&pool).await?;
    let report = super::put_books(&pool, &owner, file, options, now_ms()).await?;
    Ok(Json(json!(report)))
}

async fn films(
    State(pool): State<SqlitePool>,
    Query(options): Query<Options>,
    Json(file): Json<Vec<Film>>,
) -> Answer {
    let owner = owner_id(&pool).await?;
    let report = super::put_films(&pool, &owner, file, options, now_ms()).await?;
    Ok(Json(json!(report)))
}

#[derive(Deserialize)]
struct FactsBody {
    facts: Vec<Facts>,
}

async fn facts(State(pool): State<SqlitePool>, Json(body): Json<FactsBody>) -> Answer {
    let owner = owner_id(&pool).await?;
    let report = super::put_facts(&pool, &owner, body.facts, now_ms()).await?;
    Ok(Json(json!(report)))
}

#[derive(Deserialize)]
struct AlertBody {
    message: String,
}

async fn alert(State(pool): State<SqlitePool>, Json(body): Json<AlertBody>) -> Answer {
    let owner = owner_id(&pool).await?;
    let run = super::put_alert(&pool, &owner, body.message, now_ms()).await?;
    Ok(Json(json!(run)))
}
