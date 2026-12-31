//! The Desk: what the owner's coding agents are doing and what they need from the owner.
//!
//! The agents run on the owner's computer, which Block cannot reach. A sender there
//! (`deploy/desk-sender.py`) therefore makes every call: it sends the state, and waits in `/next`
//! for the owner's presses. All of it lives in memory only, so nothing agents say reaches the
//! database or a backup, and a restarted server has it again as soon as the sender calls. Only what
//! project threads report themselves (`threads`) is kept.

pub mod notify;
mod threads;
pub(crate) mod token;

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::extract::{FromRef, Path, Query, Request, State};
use axum::http::{StatusCode, header};
use axum::middleware::Next;
use axum::response::IntoResponse;
use axum::routing::{get, post, put};
use axum::{Extension, Json, Router, middleware};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tokio::sync::{Notify, oneshot};
use tokio::time::{Instant, sleep_until};

use crate::login::Current;
use crate::server::ApiError;

/// The page asks every 2 seconds, so without a question for this long nobody is looking.
const WATCHED: Duration = Duration::from_secs(10);
/// While someone looks a new state comes every 2 seconds. Later than this it is old.
const LATE: Duration = Duration::from_secs(10);
/// While nobody looks a state comes every 30 seconds. Later than this it is old.
const SILENT: Duration = Duration::from_secs(45);
/// The longest a sender may wait in `/next`.
const LONGEST_WAIT: u64 = 25;

#[derive(Clone)]
pub struct Desk(Arc<Shared>);

/// What the routes work with.
#[derive(Clone)]
struct Served {
    desk: Desk,
    pool: SqlitePool,
}

impl FromRef<Served> for Desk {
    fn from_ref(served: &Served) -> Self {
        served.desk.clone()
    }
}

impl FromRef<Served> for SqlitePool {
    fn from_ref(served: &Served) -> Self {
        served.pool.clone()
    }
}

struct Shared {
    token: String,
    /// How long a press may take to be answered by the owner's computer.
    answer_within: Duration,
    inner: Mutex<Inner>,
    /// Wakes the sender: a press waits, or someone started to look.
    wake: Notify,
}

#[derive(Default)]
struct Inner {
    state: Option<(Value, Instant)>,
    /// When the page was first and last asked for, over one unbroken look.
    looked: Option<(Instant, Instant)>,
    last_id: u64,
    waiting: VecDeque<Press>,
    /// Presses the sender has taken and not answered yet.
    taken: HashMap<u64, Press>,
}

struct Press {
    id: u64,
    body: Value,
    expires: Instant,
    answer: oneshot::Sender<Answer>,
}

#[derive(Deserialize)]
struct Answer {
    /// Why the press was refused; without it the press is saved.
    error: Option<String>,
}

impl Inner {
    fn watched(&self, now: Instant) -> bool {
        self.looked.is_some_and(|(_, last)| now - last < WATCHED)
    }

    fn look(&mut self, now: Instant) {
        let first = match self.looked {
            Some((first, last)) if now - last < WATCHED => first,
            _ => now,
        };
        self.looked = Some((first, now));
    }

    /// Whether the state is too old to trust. One sent before anyone looked gets time to renew.
    fn stale(&self, now: Instant) -> bool {
        let Some((_, at)) = self.state else {
            return true;
        };
        let looking = self.watched(now) && self.looked.is_some_and(|(first, _)| now - first > LATE);
        let age = now - at;
        age > SILENT || (looking && age > LATE)
    }

    fn drop_expired(&mut self, now: Instant) {
        self.waiting.retain(|press| press.expires > now);
        self.taken.retain(|_, press| press.expires > now);
    }
}

impl Desk {
    /// A desk whose sender must know `token`. `None` when that is empty: a desk without one would
    /// let anyone put words in the agents' mouths.
    pub fn new(token: Option<&str>, answer_within: Duration) -> Option<Self> {
        let token = Some(token?.trim()).filter(|t| !t.is_empty())?.to_string();
        Some(Self(Arc::new(Shared {
            token,
            answer_within,
            inner: Mutex::default(),
            wake: Notify::new(),
        })))
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// What the owner's page asks. Goes inside the login guard, which says who is asking.
    pub fn page_routes<S: Clone + Send + Sync + 'static>(&self, pool: SqlitePool) -> Router<S> {
        owners(
            Router::new()
                .route("/api/desk", get(read))
                .route("/api/desk/press", post(press)),
        )
        .with_state(self.served(pool))
    }

    /// The agents' side, closed by the token alone: an agent is no person and has no session.
    pub fn agent_routes<S: Clone + Send + Sync + 'static>(&self, pool: SqlitePool) -> Router<S> {
        Router::new()
            .route("/api/agent/desk", put(put_state).get(guide))
            .route("/api/agent/desk/threads/{id}", put(threads::put))
            .route("/api/agent/desk/next", get(next))
            .route("/api/agent/desk/presses/{id}", post(answer))
            .route_layer(middleware::from_fn_with_state(
                self.0.token.clone(),
                token::require,
            ))
            .with_state(self.served(pool))
    }

    fn served(&self, pool: SqlitePool) -> Served {
        let desk = self.clone();
        Served { desk, pool }
    }
}

/// Refuses everyone but the owner, whose work the Desk shows.
pub(crate) fn owners<S: Clone + Send + Sync + 'static>(routes: Router<S>) -> Router<S> {
    routes.route_layer(middleware::from_fn(
        async |Extension(current): Extension<Current>, request: Request, next: Next| {
            if current.person.owner {
                next.run(request).await
            } else {
                ApiError(StatusCode::FORBIDDEN, "owner".into()).into_response()
            }
        },
    ))
}

/// How agents use the routes above.
async fn guide() -> impl IntoResponse {
    let kind = "text/markdown; charset=utf-8";
    ([(header::CONTENT_TYPE, kind)], include_str!("guide.md"))
}

/// Without a desk the page's question still has an answer, so the app shows no Desk.
pub fn off<S: Clone + Send + Sync + 'static>() -> Router<S> {
    let answer = || async { Json(json!({"on": false})) };
    owners(Router::new().route("/api/desk", get(answer)))
}

#[derive(Deserialize)]
struct ReadQuery {
    /// The page is open, so the state has to be fresh. Without it a glance is enough.
    #[serde(default)]
    watch: bool,
}

async fn read(
    State(desk): State<Desk>,
    State(pool): State<SqlitePool>,
    Query(query): Query<ReadQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let threads = threads::all(&pool).await?;
    let now = Instant::now();
    let mut inner = desk.lock();
    if query.watch {
        let before = inner.watched(now);
        inner.look(now);
        if !before {
            desk.0.wake.notify_waiters();
        }
    }
    let age = inner.state.as_ref().map(|(_, at)| (now - *at).as_millis());
    let state = inner.state.as_ref().map(|(state, _)| state);
    let body = json!({"on": true, "stale": inner.stale(now), "age_ms": age, "state": state,
        "threads": threads});
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(body)))
}

/// Hands the press to the owner's computer and gives its answer, so the page never says saved
/// before it is.
async fn press(State(desk): State<Desk>, Json(body): Json<Value>) -> Result<Json<Value>, ApiError> {
    if !body.is_object() {
        return Err(ApiError(StatusCode::BAD_REQUEST, "bad press".into()));
    }
    let (answer, answered) = oneshot::channel();
    let expires = Instant::now() + desk.0.answer_within;
    let id = {
        let mut inner = desk.lock();
        inner.drop_expired(Instant::now());
        inner.last_id += 1;
        let id = inner.last_id;
        inner.waiting.push_back(Press {
            id,
            body,
            expires,
            answer,
        });
        id
    };
    desk.0.wake.notify_waiters();
    let failed = |error: &str| ApiError(StatusCode::SERVICE_UNAVAILABLE, error.into());
    match tokio::time::timeout_at(expires, answered).await {
        Ok(Ok(Answer { error: None })) => Ok(Json(json!({"ok": true}))),
        Ok(Ok(Answer { error: Some(error) })) => Err(ApiError(StatusCode::CONFLICT, error)),
        _ => {
            let mut inner = desk.lock();
            let never_left = inner.waiting.iter().any(|press| press.id == id);
            inner.waiting.retain(|press| press.id != id);
            inner.taken.remove(&id);
            // Taken without an answer may still have been saved; the next state tells.
            Err(failed(if never_left { "away" } else { "unknown" }))
        }
    }
}

async fn put_state(
    State(desk): State<Desk>,
    Json(state): Json<Value>,
) -> Result<StatusCode, ApiError> {
    if !state["asks"].is_array() || !state["agents"].is_array() {
        let error = "send {\"asks\": [...], \"agents\": [...]}";
        return Err(ApiError(StatusCode::BAD_REQUEST, error.into()));
    }
    desk.lock().state = Some((state, Instant::now()));
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct NextQuery {
    /// What the sender believes, so that a change answers at once.
    #[serde(default)]
    watched: bool,
    #[serde(default)]
    wait: u64,
}

/// Answers as soon as there is a press or someone starts or stops looking, else after `wait`.
async fn next(State(desk): State<Desk>, Query(query): Query<NextQuery>) -> Json<Value> {
    let until = Instant::now() + Duration::from_secs(query.wait.min(LONGEST_WAIT));
    loop {
        let woken = desk.0.wake.notified();
        tokio::pin!(woken);
        // Listens before looking, so nothing that happens in between is missed.
        woken.as_mut().enable();
        let look_ends = {
            let now = Instant::now();
            let mut inner = desk.lock();
            inner.drop_expired(now);
            let watched = inner.watched(now);
            if !inner.waiting.is_empty() || watched != query.watched || now >= until {
                let mut presses = Vec::new();
                while let Some(press) = inner.waiting.pop_front() {
                    presses.push(json!({"id": press.id, "body": press.body}));
                    inner.taken.insert(press.id, press);
                }
                return Json(json!({"watched": watched, "presses": presses}));
            }
            inner
                .looked
                .filter(|_| watched)
                .map(|(_, last)| last + WATCHED)
        };
        let sleep = sleep_until(look_ends.map_or(until, |end| end.min(until)));
        tokio::select! {
            () = woken => {}
            () = sleep => {}
        }
    }
}

async fn answer(
    State(desk): State<Desk>,
    Path(id): Path<u64>,
    Json(answer): Json<Answer>,
) -> Result<StatusCode, ApiError> {
    let press = desk.lock().taken.remove(&id);
    let gone = || ApiError(StatusCode::NOT_FOUND, "no such press".into());
    // The page may have been left meanwhile, which changes nothing.
    let _ = press.ok_or_else(gone)?.answer.send(answer);
    Ok(StatusCode::NO_CONTENT)
}
