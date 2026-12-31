//! The picture a person gives themselves. The browser makes it small and square before it leaves
//! the device; here only its size and kind are checked. One from their Google account comes by way
//! of `login::google_picture`.

use axum::body::Bytes;
use axum::extract::rejection::BytesRejection;
use axum::extract::{Query, State};
use axum::http::{StatusCode, header};
use axum::response::IntoResponse;
use axum::{Extension, Json};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::login::{self, Current};
use crate::people::{self, People};
use crate::server::ApiError;

pub const MAX_BYTES: usize = 200 * 1024;

/// The type of a picture by its first bytes, whatever its sender calls it. An SVG can hold
/// scripts, so it is none.
fn kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}

/// Whether these bytes can be someone's picture.
pub fn is_picture(bytes: &[u8]) -> bool {
    bytes.len() <= MAX_BYTES && kind(bytes).is_some()
}

pub async fn set(
    State(people): State<People>,
    Extension(Current { person, .. }): Extension<Current>,
    body: Result<Bytes, BytesRejection>,
) -> Result<Json<Value>, ApiError> {
    let bytes = body.map_err(|error| match error.status() {
        StatusCode::PAYLOAD_TOO_LARGE => ApiError(error.status(), "too large".into()),
        status => ApiError(status, "unreadable".into()),
    })?;
    if kind(&bytes).is_none() {
        let error = "not a PNG, JPEG or WebP";
        return Err(ApiError(StatusCode::UNSUPPORTED_MEDIA_TYPE, error.into()));
    }
    let changed = people.set_picture(&person.id, Some(&bytes)).await?;
    Ok(Json(json!({"person": login::shown(&changed)})))
}

pub async fn remove(
    State(people): State<People>,
    Extension(Current { person, .. }): Extension<Current>,
) -> Result<Json<Value>, ApiError> {
    let changed = people.set_picture(&person.id, None).await?;
    Ok(Json(json!({"person": login::shown(&changed)})))
}

#[derive(Deserialize)]
pub struct Version {
    /// The hash of the picture: an address always gives the same one, so it can be kept for good.
    #[serde(default)]
    v: String,
}

/// The picture of the person in the address (see `login::picture_guard`).
pub async fn show(
    Extension(Current { pool, person }): Extension<Current>,
    Query(Version { v }): Query<Version>,
) -> Result<impl IntoResponse, ApiError> {
    let picture = people::picture(&pool, &person.id, &v).await?;
    let found = picture.and_then(|bytes| Some((kind(&bytes)?, bytes)));
    let (kind, bytes) = found.ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "not found".into()))?;
    let headers = [
        (header::CONTENT_TYPE, kind),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (
            header::CACHE_CONTROL,
            "private, max-age=31536000, immutable",
        ),
    ];
    Ok((headers, bytes))
}
