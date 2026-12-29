use std::sync::{Arc, Mutex};
use std::time::Duration;

use block::clickup::client::{ApiError, Client, ClientConfig, Sleeper};
use serde_json::json;
use wiremock::matchers::{header, method, path, query_param};
use wiremock::{Mock, MockServer, Request, Respond, ResponseTemplate};

const NOW_MS: i64 = 1_800_000_000_000;

fn recorder() -> (Sleeper, Arc<Mutex<Vec<Duration>>>) {
    let slept = Arc::new(Mutex::new(Vec::new()));
    let log = slept.clone();
    let sleeper: Sleeper = Arc::new(move |duration| {
        log.lock().unwrap().push(duration);
        Box::pin(async {})
    });
    (sleeper, slept)
}

fn client(server: &MockServer, rate_per_minute: u32) -> (Client, Arc<Mutex<Vec<Duration>>>) {
    let (sleeper, slept) = recorder();
    let config = ClientConfig {
        base_url: server.uri(),
        token: "secret-token".to_string(),
        rate_per_minute,
        max_retries: 3,
        backoff_base: Duration::from_millis(10),
        max_rate_limit_wait: Duration::from_secs(300),
    };
    let client = Client::new(config)
        .unwrap()
        .with_sleeper(sleeper)
        .with_clock(Arc::new(|| NOW_MS));
    (client, slept)
}

struct Flaky {
    failures: usize,
    calls: Mutex<usize>,
    failure: ResponseTemplate,
}

impl Respond for Flaky {
    fn respond(&self, _request: &Request) -> ResponseTemplate {
        let mut calls = self.calls.lock().unwrap();
        *calls += 1;
        if *calls <= self.failures {
            self.failure.clone()
        } else {
            ResponseTemplate::new(200).set_body_json(json!({"ok": true}))
        }
    }
}

#[tokio::test]
async fn sends_the_raw_token_and_query_parameters() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v2/team"))
        .and(header("authorization", "secret-token"))
        .and(query_param("archived", "true"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"teams": []})))
        .expect(1)
        .mount(&server)
        .await;
    let (client, _) = client(&server, 0);
    let body = client
        .get("/v2/team", &[("archived", "true".to_string())])
        .await
        .unwrap();
    assert_eq!(body, json!({"teams": []}));
}

#[tokio::test]
async fn waits_until_the_rate_limit_reset_on_429_then_retries() {
    let server = MockServer::start().await;
    let reset = NOW_MS / 1000 + 7;
    Mock::given(method("GET"))
        .and(path("/v2/team"))
        .respond_with(Flaky {
            failures: 1,
            calls: Mutex::new(0),
            failure: ResponseTemplate::new(429)
                .insert_header("X-RateLimit-Reset", reset.to_string()),
        })
        .expect(2)
        .mount(&server)
        .await;
    let (client, slept) = client(&server, 0);
    let body = client.get("/v2/team", &[]).await.unwrap();
    assert_eq!(body, json!({"ok": true}));
    assert_eq!(*slept.lock().unwrap(), vec![Duration::from_secs(7)]);
}

#[tokio::test]
async fn retries_server_errors_with_exponential_backoff() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/v2/team"))
        .respond_with(Flaky {
            failures: 2,
            calls: Mutex::new(0),
            failure: ResponseTemplate::new(503),
        })
        .expect(3)
        .mount(&server)
        .await;
    let (client, slept) = client(&server, 0);
    client.get("/v2/team", &[]).await.unwrap();
    assert_eq!(
        *slept.lock().unwrap(),
        vec![Duration::from_millis(10), Duration::from_millis(20)]
    );
}

#[tokio::test]
async fn gives_up_after_the_retry_budget() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(500).set_body_string("boom"))
        .expect(4)
        .mount(&server)
        .await;
    let (client, _) = client(&server, 0);
    let error = client.get("/v2/team", &[]).await.unwrap_err();
    assert!(
        matches!(error, ApiError::Status { status: 500, .. }),
        "{error:?}"
    );
}

#[tokio::test]
async fn client_errors_are_not_retried() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(404))
        .expect(1)
        .mount(&server)
        .await;
    let (client, slept) = client(&server, 0);
    let error = client.get("/v2/team", &[]).await.unwrap_err();
    assert!(
        matches!(error, ApiError::Status { status: 404, .. }),
        "{error:?}"
    );
    assert!(slept.lock().unwrap().is_empty());
}

#[tokio::test]
async fn throttle_spaces_requests_and_zero_disables_it() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({})))
        .mount(&server)
        .await;

    let (throttled, slept) = client(&server, 100);
    throttled.get("/a", &[]).await.unwrap();
    assert!(
        slept.lock().unwrap().is_empty(),
        "first request goes straight out"
    );
    throttled.get("/b", &[]).await.unwrap();
    let waits = slept.lock().unwrap().clone();
    assert_eq!(waits.len(), 1);
    assert!(waits[0] > Duration::ZERO && waits[0] <= Duration::from_millis(600));

    let (open, slept) = client(&server, 0);
    open.get("/a", &[]).await.unwrap();
    open.get("/b", &[]).await.unwrap();
    assert!(slept.lock().unwrap().is_empty());
}
