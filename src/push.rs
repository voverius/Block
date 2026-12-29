//! Web Push: a VAPID key persisted in the database, browser subscriptions, and a scheduler that
//! pushes due reminders (read from the synced `reminders` table) even when the app is closed.

use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use base64ct::{Base64UrlUnpadded, Encoding};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{Row, SqlitePool};
use web_push_native::jwt_simple::algorithms::{ECDSAP256PublicKeyLike, ES256KeyPair};
use web_push_native::p256::PublicKey;
use web_push_native::{Auth, WebPushBuilder};

/// Reminders overdue by more than this are not pushed any more.
const MAX_LATE_MS: i64 = 7 * 86_400_000;
const TTL: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Subscription {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SendError {
    /// The push service says the subscription no longer exists.
    Gone,
    /// Anything else; the reminder is retried on the next tick.
    Failed(String),
}

pub trait Sender {
    fn send(
        &self,
        subscription: &Subscription,
        payload: &str,
    ) -> impl Future<Output = Result<(), SendError>> + Send;
}

#[derive(Debug)]
pub struct Due {
    pub id: String,
    pub item_id: Option<String>,
    pub title: String,
}

// --- VAPID key -----------------------------------------------------------------------------

/// The server's VAPID key pair, generated on first use and kept in the database.
pub async fn vapid(pool: &SqlitePool, now: i64) -> anyhow::Result<(ES256KeyPair, String)> {
    let fresh = ES256KeyPair::generate();
    let private = Base64UrlUnpadded::encode_string(&fresh.to_bytes());
    let public =
        Base64UrlUnpadded::encode_string(&fresh.public_key().public_key().to_bytes_uncompressed());
    sqlx::query(
        "INSERT OR IGNORE INTO push_vapid (id, private_key, public_key, created_at)
         VALUES (1, ?, ?, ?)",
    )
    .bind(private)
    .bind(public)
    .bind(now)
    .execute(pool)
    .await?;
    let row = sqlx::query("SELECT private_key, public_key FROM push_vapid WHERE id = 1")
        .fetch_one(pool)
        .await?;
    let private: String = row.get("private_key");
    let pair = ES256KeyPair::from_bytes(&Base64UrlUnpadded::decode_vec(&private)?)?;
    Ok((pair, row.get("public_key")))
}

// --- Subscriptions -------------------------------------------------------------------------

pub async fn save_subscription(
    pool: &SqlitePool,
    sub: &Subscription,
    now: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth",
    )
    .bind(&sub.endpoint)
    .bind(&sub.p256dh)
    .bind(&sub.auth)
    .bind(now)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn delete_subscription(pool: &SqlitePool, endpoint: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM push_subscriptions WHERE endpoint = ?")
        .bind(endpoint)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn subscriptions(pool: &SqlitePool) -> Result<Vec<Subscription>, sqlx::Error> {
    let rows = sqlx::query("SELECT endpoint, p256dh, auth FROM push_subscriptions ORDER BY rowid")
        .fetch_all(pool)
        .await?;
    Ok(rows
        .iter()
        .map(|row| Subscription {
            endpoint: row.get("endpoint"),
            p256dh: row.get("p256dh"),
            auth: row.get("auth"),
        })
        .collect())
}

// --- Scheduler -----------------------------------------------------------------------------

/// Reminders whose trigger time has passed (at most a week ago) and that nobody showed yet.
pub async fn due(pool: &SqlitePool, now: i64) -> Result<Vec<Due>, sqlx::Error> {
    let rows = sqlx::query(
        "SELECT id, item_id, title, name FROM (
             SELECT r.id, r.item_id, r.title, i.name,
                    CASE r.kind WHEN 'at' THEN r.at_ms
                                WHEN 'before_start' THEN i.start_at - r.offset_ms
                                ELSE i.due_at - r.offset_ms END AS t
             FROM reminders r
             LEFT JOIN items i ON i.id = r.item_id AND i.deleted_at IS NULL
             WHERE r.deleted_at IS NULL AND r.fired_at IS NULL
               AND (r.item_id IS NULL OR i.id IS NOT NULL)
         ) WHERE t IS NOT NULL AND t <= ?1 AND t > ?1 - ?2
         ORDER BY t",
    )
    .bind(now)
    .bind(MAX_LATE_MS)
    .fetch_all(pool)
    .await?;
    Ok(rows
        .iter()
        .map(|row| {
            let title: String = row.get("title");
            let name: Option<String> = row.get("name");
            Due {
                id: row.get("id"),
                item_id: row.get("item_id"),
                title: if !title.is_empty() {
                    title
                } else {
                    name.unwrap_or_else(|| "Reminder".into())
                },
            }
        })
        .collect())
}

/// Pushes every due reminder to every subscription and marks it fired (which syncs to the
/// clients, so they do not notify again). With no subscription nothing is marked: the open app
/// shows its own notification. Returns how many reminders were marked fired.
pub async fn tick<S: Sender>(pool: &SqlitePool, sender: &S, now: i64) -> anyhow::Result<usize> {
    let due = due(pool, now).await?;
    let mut subs = subscriptions(pool).await?;
    if due.is_empty() || subs.is_empty() {
        return Ok(0);
    }
    let mut fired = 0;
    for reminder in due {
        let payload = json!({
            "title": reminder.title,
            "url": reminder.item_id.as_ref().map_or_else(|| "/".into(), |id| format!("/?task={id}")),
            "tag": reminder.id,
        })
        .to_string();
        let mut delivered = false;
        let mut dead = Vec::new();
        for sub in &subs {
            match sender.send(sub, &payload).await {
                Ok(()) => delivered = true,
                Err(SendError::Gone) => dead.push(sub.endpoint.clone()),
                Err(SendError::Failed(error)) => {
                    tracing::warn!("push to {} failed: {error}", sub.endpoint);
                }
            }
        }
        for endpoint in &dead {
            delete_subscription(pool, endpoint).await?;
        }
        subs.retain(|sub| !dead.contains(&sub.endpoint));
        if delivered {
            sqlx::query("UPDATE reminders SET fired_at = ?1, updated_at = ?1 WHERE id = ?2")
                .bind(now)
                .bind(&reminder.id)
                .execute(pool)
                .await?;
            fired += 1;
        }
        if subs.is_empty() {
            break;
        }
    }
    Ok(fired)
}

/// Runs `tick` forever, every `every`.
pub async fn run<S: Sender>(pool: SqlitePool, sender: S, every: Duration) {
    let mut timer = tokio::time::interval(every);
    loop {
        timer.tick().await;
        match tick(&pool, &sender, now_ms()).await {
            Ok(0) => {}
            Ok(count) => tracing::info!("pushed {count} reminders"),
            Err(error) => tracing::error!("push tick failed: {error}"),
        }
    }
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

// --- Real sender ---------------------------------------------------------------------------

pub struct WebPushSender {
    client: reqwest::Client,
    key: ES256KeyPair,
    subject: String,
}

impl WebPushSender {
    pub fn new(key: ES256KeyPair, subject: String) -> Self {
        Self {
            client: reqwest::Client::new(),
            key,
            subject,
        }
    }
}

impl Sender for WebPushSender {
    async fn send(&self, sub: &Subscription, payload: &str) -> Result<(), SendError> {
        let bad = |what: &str| {
            tracing::warn!("dropping unusable subscription {}: {what}", sub.endpoint);
            SendError::Gone
        };
        let endpoint = sub.endpoint.parse().map_err(|_| bad("endpoint"))?;
        let public = Base64UrlUnpadded::decode_vec(&sub.p256dh)
            .ok()
            .and_then(|bytes| PublicKey::from_sec1_bytes(&bytes).ok())
            .ok_or_else(|| bad("p256dh"))?;
        let auth: Auth = Base64UrlUnpadded::decode_vec(&sub.auth)
            .ok()
            .and_then(|bytes| bytes.try_into().ok())
            .ok_or_else(|| bad("auth"))?;
        let request = WebPushBuilder::new(endpoint, public, auth)
            .with_valid_duration(TTL)
            .with_vapid(&self.key, &self.subject)
            .build(payload)
            .map_err(|error| SendError::Failed(error.to_string()))?;
        let request = reqwest::Request::try_from(request)
            .map_err(|error| SendError::Failed(error.to_string()))?;
        let response = self
            .client
            .execute(request)
            .await
            .map_err(|error| SendError::Failed(error.to_string()))?;
        match response.status() {
            status if status.is_success() => Ok(()),
            StatusCode::NOT_FOUND | StatusCode::GONE => Err(SendError::Gone),
            status => Err(SendError::Failed(format!("push service answered {status}"))),
        }
    }
}

// --- HTTP API ------------------------------------------------------------------------------

pub fn routes() -> Router<SqlitePool> {
    Router::new()
        .route("/api/push/key", get(key))
        .route("/api/push/subscribe", post(subscribe))
        .route("/api/push/unsubscribe", post(unsubscribe))
}

fn internal(error: impl std::fmt::Display) -> (StatusCode, Json<Value>) {
    tracing::error!("push api: {error}");
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({"error": "internal error"})),
    )
}

fn bad_request(message: &str) -> (StatusCode, Json<Value>) {
    (StatusCode::BAD_REQUEST, Json(json!({"error": message})))
}

async fn key(State(pool): State<SqlitePool>) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let (_, public) = vapid(&pool, now_ms()).await.map_err(internal)?;
    Ok(Json(json!({"key": public})))
}

#[derive(Deserialize)]
struct Keys {
    p256dh: String,
    auth: String,
}

#[derive(Deserialize)]
struct SubscribeBody {
    endpoint: String,
    keys: Keys,
}

async fn subscribe(
    State(pool): State<SqlitePool>,
    body: Result<Json<SubscribeBody>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let Json(body) = body.map_err(|_| bad_request("endpoint and keys are required"))?;
    if !body.endpoint.starts_with("https://")
        || body.keys.p256dh.is_empty()
        || body.keys.auth.is_empty()
    {
        return Err(bad_request("a https endpoint and both keys are required"));
    }
    let sub = Subscription {
        endpoint: body.endpoint,
        p256dh: body.keys.p256dh,
        auth: body.keys.auth,
    };
    save_subscription(&pool, &sub, now_ms())
        .await
        .map_err(internal)?;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct UnsubscribeBody {
    endpoint: String,
}

async fn unsubscribe(
    State(pool): State<SqlitePool>,
    body: Result<Json<UnsubscribeBody>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let Json(body) = body.map_err(|_| bad_request("endpoint is required"))?;
    delete_subscription(&pool, &body.endpoint)
        .await
        .map_err(internal)?;
    Ok(Json(json!({"ok": true})))
}
