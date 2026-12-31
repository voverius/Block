//! The browsers in which someone has signed in before. The mark opens nothing: it only gives
//! wrong passwords typed there a count of their own.

use axum::http::{HeaderMap, HeaderValue};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

use super::{DAY_MS, Refusal, SECURE, SESSION_DAYS, cookie, plain_cookie, random, read_cookie};
use crate::push::now_ms;

/// The mark's cookie beside the session cookie of this name.
fn cookie_name(session_cookie: &str) -> String {
    session_cookie.replace("session", "device")
}

fn token_hash(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

/// The hash of this browser's mark, if this person has signed in here before.
pub async fn known(
    pool: &SqlitePool,
    headers: &HeaderMap,
    person: &str,
) -> sqlx::Result<Option<Vec<u8>>> {
    let sessions = [
        Some(format!("{SECURE}block_session")),
        plain_cookie(headers),
    ];
    for session in sessions.into_iter().flatten() {
        let Some(token) = read_cookie(headers, &cookie_name(&session)) else {
            continue;
        };
        let found: Option<Vec<u8>> = sqlx::query_scalar(
            "SELECT token_hash FROM known_devices
             WHERE token_hash = ? AND person_id = ? AND seen_at > ?",
        )
        .bind(token_hash(token))
        .bind(person)
        .bind(now_ms() - SESSION_DAYS * DAY_MS)
        .fetch_optional(pool)
        .await?;
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(None)
}

/// Marks this browser as one of the person signed in here, and gives the cookie to set. Nothing
/// when it is already, unless the session was just renewed. Several people can share a browser.
pub async fn remember(
    pool: &SqlitePool,
    headers: &HeaderMap,
    session_cookie: &str,
    person: &str,
    renewed: bool,
) -> Result<Option<HeaderValue>, Refusal> {
    let known = known(pool, headers, person)
        .await
        .map_err(super::unreadable)?;
    if known.is_some() && !renewed {
        return Ok(None);
    }
    let name = cookie_name(session_cookie);
    let held = read_cookie(headers, &name).map(str::to_string);
    let now = now_ms();
    let stored = async {
        sqlx::query("DELETE FROM known_devices WHERE seen_at <= ?")
            .bind(now - SESSION_DAYS * DAY_MS)
            .execute(pool)
            .await?;
        // Only a mark given out here is kept, never one that someone else made up.
        let ours = match &held {
            Some(token) => {
                sqlx::query_scalar(
                    "SELECT EXISTS (SELECT 1 FROM known_devices WHERE token_hash = ?)",
                )
                .bind(token_hash(token))
                .fetch_one(pool)
                .await?
            }
            None => false,
        };
        Ok(held.filter(|_| ours))
    };
    let token = match stored.await.map_err(super::unreadable)? {
        Some(token) => token,
        None => random()?,
    };
    sqlx::query(
        "INSERT INTO known_devices (token_hash, person_id, seen_at) VALUES (?, ?, ?)
         ON CONFLICT (token_hash, person_id) DO UPDATE SET seen_at = excluded.seen_at",
    )
    .bind(token_hash(&token))
    .bind(person)
    .bind(now)
    .execute(pool)
    .await
    .map_err(super::unreadable)?;
    Ok(Some(cookie(&name, &token, SESSION_DAYS * 86_400)))
}
