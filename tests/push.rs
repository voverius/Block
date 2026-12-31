use std::sync::Mutex;
use std::time::Duration;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use block::desk::Desk;
use block::desk::notify::Notifier;
use block::push::{self, SendError, Sender, Subscription};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower::ServiceExt;

const NOW: i64 = 1_797_552_000_000;
const MIN: i64 = 60_000;

mod common;

async fn pool() -> (SqlitePool, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    sqlx::query(
        "INSERT INTO containers (person_id, id, name, created_at, updated_at) \
         VALUES ((SELECT id FROM people), 'c', 'C', 1, 1)",
    )
    .execute(&pool)
    .await
    .unwrap();
    (pool, dir)
}

async fn item(pool: &SqlitePool, id: &str, start: Option<i64>, due: Option<i64>) {
    sqlx::query(
        "INSERT INTO items (person_id, id, container_id, name, start_at, due_at, created_at, \
         updated_at)
         VALUES ((SELECT id FROM people), ?, 'c', ?, ?, ?, 1, 1)",
    )
    .bind(id)
    .bind(format!("Task {id}"))
    .bind(start)
    .bind(due)
    .execute(pool)
    .await
    .unwrap();
}

async fn reminder(
    pool: &SqlitePool,
    id: &str,
    item: Option<&str>,
    kind: &str,
    at: Option<i64>,
    off: i64,
) {
    sqlx::query(
        "INSERT INTO reminders (person_id, id, item_id, title, kind, at_ms, offset_ms, \
         created_at, updated_at)
         VALUES ((SELECT id FROM people), ?, ?, '', ?, ?, ?, 1, 1)",
    )
    .bind(id)
    .bind(item)
    .bind(kind)
    .bind(at)
    .bind(off)
    .execute(pool)
    .await
    .unwrap();
}

async fn subscribe(pool: &SqlitePool, endpoint: &str) {
    push::save_subscription(
        pool,
        &common::owner(pool).await,
        &Subscription {
            endpoint: endpoint.into(),
            p256dh: "k".into(),
            auth: "a".into(),
        },
        NOW,
    )
    .await
    .unwrap();
}

async fn fired(pool: &SqlitePool, id: &str) -> Option<i64> {
    sqlx::query_scalar("SELECT fired_at FROM reminders WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[derive(Default)]
struct Fake {
    sent: Mutex<Vec<(String, Value)>>,
    answers: Mutex<Vec<(String, SendError)>>,
}

impl Fake {
    fn failing(endpoint: &str, error: SendError) -> Self {
        Self {
            answers: Mutex::new(vec![(endpoint.into(), error)]),
            ..Self::default()
        }
    }
}

impl Sender for Fake {
    fn send(
        &self,
        subscription: &Subscription,
        payload: &str,
    ) -> impl Future<Output = Result<(), SendError>> + Send {
        let mut answers = self.answers.lock().unwrap();
        let result = match answers
            .iter()
            .position(|(e, _)| *e == subscription.endpoint)
        {
            Some(i) => Err(answers.remove(i).1),
            None => {
                self.sent.lock().unwrap().push((
                    subscription.endpoint.clone(),
                    serde_json::from_str(payload).unwrap(),
                ));
                Ok(())
            }
        };
        async move { result }
    }
}

#[tokio::test]
async fn selects_absolute_and_relative_reminders_that_are_due() {
    let (pool, _dir) = pool().await;
    item(&pool, "a", Some(NOW + 10 * MIN), Some(NOW + 60 * MIN)).await;
    reminder(&pool, "abs", None, "at", Some(NOW - MIN), 0).await;
    reminder(&pool, "later", None, "at", Some(NOW + MIN), 0).await;
    reminder(&pool, "bs", Some("a"), "before_start", None, 10 * MIN).await;
    reminder(&pool, "bs_early", Some("a"), "before_start", None, 5 * MIN).await;
    reminder(&pool, "bd", Some("a"), "before_due", None, 60 * MIN).await;
    reminder(&pool, "bd_early", Some("a"), "before_due", None, 15 * MIN).await;
    let mut ids: Vec<String> = push::due(&pool, &common::owner(&pool).await, NOW)
        .await
        .unwrap()
        .into_iter()
        .map(|d| d.id)
        .collect();
    ids.sort();
    assert_eq!(ids, ["abs", "bd", "bs"]);
}

#[tokio::test]
async fn skips_fired_deleted_stale_and_orphaned_reminders() {
    let (pool, _dir) = pool().await;
    item(&pool, "a", Some(NOW), None).await;
    item(&pool, "gone", Some(NOW), None).await;
    sqlx::query("UPDATE items SET deleted_at = 1 WHERE id = 'gone'")
        .execute(&pool)
        .await
        .unwrap();
    reminder(&pool, "done", None, "at", Some(NOW - MIN), 0).await;
    sqlx::query("UPDATE reminders SET fired_at = 5 WHERE id = 'done'")
        .execute(&pool)
        .await
        .unwrap();
    reminder(&pool, "del", None, "at", Some(NOW - MIN), 0).await;
    sqlx::query("UPDATE reminders SET deleted_at = 5 WHERE id = 'del'")
        .execute(&pool)
        .await
        .unwrap();
    reminder(&pool, "stale", None, "at", Some(NOW - 8 * 86_400_000), 0).await;
    reminder(&pool, "dead_task", Some("gone"), "before_start", None, 0).await;
    reminder(&pool, "no_date", Some("a"), "before_due", None, 0).await;
    assert!(
        push::due(&pool, &common::owner(&pool).await, NOW)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn tick_pushes_to_every_subscription_and_marks_fired() {
    let (pool, _dir) = pool().await;
    item(&pool, "a", Some(NOW), None).await;
    reminder(&pool, "r", Some("a"), "before_start", None, 0).await;
    subscribe(&pool, "https://push/1").await;
    subscribe(&pool, "https://push/2").await;
    let fake = Fake::default();
    assert_eq!(
        push::tick(&pool, &fake, &common::owner(&pool).await, NOW)
            .await
            .unwrap(),
        1
    );
    {
        let sent = fake.sent.lock().unwrap();
        assert_eq!(sent.len(), 2);
        assert_eq!(sent[0].1["title"], "Task a");
        assert_eq!(sent[0].1["url"], "/?task=a");
        assert_eq!(sent[0].1["tag"], "r");
    }
    assert_eq!(fired(&pool, "r").await, Some(NOW));
    assert_eq!(
        push::tick(&pool, &fake, &common::owner(&pool).await, NOW + MIN)
            .await
            .unwrap(),
        0
    );
    assert_eq!(fake.sent.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn a_firing_is_synced_to_clients_through_a_new_rev() {
    let (pool, _dir) = pool().await;
    reminder(&pool, "r", None, "at", Some(NOW), 0).await;
    let before: i64 = sqlx::query_scalar("SELECT rev FROM reminders WHERE id = 'r'")
        .fetch_one(&pool)
        .await
        .unwrap();
    subscribe(&pool, "https://push/1").await;
    push::tick(&pool, &Fake::default(), &common::owner(&pool).await, NOW)
        .await
        .unwrap();
    let after: i64 = sqlx::query_scalar("SELECT rev FROM reminders WHERE id = 'r'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(after > before);
}

#[tokio::test]
async fn without_subscriptions_nothing_is_marked_so_the_app_can_notify() {
    let (pool, _dir) = pool().await;
    reminder(&pool, "r", None, "at", Some(NOW), 0).await;
    let fake = Fake::default();
    assert_eq!(
        push::tick(&pool, &fake, &common::owner(&pool).await, NOW)
            .await
            .unwrap(),
        0
    );
    assert_eq!(fired(&pool, "r").await, None);
}

#[tokio::test]
async fn gone_subscriptions_are_removed_and_failures_are_retried() {
    let (pool, _dir) = pool().await;
    reminder(&pool, "r", None, "at", Some(NOW), 0).await;
    subscribe(&pool, "https://push/dead").await;
    let fake = Fake::failing("https://push/dead", SendError::Gone);
    assert_eq!(
        push::tick(&pool, &fake, &common::owner(&pool).await, NOW)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        push::subscriptions(&pool, &common::owner(&pool).await)
            .await
            .unwrap()
            .len(),
        0
    );
    assert_eq!(fired(&pool, "r").await, None);

    subscribe(&pool, "https://push/flaky").await;
    let fake = Fake::failing("https://push/flaky", SendError::Failed("503".into()));
    assert_eq!(
        push::tick(&pool, &fake, &common::owner(&pool).await, NOW)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        push::subscriptions(&pool, &common::owner(&pool).await)
            .await
            .unwrap()
            .len(),
        1
    );
    assert_eq!(fired(&pool, "r").await, None);
    assert_eq!(
        push::tick(&pool, &fake, &common::owner(&pool).await, NOW + MIN)
            .await
            .unwrap(),
        1
    );
    assert_eq!(fired(&pool, "r").await, Some(NOW + MIN));
}

#[tokio::test]
async fn one_working_subscription_is_enough_to_mark_fired() {
    let (pool, _dir) = pool().await;
    reminder(&pool, "r", None, "at", Some(NOW), 0).await;
    subscribe(&pool, "https://push/dead").await;
    subscribe(&pool, "https://push/ok").await;
    let fake = Fake::failing("https://push/dead", SendError::Gone);
    assert_eq!(
        push::tick(&pool, &fake, &common::owner(&pool).await, NOW)
            .await
            .unwrap(),
        1
    );
    assert_eq!(
        push::subscriptions(&pool, &common::owner(&pool).await)
            .await
            .unwrap()
            .len(),
        1
    );
}

#[tokio::test]
async fn a_question_on_the_desk_is_told_once_and_taken_back_when_answered() {
    let (pool, _dir) = pool().await;
    let desk = Desk::new(Some("t"), Duration::from_secs(1)).unwrap();
    let router = block::server::router_full(pool.clone(), None, 0, None, Some(desk.clone()), None);
    let put = async |path: &str, body: Value| {
        let request = Request::put(format!("/api/agent/desk{path}"))
            .header("authorization", "Bearer t")
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()));
        let answer = router.clone().oneshot(request.unwrap()).await.unwrap();
        assert_eq!(answer.status(), StatusCode::NO_CONTENT);
    };
    let ask = |status: &str| {
        json!({"agents": [], "asks": [{"id": "D-1", "topic": "Colour", "question": "Red?",
            "since": "2026-03-10T12:00:00Z", "status": status, "decision": null}]})
    };
    let thread =
        json!({"project": "App", "title": "Beds", "state": "blocked", "question": "Which?"});
    put("", ask("queued")).await;
    let fake = Fake::default();
    let mut notifier = Notifier::default();
    let sent = async |notifier: &mut Notifier| {
        notifier.look(&desk, &pool, &fake).await.unwrap();
        std::mem::take(&mut *fake.sent.lock().unwrap())
            .into_iter()
            .map(|(_, message)| message)
            .collect::<Vec<Value>>()
    };

    // Nobody to tell yet, so it is kept for the first device.
    assert_eq!(sent(&mut notifier).await.len(), 0);
    assert_eq!(sent(&mut notifier).await.len(), 0);
    // Someone else's browser is not told either.
    let everyone = block::people::People::new(pool.clone(), None);
    let owner = common::owner(&pool).await;
    everyone.change(&owner, Some("Alex"), None).await.unwrap();
    let sam = everyone.add("Sam", None, None).await.unwrap();
    let theirs = Subscription {
        endpoint: "https://push/sam".into(),
        p256dh: "k".into(),
        auth: "a".into(),
    };
    push::save_subscription(&pool, &sam, &theirs, NOW)
        .await
        .unwrap();
    assert_eq!(sent(&mut notifier).await.len(), 0);
    subscribe(&pool, "https://push/phone").await;
    let told = json!({"title": "Colour", "body": "Red?", "url": "/#/desk/D-1",
        "tag": "desk-D-1", "desk": ["desk-D-1"]});
    assert_eq!(sent(&mut notifier).await, [told]);
    assert_eq!(sent(&mut notifier).await.len(), 0);
    // A restarted server knows what it told.
    let mut notifier = Notifier::default();
    put("/threads/t", thread).await;
    assert_eq!(sent(&mut notifier).await.len(), 0);
    let second = sent(&mut notifier).await;
    assert_eq!(second[0]["tag"], "desk-thread-t");
    assert_eq!(second[0]["desk"], json!(["desk-D-1", "desk-thread-t"]));

    put("", ask("settled")).await;
    assert_eq!(
        sent(&mut notifier).await,
        [json!({"desk": ["desk-thread-t"]})]
    );
    put(
        "/threads/t",
        json!({"project": "App", "title": "Beds", "state": "working"}),
    )
    .await;
    assert_eq!(sent(&mut notifier).await, [json!({"desk": []})]);
    assert_eq!(sent(&mut notifier).await.len(), 0);
}

async fn call(pool: &SqlitePool, request: Request<Body>) -> (StatusCode, Value) {
    let router = block::server::router(pool.clone(), None);
    let response = router.oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

fn post(uri: &str, body: Value) -> Request<Body> {
    Request::post(uri)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

#[tokio::test]
async fn the_vapid_key_is_generated_once_and_is_a_p256_point() {
    let (pool, _dir) = pool().await;
    let get = || Request::get("/api/push/key").body(Body::empty()).unwrap();
    let (status, first) = call(&pool, get()).await;
    assert_eq!(status, StatusCode::OK);
    let key = first["key"].as_str().unwrap();
    assert_eq!(key.len(), 87, "65 bytes, base64url without padding");
    assert!(key.starts_with('B'));
    let (_, second) = call(&pool, get()).await;
    assert_eq!(first, second);
}

#[tokio::test]
async fn subscribing_stores_and_replaces_by_endpoint() {
    let (pool, _dir) = pool().await;
    let body =
        |auth: &str| json!({"endpoint": "https://push/1", "keys": {"p256dh": "key", "auth": auth}});
    let (status, _) = call(&pool, post("/api/push/subscribe", body("one"))).await;
    assert_eq!(status, StatusCode::OK);
    call(&pool, post("/api/push/subscribe", body("two"))).await;
    let subs = push::subscriptions(&pool, &common::owner(&pool).await)
        .await
        .unwrap();
    assert_eq!(subs.len(), 1);
    assert_eq!(subs[0].auth, "two");
}

#[tokio::test]
async fn subscribing_rejects_incomplete_or_non_https_bodies() {
    let (pool, _dir) = pool().await;
    for bad in [
        json!({"endpoint": "https://push/1"}),
        json!({"endpoint": "", "keys": {"p256dh": "k", "auth": "a"}}),
        json!({"endpoint": "http://push/1", "keys": {"p256dh": "k", "auth": "a"}}),
    ] {
        let (status, _) = call(&pool, post("/api/push/subscribe", bad)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    assert!(
        push::subscriptions(&pool, &common::owner(&pool).await)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn unsubscribing_removes_the_endpoint() {
    let (pool, _dir) = pool().await;
    subscribe(&pool, "https://push/1").await;
    let (status, _) = call(
        &pool,
        post(
            "/api/push/unsubscribe",
            json!({"endpoint": "https://push/1"}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        push::subscriptions(&pool, &common::owner(&pool).await)
            .await
            .unwrap()
            .is_empty()
    );
}

mod real_sender {
    use super::*;
    use base64ct::{Base64UrlUnpadded, Encoding};
    use block::push::WebPushSender;
    use web_push_native::p256::elliptic_curve::{Generate, sec1::ToSec1Point};
    use web_push_native::p256::{PublicKey, SecretKey};
    use wiremock::matchers::{header_exists, method};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    async fn sender_and_sub(server: &MockServer) -> (WebPushSender, Subscription) {
        let (pool, _dir) = pool().await;
        let (key, _) = block::push::vapid(&pool, NOW).await.unwrap();
        let browser = PublicKey::from(&SecretKey::generate());
        let sub = Subscription {
            endpoint: format!("{}/push/abc", server.uri()),
            p256dh: Base64UrlUnpadded::encode_string(browser.to_sec1_point(false).as_bytes()),
            auth: Base64UrlUnpadded::encode_string(&[7u8; 16]),
        };
        (WebPushSender::new(key, "mailto:a@b.c".into()), sub)
    }

    async fn answer(status: u16) -> Result<(), SendError> {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(header_exists("authorization"))
            .and(header_exists("ttl"))
            .respond_with(ResponseTemplate::new(status))
            .mount(&server)
            .await;
        let (sender, sub) = sender_and_sub(&server).await;
        sender.send(&sub, r#"{"title":"x"}"#).await
    }

    #[tokio::test]
    async fn sends_an_encrypted_vapid_request_and_maps_the_answer() {
        assert_eq!(answer(201).await, Ok(()));
        assert_eq!(answer(410).await, Err(SendError::Gone));
        assert_eq!(answer(404).await, Err(SendError::Gone));
        assert!(matches!(answer(503).await, Err(SendError::Failed(_))));
    }

    #[tokio::test]
    async fn a_push_service_that_never_answers_is_given_up_on() {
        // Accepts the connection and then says nothing.
        let silent = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let server = MockServer::start().await;
        let (sender, mut sub) = sender_and_sub(&server).await;
        sub.endpoint = format!("http://{}/push", silent.local_addr().unwrap());
        let limit = std::time::Duration::from_secs(20);
        let sent = tokio::time::timeout(limit, sender.send(&sub, "{}")).await;
        assert!(matches!(sent, Ok(Err(SendError::Failed(_)))), "{sent:?}");
    }

    #[tokio::test]
    async fn a_subscription_with_unusable_keys_counts_as_gone() {
        let server = MockServer::start().await;
        let (sender, mut sub) = sender_and_sub(&server).await;
        sub.p256dh = "not-a-key".into();
        assert_eq!(sender.send(&sub, "{}").await, Err(SendError::Gone));
    }
}
