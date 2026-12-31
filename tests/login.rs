//! Google sign-in: the guard over `/api`, the sign-in flow against a fake Google, sessions.

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderMap, Method, Request, StatusCode, header};
use base64ct::{Base64UrlUnpadded, Encoding};
use block::login::{Endpoints, Login, Values};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use tower::ServiceExt;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const ORIGIN: &str = "https://block.example.com";
const OWNER: &str = "owner@example.com";
const SESSION: &str = "__Host-block_session";
const FLOW: &str = "__Host-block_login";
const DAY_MS: i64 = 86_400_000;

/// The session answer where nothing needs a sign-in, while the owner has no name.
fn no_login() -> Value {
    json!({"login": false, "signed_in": false, "person": null, "people": []})
}

fn signed_out() -> Value {
    let login_url = format!("{ORIGIN}/api/auth/login");
    json!({"login": true, "signed_in": false, "login_url": login_url, "person": null,
        "people": []})
}

fn values() -> Values {
    Values {
        public_url: Some(ORIGIN.into()),
        client_id: Some("fake-client-id".into()),
        client_secret: Some("fake-client-secret".into()),
        email: Some(OWNER.into()),
        open_hosts: None,
    }
}

struct Env {
    google: MockServer,
    pool: SqlitePool,
    dir: tempfile::TempDir,
}

async fn env() -> Env {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("index.html"), "<div id=\"root\"></div>").unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    Env {
        google: MockServer::start().await,
        pool,
        dir,
    }
}

impl Env {
    fn login(&self, values: Values) -> Option<Login> {
        let endpoints = Endpoints {
            auth: format!("{}/auth", self.google.uri()),
            token: format!("{}/token", self.google.uri()),
            pictures: None,
        };
        Login::configure(values, endpoints).unwrap()
    }

    fn app_with(&self, login: Option<Login>, min_build: u64) -> Router {
        let dir = Some(self.dir.path().to_path_buf());
        block::server::router_login(self.pool.clone(), dir, min_build, None, login, None, None)
    }

    fn app(&self) -> Router {
        self.app_with(self.login(values()), 0)
    }

    async fn sessions(&self) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM login_sessions")
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }
}

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: String,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap()
    }

    fn header(&self, name: header::HeaderName) -> &str {
        self.headers.get(name).map_or("", |v| v.to_str().unwrap())
    }

    /// The whole `Set-Cookie` line of a cookie.
    fn set_cookie(&self, name: &str) -> Option<String> {
        self.headers
            .get_all(header::SET_COOKIE)
            .iter()
            .map(|value| value.to_str().unwrap().to_string())
            .find(|line| line.starts_with(&format!("{name}=")))
    }

    /// `name=value`, as a browser sends it back.
    fn cookie(&self, name: &str) -> String {
        let line = self.set_cookie(name).expect("no such cookie");
        line.split(';').next().unwrap().to_string()
    }
}

async fn send(
    app: &Router,
    verb: Method,
    uri: &str,
    headers: &[(&str, &str)],
    body: &str,
) -> Reply {
    let mut request = Request::builder().method(verb).uri(uri);
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::from(body.to_string())).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    Reply {
        status,
        headers,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    }
}

async fn get(app: &Router, uri: &str, cookie: &str) -> Reply {
    send(app, Method::GET, uri, &[("cookie", cookie)], "").await
}

fn now_s() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

fn param(url: &str, name: &str) -> String {
    reqwest::Url::parse(url)
        .unwrap()
        .query_pairs()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
        .unwrap_or_default()
}

fn id_token(claims: &Value) -> String {
    let part = |value: &Value| Base64UrlUnpadded::encode_string(value.to_string().as_bytes());
    format!("{}.{}.c2ln", part(&json!({"alg": "RS256"})), part(claims))
}

fn claims(nonce: &str) -> Value {
    json!({
        "iss": "https://accounts.google.com",
        "aud": "fake-client-id",
        "exp": now_s() + 3600,
        "nonce": nonce,
        "email": OWNER,
        "email_verified": true,
    })
}

/// Makes the fake Google answer the next exchanges with these claims.
async fn google_answers(env: &Env, claims: &Value) {
    env.google.reset().await;
    Mock::given(method("POST"))
        .and(path("/token"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({"id_token": id_token(claims)})),
        )
        .mount(&env.google)
        .await;
}

/// Starts a flow: the redirect address and the flow cookie.
async fn start(app: &Router) -> (String, String) {
    let reply = get(app, "/api/auth/google", "").await;
    assert!(reply.status.is_redirection(), "{}", reply.status);
    (
        reply.header(header::LOCATION).to_string(),
        reply.cookie(FLOW),
    )
}

/// A whole flow where `change` edits the claims Google returns.
async fn flow(env: &Env, app: &Router, change: impl FnOnce(&mut Value)) -> Reply {
    let (location, cookie) = start(app).await;
    let mut claims = claims(&param(&location, "nonce"));
    change(&mut claims);
    google_answers(env, &claims).await;
    let state = param(&location, "state");
    get(
        app,
        &format!("/api/auth/callback?code=c0de&state={state}"),
        &cookie,
    )
    .await
}

/// Signs in and gives the session cookie.
async fn sign_in(env: &Env, app: &Router) -> String {
    flow(env, app, |_| {}).await.cookie(SESSION)
}

const DATA: [(Method, &str); 8] = [
    (Method::GET, "/api/sync?since=0"),
    (Method::POST, "/api/sync"),
    (Method::POST, "/api/clickup/sync"),
    (Method::GET, "/api/push/key"),
    (Method::POST, "/api/push/subscribe"),
    (Method::POST, "/api/push/unsubscribe"),
    (Method::PATCH, "/api/me"),
    (Method::GET, "/api/not/a/route"),
];

#[tokio::test]
async fn every_data_route_needs_a_session() {
    let env = env().await;
    let app = env.app();
    let forged = format!("{SESSION}=made-up");
    for (verb, uri) in DATA {
        for cookie in ["", forged.as_str()] {
            let reply = send(&app, verb.clone(), uri, &[("cookie", cookie)], "{}").await;
            assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{verb} {uri}");
            let body = reply.json();
            assert_eq!(body["login_url"], format!("{ORIGIN}/api/auth/login"));
            assert!(body["error"].is_string());
        }
    }
    assert_eq!(get(&app, "/api/health", "").await.status, StatusCode::OK);
    // It only leads into the app, which asks for the sign-in itself.
    let open = get(&app, "/api/open", "").await.status;
    assert_eq!(open, StatusCode::SEE_OTHER);
    let page = get(&app, "/", "").await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(page.body.contains("root"));
}

#[tokio::test]
async fn every_data_route_works_with_a_session() {
    let env = env().await;
    let app = env.app();
    let cookie = sign_in(&env, &app).await;
    let json_type = ("content-type", "application/json");
    let expected = [
        ("{}", StatusCode::OK),
        (r#"{"changes": {}}"#, StatusCode::OK),
        ("{}", StatusCode::SERVICE_UNAVAILABLE),
        ("{}", StatusCode::OK),
        (
            r#"{"endpoint": "https://push.example.com/1", "keys": {"p256dh": "k", "auth": "a"}}"#,
            StatusCode::OK,
        ),
        (
            r#"{"endpoint": "https://push.example.com/1"}"#,
            StatusCode::OK,
        ),
        ("{}", StatusCode::OK),
        ("{}", StatusCode::NOT_FOUND),
    ];
    for ((verb, uri), (body, status)) in DATA.into_iter().zip(expected) {
        let headers = [("cookie", cookie.as_str()), json_type, ("origin", ORIGIN)];
        let reply = send(&app, verb.clone(), uri, &headers, body).await;
        assert_eq!(reply.status, status, "{verb} {uri}: {}", reply.body);
    }
}

#[tokio::test]
async fn an_outdated_client_is_told_to_update_before_being_asked_to_sign_in() {
    let env = env().await;
    let app = env.app_with(env.login(values()), 100);
    for uri in ["/api/sync", "/api/clickup/sync"] {
        let old = send(&app, Method::POST, uri, &[("x-block-build", "99")], "{}").await;
        assert_eq!(old.status, StatusCode::UPGRADE_REQUIRED, "{uri}");
        let current = send(&app, Method::POST, uri, &[("x-block-build", "100")], "{}").await;
        assert_eq!(current.status, StatusCode::UNAUTHORIZED, "{uri}");
    }
}

#[tokio::test]
async fn the_page_waits_for_a_press_and_lets_who_is_signed_in_through() {
    let env = env().await;
    let app = env.app();
    let page = get(&app, "/api/auth/login", "").await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(page.body.contains(&format!("{ORIGIN}/api/auth/google")));
    // Nobody here has a password to type.
    assert!(!page.body.contains("<form") && !page.body.contains("{form}"));
    let session = sign_in(&env, &app).await;
    let page = get(&app, "/api/auth/login", &session).await;
    assert_eq!(page.header(header::LOCATION), "/");
    let signed_out = get(&app, "/api/auth/session", "").await.json();
    assert_eq!(signed_out["login_url"], format!("{ORIGIN}/api/auth/login"));
}

#[tokio::test]
async fn login_sends_the_browser_to_google_with_state_nonce_and_pkce() {
    let env = env().await;
    let app = env.app();
    let reply = send(
        &app,
        Method::GET,
        "/api/auth/google",
        &[
            ("host", "evil.example.com"),
            ("x-forwarded-host", "evil.example.com"),
        ],
        "",
    )
    .await;
    let location = reply.header(header::LOCATION).to_string();
    assert!(location.starts_with(&format!("{}/auth?", env.google.uri())));
    assert_eq!(param(&location, "response_type"), "code");
    assert_eq!(param(&location, "client_id"), "fake-client-id");
    assert_eq!(param(&location, "scope"), "openid email profile");
    assert_eq!(param(&location, "code_challenge_method"), "S256");
    assert_eq!(
        param(&location, "redirect_uri"),
        format!("{ORIGIN}/api/auth/callback")
    );
    assert!(!location.contains("fake-client-secret"));
    // Another account can be picked while one is signed in at Google.
    assert_eq!(param(&location, "prompt"), "select_account");
    let line = reply.set_cookie(FLOW).unwrap();
    for part in [
        "HttpOnly",
        "Secure",
        "SameSite=Lax",
        "Path=/",
        "Max-Age=600",
    ] {
        assert!(line.split("; ").any(|p| p == part), "{part} in {line}");
    }
    assert_eq!(reply.header(header::CACHE_CONTROL), "no-store");
}

#[tokio::test]
async fn signing_in_creates_a_session_and_exchanges_the_code_with_the_verifier() {
    let env = env().await;
    let app = env.app();
    let (location, cookie) = start(&app).await;
    google_answers(&env, &claims(&param(&location, "nonce"))).await;
    let state = param(&location, "state");
    let uri = format!("/api/auth/callback?code=c0de&state={state}");
    let reply = get(&app, &uri, &cookie).await;
    assert!(reply.status.is_redirection());
    assert_eq!(reply.header(header::LOCATION), "/");
    assert_eq!(reply.header(header::CACHE_CONTROL), "no-store");
    let line = reply.set_cookie(SESSION).unwrap();
    for part in [
        "HttpOnly",
        "Secure",
        "SameSite=Lax",
        "Path=/",
        "Max-Age=34560000",
    ] {
        assert!(line.split("; ").any(|p| p == part), "{part} in {line}");
    }
    assert!(!line.contains("Domain"));
    assert!(reply.set_cookie(FLOW).unwrap().contains("Max-Age=0"));

    let request = &env.google.received_requests().await.unwrap()[0];
    let form = format!("http://x/?{}", String::from_utf8_lossy(&request.body));
    assert_eq!(param(&form, "code"), "c0de");
    assert_eq!(param(&form, "grant_type"), "authorization_code");
    assert_eq!(param(&form, "client_id"), "fake-client-id");
    assert_eq!(param(&form, "client_secret"), "fake-client-secret");
    assert_eq!(
        param(&form, "redirect_uri"),
        format!("{ORIGIN}/api/auth/callback")
    );
    let challenge =
        Base64UrlUnpadded::encode_string(&Sha256::digest(param(&form, "code_verifier")));
    assert_eq!(challenge, param(&location, "code_challenge"));

    // Only the hash of the token is stored.
    let token = reply.cookie(SESSION).split_once('=').unwrap().1.to_string();
    assert_eq!(Base64UrlUnpadded::decode_vec(&token).unwrap().len(), 32);
    let stored: Vec<u8> = sqlx::query_scalar("SELECT token_hash FROM login_sessions")
        .fetch_one(&env.pool)
        .await
        .unwrap();
    assert_eq!(stored, Sha256::digest(&token).to_vec());
    assert!(
        !block::sync::TABLES
            .iter()
            .any(|t| t.name == "login_sessions")
    );
}

fn assert_refused(reply: &Reply, status: StatusCode, what: &str) {
    assert_eq!(reply.status, status, "{what}");
    assert!(reply.set_cookie(SESSION).is_none(), "{what}");
    assert!(
        reply.set_cookie(FLOW).unwrap().contains("Max-Age=0"),
        "{what}"
    );
    assert!(
        reply.header(header::CONTENT_TYPE).starts_with("text/html"),
        "{what}"
    );
    assert!(reply.body.contains("href=\"/api/auth/login\""), "{what}");
    assert!(reply.body.contains("Try again"), "{what}");
    assert_eq!(reply.header(header::CACHE_CONTROL), "no-store", "{what}");
    for secret in ["c0de", "fake-client-secret", "intruder", "<script>"] {
        assert!(!reply.body.contains(secret), "{what}: {secret}");
    }
}

#[tokio::test]
async fn a_wrong_identity_is_refused() {
    let env = env().await;
    let app = env.app();
    let cases = [
        ("email", json!("intruder@example.com")),
        ("email_verified", json!(false)),
        ("email_verified", Value::Null),
        ("aud", json!("another-client")),
        ("iss", json!("https://accounts.example.com")),
        ("exp", json!(now_s() - 1)),
        ("nonce", json!("another-nonce")),
        ("nonce", Value::Null),
    ];
    for (claim, value) in cases {
        let reply = flow(&env, &app, |claims| claims[claim] = value.clone()).await;
        assert_refused(&reply, StatusCode::FORBIDDEN, &format!("{claim} {value}"));
    }
    assert_eq!(env.sessions().await, 0);
}

#[tokio::test]
async fn the_short_issuer_and_another_letter_case_are_accepted() {
    let env = env().await;
    let app = env.app();
    let reply = flow(&env, &app, |claims| {
        claims["iss"] = json!("accounts.google.com");
        claims["email"] = json!("Owner@Example.com");
    })
    .await;
    assert!(reply.set_cookie(SESSION).is_some(), "{}", reply.body);
}

#[tokio::test]
async fn a_bad_or_missing_state_never_reaches_google() {
    let env = env().await;
    let app = env.app();
    let (location, cookie) = start(&app).await;
    let state = param(&location, "state");
    let cases = [
        (
            "/api/auth/callback?code=c0de&state=other".to_string(),
            cookie.clone(),
        ),
        ("/api/auth/callback?code=c0de".to_string(), cookie.clone()),
        (
            format!("/api/auth/callback?code=c0de&state={state}"),
            String::new(),
        ),
        (
            "/api/auth/callback?code=c0de&state=".to_string(),
            format!("{FLOW}=.."),
        ),
        (format!("/api/auth/callback?state={state}"), cookie.clone()),
    ];
    for (uri, cookie) in cases {
        let reply = get(&app, &uri, &cookie).await;
        assert_refused(&reply, StatusCode::BAD_REQUEST, &uri);
    }
    assert!(env.google.received_requests().await.unwrap().is_empty());
    assert_eq!(env.sessions().await, 0);
}

#[tokio::test]
async fn a_google_error_is_refused_without_echoing_it() {
    let env = env().await;
    let app = env.app();
    let (location, cookie) = start(&app).await;
    let state = param(&location, "state");
    let uri = format!("/api/auth/callback?error=%3Cscript%3E&state={state}");
    let reply = get(&app, &uri, &cookie).await;
    assert_refused(&reply, StatusCode::FORBIDDEN, "error parameter");
    assert_eq!(env.sessions().await, 0);
}

#[tokio::test]
async fn a_failing_or_unreachable_google_is_refused() {
    let env = env().await;
    let answers = [
        ResponseTemplate::new(500).set_body_string("intruder trace"),
        ResponseTemplate::new(200).set_body_string("intruder"),
        ResponseTemplate::new(200).set_body_json(json!({"id_token": "intruder"})),
        ResponseTemplate::new(302).insert_header("location", "https://elsewhere.example.com"),
    ];
    let app = env.app();
    for answer in answers {
        let (location, cookie) = start(&app).await;
        env.google.reset().await;
        Mock::given(path("/token"))
            .respond_with(answer)
            .mount(&env.google)
            .await;
        let state = param(&location, "state");
        let uri = format!("/api/auth/callback?code=c0de&state={state}");
        let reply = get(&app, &uri, &cookie).await;
        assert_refused(&reply, StatusCode::BAD_GATEWAY, "bad answer");
    }
    // Nothing listens on port 1.
    let endpoints = Endpoints {
        auth: "http://127.0.0.1:1/auth".into(),
        token: "http://127.0.0.1:1/token".into(),
        pictures: None,
    };
    let app = env.app_with(Login::configure(values(), endpoints).unwrap(), 0);
    let (location, cookie) = start(&app).await;
    let state = param(&location, "state");
    let uri = format!("/api/auth/callback?code=c0de&state={state}");
    let reply = get(&app, &uri, &cookie).await;
    assert_refused(&reply, StatusCode::BAD_GATEWAY, "down");
    assert_eq!(env.sessions().await, 0);
}

#[tokio::test]
async fn the_database_stays_free_while_google_is_slow() {
    let env = env().await;
    let app = env.app();
    let cookie = sign_in(&env, &app).await;
    let (location, flow_cookie) = start(&app).await;
    env.google.reset().await;
    let slow = ResponseTemplate::new(500).set_delay(std::time::Duration::from_secs(2));
    Mock::given(path("/token"))
        .respond_with(slow)
        .mount(&env.google)
        .await;
    let state = param(&location, "state");
    let uri = format!("/api/auth/callback?code=c0de&state={state}");
    let started = std::time::Instant::now();
    let other = async {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let reply = get(&app, "/api/sync?since=0", &cookie).await;
        (reply.status, started.elapsed())
    };
    let (_, (status, after)) = tokio::join!(get(&app, &uri, &flow_cookie), other);
    assert_eq!(status, StatusCode::OK);
    assert!(after < std::time::Duration::from_millis(1500), "{after:?}");
}

#[tokio::test]
async fn session_says_whether_login_is_on_and_who_is_signed_in() {
    let env = env().await;
    let app = env.app();
    let out = get(&app, "/api/auth/session", "").await;
    assert_eq!(out.json(), signed_out());
    assert_eq!(out.header(header::CACHE_CONTROL), "no-store");
    let cookie = sign_in(&env, &app).await;
    let inside = get(&app, "/api/auth/session", &cookie).await;
    assert_eq!(
        inside.json(),
        json!({"login": true, "signed_in": true, "email": OWNER, "person": null, "people": [],
            "names": {}, "password": false, "google": {"url": ORIGIN, "fixed": true}})
    );
}

async fn expires_at(env: &Env) -> i64 {
    sqlx::query_scalar("SELECT expires_at FROM login_sessions")
        .fetch_one(&env.pool)
        .await
        .unwrap()
}

async fn set_expiry(env: &Env, at: i64) {
    sqlx::query("UPDATE login_sessions SET expires_at = ?")
        .bind(at)
        .execute(&env.pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn a_used_session_is_renewed_at_most_once_a_day() {
    let env = env().await;
    let app = env.app();
    let cookie = sign_in(&env, &app).await;
    let fresh = expires_at(&env).await;
    assert!((fresh - now_s() * 1000 - 400 * DAY_MS).abs() < 60_000);
    let reply = get(&app, "/api/sync?since=0", &cookie).await;
    assert!(reply.set_cookie(SESSION).is_none());
    assert_eq!(expires_at(&env).await, fresh);

    set_expiry(&env, fresh - 2 * DAY_MS).await;
    let reply = get(&app, "/api/sync?since=0", &cookie).await;
    let line = reply.set_cookie(SESSION).unwrap();
    assert!(line.starts_with(&cookie) && line.contains("Max-Age=34560000"));
    assert!(expires_at(&env).await >= fresh);
}

#[tokio::test]
async fn an_expired_session_ends_and_is_deleted_at_the_next_sign_in() {
    let env = env().await;
    let app = env.app();
    let cookie = sign_in(&env, &app).await;
    set_expiry(&env, now_s() * 1000 - 1).await;
    let reply = get(&app, "/api/sync?since=0", &cookie).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    sign_in(&env, &app).await;
    assert_eq!(env.sessions().await, 1);
}

#[tokio::test]
async fn changing_the_allowed_email_ends_old_sessions() {
    let env = env().await;
    let cookie = sign_in(&env, &env.app()).await;
    let mut other = values();
    other.email = Some("second@example.com".into());
    let app = env.app_with(env.login(other), 0);
    let reply = get(&app, "/api/sync?since=0", &cookie).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn logout_deletes_the_session_and_clears_the_cookie() {
    let env = env().await;
    let app = env.app();
    let cookie = sign_in(&env, &app).await;
    let headers = [("cookie", cookie.as_str()), ("origin", ORIGIN)];
    let reply = send(&app, Method::POST, "/api/auth/logout", &headers, "").await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(reply.set_cookie(SESSION).unwrap().contains("Max-Age=0"));
    assert_eq!(reply.header(header::CACHE_CONTROL), "no-store");
    assert_eq!(env.sessions().await, 0);
    let after = get(&app, "/api/sync?since=0", &cookie).await;
    assert_eq!(after.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_foreign_origin_cannot_change_anything() {
    let env = env().await;
    let app = env.app();
    let cookie = sign_in(&env, &app).await;
    for origin in [
        "https://other.example.com",
        "http://block.example.com",
        "null",
    ] {
        let headers = [("cookie", cookie.as_str()), ("origin", origin)];
        for uri in ["/api/sync", "/api/push/unsubscribe", "/api/auth/logout"] {
            let reply = send(&app, Method::POST, uri, &headers, "{}").await;
            assert_eq!(reply.status, StatusCode::FORBIDDEN, "{origin} {uri}");
        }
        let read = send(&app, Method::GET, "/api/sync?since=0", &headers, "").await;
        assert_eq!(read.status, StatusCode::OK, "{origin}");
    }
    assert_eq!(env.sessions().await, 1);
    // Without a session the answer stays 401, so an old address can still offer the sign-in.
    let headers = [("origin", "http://192.0.2.1:8080")];
    let reply = send(&app, Method::POST, "/api/sync", &headers, "{}").await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn with_login_off_everything_is_as_before() {
    let env = env().await;
    let empty = Values {
        public_url: Some(String::new()),
        client_id: Some(String::new()),
        client_secret: None,
        email: Some(String::new()),
        open_hosts: Some("localhost:8080".into()),
    };
    assert!(env.login(empty).is_none());
    let app = env.app_with(None, 0);
    let headers = [("origin", "https://other.example.com")];
    let push = send(
        &app,
        Method::POST,
        "/api/sync",
        &headers,
        r#"{"changes": {}}"#,
    )
    .await;
    assert_eq!(push.status, StatusCode::OK);
    let session = get(&app, "/api/auth/session", "").await;
    assert_eq!(session.json(), no_login());
    assert_eq!(session.header(header::CACHE_CONTROL), "no-store");
    for uri in ["/api/auth/login", "/api/auth/callback"] {
        assert_eq!(
            get(&app, uri, "").await.status,
            StatusCode::NOT_FOUND,
            "{uri}"
        );
    }
    let logout = send(&app, Method::POST, "/api/auth/logout", &[], "").await;
    assert_eq!(logout.status, StatusCode::NOT_FOUND);
}

fn refusal(values: Values) -> String {
    let endpoints = Endpoints::default();
    match Login::configure(values, endpoints) {
        Ok(_) => panic!("accepted"),
        Err(error) => error.to_string(),
    }
}

#[test]
fn a_partial_configuration_names_what_is_missing() {
    let mut partial = values();
    partial.client_secret = None;
    partial.email = Some("  ".into());
    let error = refusal(partial);
    assert!(error.contains("BLOCK_GOOGLE_CLIENT_SECRET"), "{error}");
    assert!(error.contains("BLOCK_LOGIN_EMAIL"), "{error}");
    assert!(
        !error.contains("BLOCK_PUBLIC_URL") && !error.contains("CLIENT_ID"),
        "{error}"
    );
}

#[test]
fn a_typing_mistake_in_the_required_login_is_refused() {
    let required = |value: &str| block::login::is_required(Some(value.into()));
    let error = required("yes").unwrap_err().to_string();
    assert!(error.contains("BLOCK_LOGIN_REQUIRED"), "{error}");
    assert!(required("true").unwrap());
    assert!(!required("").unwrap() && !required("false").unwrap());
}

#[test]
fn the_public_url_must_be_a_bare_https_origin_or_localhost() {
    let with = |url: &str| Values {
        public_url: Some(url.into()),
        ..values()
    };
    for good in [
        ORIGIN,
        "https://block.example.com/",
        "http://localhost:8097",
    ] {
        assert!(
            Login::configure(with(good), Endpoints::default()).is_ok(),
            "{good}"
        );
    }
    for bad in [
        "http://block.example.com",
        "http://127.0.0.1:8080",
        "https://block.example.com/app",
        "https://block.example.com/?a=1",
        "https://block.example.com/#a",
        "https://user@block.example.com",
        "block.example.com",
    ] {
        assert!(refusal(with(bad)).contains("BLOCK_PUBLIC_URL"), "{bad}");
    }
}

const LAN: &str = "192.168.1.10:8080";

fn open_values(hosts: &str) -> Values {
    Values {
        open_hosts: Some(hosts.into()),
        ..values()
    }
}

impl Env {
    fn open_app(&self, hosts: &str) -> Router {
        self.app_with(self.login(open_values(hosts)), 0)
    }
}

async fn read(app: &Router, uri: &str, headers: &[(&str, &str)]) -> StatusCode {
    send(app, Method::GET, uri, headers, "").await.status
}

#[tokio::test]
async fn a_listed_host_reads_and_writes_without_a_session() {
    let env = env().await;
    let app = env.open_app(&format!(" localhost:8080 , {LAN},[::1]:8080,"));
    for host in ["localhost:8080", "LocalHost:8080", LAN, "[::1]:8080"] {
        let status = read(&app, "/api/sync?since=0", &[("host", host)]).await;
        assert_eq!(status, StatusCode::OK, "{host}");
    }
    let origin = format!("http://{LAN}");
    for headers in [
        vec![("host", LAN), ("origin", origin.as_str())],
        vec![("host", LAN)],
    ] {
        let body = r#"{"changes": {}}"#;
        let reply = send(&app, Method::POST, "/api/sync", &headers, body).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    }
    // A full address in the request line is fine while it agrees with Host.
    let uri = format!("http://{LAN}/api/sync?since=0");
    assert_eq!(read(&app, &uri, &[("host", LAN)]).await, StatusCode::OK);
}

#[tokio::test]
async fn a_request_through_a_proxy_needs_a_session_on_a_listed_host() {
    let env = env().await;
    let app = env.open_app(LAN);
    for name in [
        "cf-connecting-ip",
        "cf-ray",
        "cf-visitor",
        "cdn-loop",
        "forwarded",
        "x-forwarded-for",
        "X-Forwarded-Host",
        "x-real-ip",
    ] {
        for value in ["203.0.113.7", ""] {
            let headers = [("host", LAN), (name, value)];
            let status = read(&app, "/api/sync?since=0", &headers).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{name} {value:?}");
        }
        let session = send(
            &app,
            Method::GET,
            "/api/auth/session",
            &[("host", LAN), (name, "x")],
            "",
        )
        .await;
        assert_eq!(session.json()["login"], true, "{name}");
    }
}

#[tokio::test]
async fn any_other_or_doubtful_host_needs_a_session() {
    let env = env().await;
    let app = env.open_app(&format!("{LAN},localhost:8080"));
    for host in [
        "block.example.com",
        "evil.example.com:8080",
        "192.168.1.11:8080",
        "192.168.1.10:8081",
        "192.168.1.10",
        "localhost.:8080",
        "localhost:+8080",
        "localhost:08080x",
        "user@localhost:8080",
        "localhost:8080, evil.example.com",
        "127.0.0.1:8080",
        "",
    ] {
        let status = read(&app, "/api/sync?since=0", &[("host", host)]).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{host:?}");
    }
    let uri = "/api/sync?since=0";
    assert_eq!(read(&app, uri, &[]).await, StatusCode::UNAUTHORIZED);
    for second in [LAN, "evil.example.com"] {
        let headers = [("host", LAN), ("host", second)];
        let status = read(&app, uri, &headers).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{second}");
    }
    let absolute = format!("http://{LAN}{uri}");
    assert_eq!(read(&app, &absolute, &[]).await, StatusCode::UNAUTHORIZED);
    let other = [("host", "block.example.com")];
    assert_eq!(
        read(&app, &absolute, &other).await,
        StatusCode::UNAUTHORIZED
    );
    let elsewhere = format!("http://block.example.com{uri}");
    assert_eq!(
        read(&app, &elsewhere, &[("host", LAN)]).await,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn http2_may_name_a_listed_host_in_the_authority() {
    let env = env().await;
    let app = env.open_app(LAN);
    let request = Request::builder()
        .version(axum::http::Version::HTTP_2)
        .uri(format!("http://{LAN}/api/sync?since=0"))
        .body(Body::empty())
        .unwrap();
    let reply = app.oneshot(request).await.unwrap();
    assert_eq!(reply.status(), StatusCode::OK);
}

#[tokio::test]
async fn port_80_may_be_left_out() {
    let env = env().await;
    for listed in ["192.168.1.10", "192.168.1.10:80"] {
        let app = env.open_app(listed);
        for host in ["192.168.1.10", "192.168.1.10:80"] {
            let headers = [("host", host), ("origin", "http://192.168.1.10")];
            let body = r#"{"changes": {}}"#;
            let reply = send(&app, Method::POST, "/api/sync", &headers, body).await;
            assert_eq!(reply.status, StatusCode::OK, "{listed} {host}");
        }
    }
}

#[tokio::test]
async fn a_foreign_origin_cannot_change_anything_on_a_listed_host() {
    let env = env().await;
    let app = env.open_app(&format!("{LAN},localhost:8080"));
    for origin in [
        ORIGIN,
        "https://192.168.1.10:8080",
        "http://localhost:8080",
        "http://192.168.1.10",
        "null",
    ] {
        let headers = [("host", LAN), ("origin", origin)];
        for uri in ["/api/sync", "/api/push/unsubscribe", "/api/auth/logout"] {
            let reply = send(&app, Method::POST, uri, &headers, "{}").await;
            assert_eq!(reply.status, StatusCode::FORBIDDEN, "{origin} {uri}");
        }
    }
}

#[tokio::test]
async fn a_listed_host_answers_the_session_as_with_login_off() {
    let env = env().await;
    let app = env.open_app(LAN);
    let cookie = sign_in(&env, &app).await;
    set_expiry(&env, now_s() * 1000 + DAY_MS).await;
    let before = expires_at(&env).await;
    for cookie in ["", cookie.as_str()] {
        let headers = [("host", LAN), ("cookie", cookie)];
        let reply = send(&app, Method::GET, "/api/auth/session", &headers, "").await;
        assert_eq!(reply.json(), no_login());
        assert_eq!(reply.header(header::CACHE_CONTROL), "no-store");
        assert!(reply.set_cookie(SESSION).is_none());
    }
    assert_eq!(expires_at(&env).await, before);
    let public = [("host", "block.example.com")];
    let reply = send(&app, Method::GET, "/api/auth/session", &public, "").await;
    assert_eq!(reply.json(), signed_out());
}

#[tokio::test]
async fn an_old_build_is_refused_on_a_listed_host_too() {
    let env = env().await;
    let app = env.app_with(env.login(open_values(LAN)), 100);
    for (build, status) in [
        ("99", StatusCode::UPGRADE_REQUIRED),
        ("100", StatusCode::OK),
    ] {
        let headers = [("host", LAN), ("x-block-build", build)];
        let body = r#"{"changes": {}}"#;
        let reply = send(&app, Method::POST, "/api/sync", &headers, body).await;
        assert_eq!(reply.status, status, "{build}");
    }
}

#[test]
fn only_home_addresses_can_be_listed() {
    for good in [
        "",
        "  ",
        "localhost",
        "localhost:8080",
        "127.0.0.1:8080",
        "10.1.2.3",
        "172.16.0.1:80",
        "192.168.1.10:8080",
        "::1",
        "[::1]:8080",
        "[fd12:3456::1]:8080",
        "fc00::1",
    ] {
        let result = Login::configure(open_values(good), Endpoints::default());
        assert!(result.is_ok(), "{good}: {:?}", result.err());
    }
    for bad in [
        "block.example.com",
        "nas",
        "nas.local:8080",
        "localhost.example.com",
        "0.0.0.0:8080",
        "203.0.113.7",
        "172.32.0.1",
        "169.254.1.1",
        "100.64.0.1",
        "127.1",
        "[::]:8080",
        "[2001:db8::1]:8080",
        "[fe80::1]:8080",
        "[::ffff:192.168.1.10]:8080",
        "http://localhost:8080",
        "localhost:8080/",
        "localhost:",
        "localhost:0",
        "localhost:65536",
        "*",
    ] {
        let error = refusal(open_values(&format!("{LAN},{bad}")));
        assert!(error.contains("BLOCK_OPEN_HOSTS"), "{bad}: {error}");
        assert!(error.contains(bad), "{bad}: {error}");
    }
}
