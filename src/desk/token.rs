//! Keeps the agents' side of the Desk to those who know the token.

use axum::Json;
use axum::extract::{Request, State};
use axum::http::{StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde_json::json;

pub async fn require(State(token): State<String>, request: Request, next: Next) -> Response {
    let sent = request.headers().get(header::AUTHORIZATION);
    let sent = sent
        .and_then(|value| value.to_str().ok())
        .and_then(|text| text.strip_prefix("Bearer "));
    if sent.is_some_and(|sent| same_secret(sent, &token)) {
        return next.run(request).await;
    }
    let error = json!({"error": "send Authorization: Bearer <BLOCK_AGENT_TOKEN>"});
    (StatusCode::UNAUTHORIZED, Json(error)).into_response()
}

/// Compares every byte, so the time it takes does not tell how much of a guess was right.
fn same_secret(sent: &str, token: &str) -> bool {
    let pairs = sent.bytes().zip(token.bytes());
    sent.len() == token.len() && pairs.fold(0, |diff, (a, b)| diff | (a ^ b)) == 0
}
