//! A name and a password for each person, with a Google account linked to it.

use std::net::SocketAddr;

use axum::Router;
use axum::body::Body;
use axum::extract::ConnectInfo;
use axum::http::{HeaderMap, Method, Request, StatusCode, header};
use base64ct::{Base64UrlUnpadded, Encoding};
use block::login::visitor::{self, Tunnel};
use block::login::{Endpoints, Login, Values};
use block::people::People;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower::ServiceExt;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const PUBLIC: &str = "https://block.example.com";
const HOST: &str = "block.example.com";
const LAN: &str = "192.168.1.10:8080";
const LAN_ORIGIN: &str = "http://192.168.1.10:8080";
const LAN_COOKIE: &str = "block_session_8080";
const SECURE_COOKIE: &str = "__Host-block_session";
/// Made up for these tests.
const ALEX: &str = "alex has a long one";
const SAM: &str = "sam has a long one too";

struct Env {
    google: MockServer,
    pool: SqlitePool,
    people: People,
    _dir: tempfile::TempDir,
}

/// Alex, the owner, and Sam, neither with a password.
async fn env() -> Env {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    let alex = "alex";
    // The shipped catalogue is the owner's, so it moves to the new id with them.
    let moved: String = [
        "exercises",
        "workout_plans",
        "workout_templates",
        "template_exercises",
    ]
    .map(|table| format!("UPDATE {table} SET person_id = '{alex}';"))
    .concat();
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "PRAGMA foreign_keys = OFF; {moved} UPDATE people SET id = '{alex}';
         PRAGMA foreign_keys = ON"
    )))
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE people SET name = 'Alex'")
        .execute(&pool)
        .await
        .unwrap();
    let people = People::new(pool.clone(), None);
    people.add("Sam", None, Some("sam")).await.unwrap();
    Env {
        google: MockServer::start().await,
        pool,
        people,
        _dir: dir,
    }
}

impl Env {
    async fn with_passwords() -> Self {
        let env = env().await;
        for (id, password) in [("alex", ALEX), ("sam", SAM)] {
            let hash = block::password::hash(password.into()).await.unwrap();
            env.people.set_password(id, &hash, None).await.unwrap();
        }
        env
    }

    /// Without Google.
    fn app(&self) -> Router {
        block::server::router_login(self.pool.clone(), None, 0, None, None, None, None)
    }

    fn google_app(&self, email: Option<&str>, open_hosts: Option<&str>) -> Router {
        let endpoints = Endpoints {
            auth: format!("{}/auth", self.google.uri()),
            token: format!("{}/token", self.google.uri()),
            pictures: Some(format!("{}/picture/", self.google.uri())),
        };
        let values = Values {
            public_url: Some(PUBLIC.into()),
            client_id: Some("fake-client-id".into()),
            client_secret: Some("fake-client-secret".into()),
            email: email.map(Into::into),
            open_hosts: open_hosts.map(Into::into),
        };
        let login = Login::configure(values, endpoints).unwrap();
        block::server::router_login(self.pool.clone(), None, 0, None, login, None, None)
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

    fn set_cookie(&self, name: &str) -> Option<String> {
        let mut lines = self.headers.get_all(header::SET_COOKIE).iter();
        let line = lines.find(|line| line.to_str().unwrap().starts_with(&format!("{name}=")));
        line.map(|line| line.to_str().unwrap().to_string())
    }

    fn cookie(&self, name: &str) -> String {
        let line = self.set_cookie(name).expect("no such cookie");
        line.split(';').next().unwrap().to_string()
    }
}

/// One browser: where it is, and what it holds.
#[derive(Clone)]
struct Browser {
    host: &'static str,
    origin: &'static str,
    /// Through the tunnel, which says so.
    proxied: bool,
    cookie: String,
    /// Whom the page was loaded for.
    person: &'static str,
    /// The address the server sees, and the one the proxy tells.
    peer: Option<[u8; 4]>,
    visitor: &'static str,
}

const HOME: Browser = Browser {
    host: LAN,
    origin: LAN_ORIGIN,
    proxied: false,
    cookie: String::new(),
    person: "",
    peer: None,
    visitor: "203.0.113.9",
};
const AWAY: Browser = Browser {
    host: HOST,
    origin: PUBLIC,
    proxied: true,
    cookie: String::new(),
    person: "",
    peer: None,
    visitor: "203.0.113.9",
};

impl Browser {
    async fn send(&self, app: &Router, verb: Method, uri: &str, kind: &str, body: &str) -> Reply {
        let mut request = Request::builder()
            .method(&verb)
            .uri(uri)
            .header("host", self.host)
            .header("cookie", &self.cookie)
            .header("content-type", kind);
        if verb != Method::GET {
            request = request.header("origin", self.origin);
        }
        if self.proxied {
            request = request.header("cf-connecting-ip", self.visitor);
        }
        if !self.person.is_empty() {
            request = request.header("x-block-person", self.person);
        }
        let mut request = request.body(Body::from(body.to_string())).unwrap();
        if let Some(peer) = self.peer {
            let peer = ConnectInfo(SocketAddr::from((peer, 50_000)));
            request.extensions_mut().insert(peer);
        }
        let response = app.clone().oneshot(request).await.unwrap();
        let (status, headers) = (response.status(), response.headers().clone());
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        Reply {
            status,
            headers,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        }
    }

    async fn get(&self, app: &Router, uri: &str) -> Reply {
        self.send(app, Method::GET, uri, "", "").await
    }

    async fn json(&self, app: &Router, verb: Method, uri: &str, body: Value) -> Reply {
        self.send(app, verb, uri, "application/json", &body.to_string())
            .await
    }

    async fn try_in(&self, app: &Router, name: &str, password: &str) -> Reply {
        let body = format!("name={name}&password={}", password.replace(' ', "+"));
        let kind = "application/x-www-form-urlencoded";
        self.send(app, Method::POST, "/api/auth/login", kind, &body)
            .await
    }

    async fn signed_in(mut self, app: &Router, name: &'static str, password: &str) -> Self {
        let reply = self.try_in(app, name, password).await;
        assert_eq!(reply.status, StatusCode::SEE_OTHER, "{}", reply.body);
        assert_eq!(reply.headers[header::LOCATION], "/");
        self.person = name;
        self.cookie = reply.cookie(if self.proxied {
            SECURE_COOKIE
        } else {
            LAN_COOKIE
        });
        self
    }

    async fn session(&self, app: &Router) -> Value {
        self.get(app, "/api/auth/session").await.json()
    }

    async fn status(&self, app: &Router) -> StatusCode {
        self.get(app, "/api/sync?since=0").await.status
    }

    /// Goes to Google from Settings and comes back with `email`.
    async fn link(&self, app: &Router, env: &Env, email: &str) -> Reply {
        let start = self
            .json(app, Method::POST, "/api/me/google", json!({}))
            .await;
        assert_eq!(start.status, StatusCode::OK, "{}", start.body);
        let url = start.json()["url"].as_str().unwrap().to_string();
        let flow = start.cookie("__Host-block_login");
        self.come_back(app, env, &url, &flow, email).await
    }

    async fn come_back(
        &self,
        app: &Router,
        env: &Env,
        url: &str,
        flow: &str,
        email: &str,
    ) -> Reply {
        let url = reqwest::Url::parse(url).unwrap();
        let param = |name: &str| {
            let found = url.query_pairs().find(|(key, _)| key == name);
            found.unwrap().1.into_owned()
        };
        let picture = format!("{}/picture/{email}=s96-c", env.google.uri());
        let claims = json!({
            "picture": picture,
            "iss": "https://accounts.google.com", "aud": "fake-client-id",
            "exp": 9_999_999_999_i64, "nonce": param("nonce"), "email": email,
            "email_verified": true,
        });
        let token = format!(
            "e30.{}.c2ln",
            Base64UrlUnpadded::encode_string(claims.to_string().as_bytes())
        );
        env.google.reset().await;
        Mock::given(method("POST"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"id_token": token})))
            .mount(&env.google)
            .await;
        // Everyone has a picture of their own there, but for a stranger.
        for who in ["sam@example.com", "alex@example.com"] {
            let bytes = [b"\x89PNG\r\n\x1a\n", who.as_bytes()].concat();
            Mock::given(method("GET"))
                .and(path(format!("/picture/{who}=s256-c")))
                .respond_with(ResponseTemplate::new(200).set_body_bytes(bytes))
                .mount(&env.google)
                .await;
        }
        let mut there = self.clone();
        there.cookie = format!("{}; {flow}", self.cookie);
        there
            .get(
                app,
                &format!("/api/auth/callback?code=c0de&state={}", param("state")),
            )
            .await
    }
}

fn task_space(name: &str) -> Value {
    json!({"changes": {"containers": [{"id": "same-id", "name": name, "updated_at": 1}]}})
}

#[tokio::test]
async fn two_people_are_in_at_once_and_each_gets_only_their_own() {
    let env = Env::with_passwords().await;
    let app = env.app();
    let alex = HOME.signed_in(&app, "alex", ALEX).await;
    let sam = AWAY.signed_in(&app, "sam", SAM).await;
    let push = |who: Browser, name: &'static str| {
        let app = app.clone();
        async move {
            let reply = who
                .json(&app, Method::POST, "/api/sync", task_space(name))
                .await;
            assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        }
    };
    tokio::join!(push(alex.clone(), "of Alex"), push(sam.clone(), "of Sam"));
    for (who, id, name) in [(&alex, "alex", "of Alex"), (&sam, "sam", "of Sam")] {
        let rows = who.get(&app, "/api/sync?since=0").await.json();
        let rows = rows["changes"]["containers"].as_array().unwrap().clone();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["name"], name);
        let session = who.session(&app).await;
        assert_eq!(session["person"]["id"], id);
        assert_eq!(session["people"].as_array().unwrap().len(), 1);
        assert_eq!(session["password"], true);
        assert_eq!(session["google"], Value::Null);
    }
    // Naming someone else opens nothing.
    let request = Request::builder()
        .uri("/api/sync?since=0")
        .header("host", HOST)
        .header("cookie", &sam.cookie)
        .header("x-block-person", "alex");
    let reply = app
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(reply.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn once_the_owner_has_a_password_no_address_gets_in_without_one() {
    let env = env().await;
    let app = env.app();
    assert_eq!(HOME.session(&app).await["login"], false);
    let set = json!({"password": ALEX});
    // Sam cannot turn it on, and a page elsewhere cannot either.
    let request = |id: &str| {
        Request::builder()
            .method(Method::PUT)
            .uri("/api/me/password")
            .header("host", LAN)
            .header("origin", LAN_ORIGIN)
            .header("content-type", "application/json")
            .header("x-block-person", id)
            .body(Body::from(set.to_string()))
            .unwrap()
    };
    let refused = app.clone().oneshot(request("sam")).await.unwrap();
    assert_eq!(refused.status(), StatusCode::FORBIDDEN);
    let reply = app.clone().oneshot(request("alex")).await.unwrap();
    assert_eq!(reply.status(), StatusCode::OK);
    // This browser stays in; every other one, the server's own computer included, is asked.
    let line = reply.headers()[header::SET_COOKIE].to_str().unwrap();
    assert!(line.starts_with(LAN_COOKIE) && line.contains("HttpOnly") && !line.contains("Secure"));
    let mut here = HOME;
    here.cookie = line.split(';').next().unwrap().into();
    here.person = "alex";
    assert_eq!(here.status(&app).await, StatusCode::OK);
    let mut local = HOME;
    (local.host, local.origin) = ("localhost:8080", "http://localhost:8080");
    for stranger in [HOME, AWAY, local] {
        let reply = stranger.get(&app, "/api/sync?since=0").await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
        assert_eq!(reply.json()["login_url"], "/api/auth/login");
        let session = stranger.session(&app).await;
        let nobody = json!({"login": true, "signed_in": false, "login_url": "/api/auth/login",
            "person": null, "people": []});
        assert_eq!(session, nobody);
    }
}

#[tokio::test]
async fn an_open_home_address_cannot_change_how_anyone_signs_in() {
    let env = Env::with_passwords().await;
    let app = env.google_app(None, Some(LAN));
    let session = HOME.session(&app).await;
    assert_eq!(session["login"], false);
    for (verb, uri) in [
        (Method::PUT, "/api/me/password"),
        (Method::POST, "/api/me/google"),
        (Method::DELETE, "/api/me/google"),
    ] {
        let request = Request::builder()
            .method(&verb)
            .uri(uri)
            .header("host", LAN)
            .header("origin", LAN_ORIGIN)
            .header("content-type", "application/json")
            .header("x-block-person", "sam")
            .body(Body::from(r#"{"password": "a new one for sam"}"#))
            .unwrap();
        let reply = app.clone().oneshot(request).await.unwrap();
        assert_eq!(reply.status(), StatusCode::FORBIDDEN, "{verb} {uri}");
    }
}

#[tokio::test]
async fn a_wrong_name_and_a_wrong_password_look_the_same_and_echo_nothing_raw() {
    let env = Env::with_passwords().await;
    let app = env.app();
    let page = HOME.get(&app, "/api/auth/login").await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(page.body.contains("Sign in to Block") && !page.body.contains("Google"));
    let policy = page.headers[header::CONTENT_SECURITY_POLICY]
        .to_str()
        .unwrap();
    assert!(policy.contains("frame-ancestors 'none'"));
    let mut said = Vec::new();
    for name in ["alex", "nobody", ""] {
        let reply = HOME.try_in(&app, name, "not the right one").await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{name}");
        assert!(reply.set_cookie(LAN_COOKIE).is_none());
        let filled = format!("value=\"{name}\"");
        assert!(reply.body.contains(&filled), "{}", reply.body);
        said.push(reply.body.replace(&filled, ""));
    }
    assert!(said.iter().all(|body| *body == said[0]));
    let reply = HOME.try_in(&app, "%22%3E%3Cscript%3E{error}", "x").await;
    assert!(!reply.body.contains("<script>") && reply.body.contains("&lt;script&gt;{error}"));
    assert_eq!(env.sessions().await, 0);
}

#[tokio::test]
async fn guessing_is_slowed_down_for_that_name_alone_wherever_it_comes_from() {
    let env = Env::with_passwords().await;
    let app = env.app();
    // Sent at once, they do not slip through together.
    let mut slow = 0;
    let mut set = tokio::task::JoinSet::new();
    for _ in 0..12 {
        let app = app.clone();
        set.spawn(async move { AWAY.try_in(&app, "alex", "a wrong guess").await.status });
    }
    while let Some(status) = set.join_next().await {
        slow += i32::from(status.unwrap() == StatusCode::TOO_MANY_REQUESTS);
    }
    assert_eq!(slow, 7);
    let right = HOME.try_in(&app, "Alex", ALEX).await;
    assert_eq!(right.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(
        right.body.contains("Try again in 1 minute."),
        "{}",
        right.body
    );
    HOME.signed_in(&app, "sam", SAM).await;
}

#[tokio::test]
async fn a_stranger_does_not_hold_up_a_browser_they_signed_in_with_before() {
    for place in [HOME, AWAY] {
        let env = Env::with_passwords().await;
        let app = env.app();
        let mut device = place.clone().signed_in(&app, "alex", ALEX).await;
        // Opening the app marks the browser, once.
        let opened = device.get(&app, "/api/auth/session").await;
        let name = if place.proxied {
            "__Host-block_device"
        } else {
            "block_device_8080"
        };
        let line = opened.set_cookie(name).unwrap();
        assert!(line.contains("HttpOnly") && line.contains("SameSite=Lax"));
        assert_eq!(line.contains("Secure"), place.proxied);
        let mark = opened.cookie(name);
        device.cookie = format!("{}; {mark}", device.cookie);
        let again = device.get(&app, "/api/auth/session").await;
        assert_eq!(again.set_cookie(name), None);
        let out = device
            .json(&app, Method::POST, "/api/auth/logout", json!({}))
            .await;
        assert_eq!(out.set_cookie(name), None);

        for _ in 0..6 {
            place.try_in(&app, "alex", "a wrong guess").await;
        }
        let stranger = place.try_in(&app, "alex", ALEX).await;
        assert_eq!(stranger.status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(stranger.headers[header::RETRY_AFTER], "30");

        // The mark alone opens nothing, and has a limit of its own.
        device.cookie = mark.clone();
        assert_eq!(device.status(&app).await, StatusCode::UNAUTHORIZED);
        device.person = "";
        for _ in 0..5 {
            let wrong = device.try_in(&app, "alex", "a wrong guess").await;
            assert_eq!(wrong.status, StatusCode::FORBIDDEN);
        }
        let held = device.try_in(&app, "alex", ALEX).await;
        assert_eq!(held.status, StatusCode::TOO_MANY_REQUESTS);

        // It counts for Alex alone, until Sam has signed in there too.
        for _ in 0..6 {
            place.try_in(&app, "sam", "a wrong guess").await;
        }
        let sam = device.try_in(&app, "sam", SAM).await;
        assert_eq!(sam.status, StatusCode::TOO_MANY_REQUESTS);
        // A made-up mark is no mark.
        let mut forged = place.clone();
        forged.cookie = format!("{name}=made-up");
        let forged = forged.try_in(&app, "alex", ALEX).await;
        assert_eq!(forged.status, StatusCode::TOO_MANY_REQUESTS);
    }
}

#[tokio::test]
async fn a_right_password_gets_in_on_a_known_browser_while_strangers_wait() {
    let env = Env::with_passwords().await;
    let app = env.app();
    let mut shared = HOME.signed_in(&app, "alex", ALEX).await;
    let mark = shared.get(&app, "/api/auth/session").await;
    let mark = mark.cookie("block_device_8080");
    // Sam signs in on the same browser, which keeps the one mark.
    let mut sam = HOME;
    sam.cookie = mark.clone();
    let mut sam = sam.signed_in(&app, "sam", SAM).await;
    sam.cookie = format!("{}; {mark}", sam.cookie);
    let opened = sam.get(&app, "/api/auth/session").await;
    assert_eq!(opened.cookie("block_device_8080"), mark);
    for name in ["alex", "sam"] {
        for _ in 0..6 {
            AWAY.try_in(&app, name, "a wrong guess").await;
        }
    }
    // Signed in, the password can be changed meanwhile.
    let new = "a new one for sam";
    let change = json!({"password": new, "current": SAM});
    let changed = sam.json(&app, Method::PUT, "/api/me/password", change);
    assert_eq!(changed.await.status, StatusCode::OK);
    shared.cookie = mark;
    shared.person = "";
    for (name, password) in [("alex", ALEX), ("sam", new)] {
        let out = AWAY.try_in(&app, name, password).await;
        assert_eq!(out.status, StatusCode::TOO_MANY_REQUESTS);
        shared.clone().signed_in(&app, name, password).await;
    }
}

#[tokio::test]
async fn one_visitor_cannot_go_on_with_other_names_and_cannot_pretend_to_be_others() {
    let env = Env::with_passwords().await;
    let tunnel = Tunnel::parse("192.168.1.5").unwrap();
    let app = visitor::told_to(env.app(), tunnel);
    let from = |peer, visitor| Browser {
        peer: Some(peer),
        visitor,
        ..AWAY
    };
    let guess = async |who: &Browser, n: usize| {
        let reply = who
            .try_in(&app, &format!("nobody{n}"), "a wrong guess")
            .await;
        reply.status
    };
    let tunnelled = from([192, 168, 1, 5], "203.0.113.9");
    for n in 0..20 {
        assert_eq!(guess(&tunnelled, n).await, StatusCode::FORBIDDEN);
    }
    assert_eq!(guess(&tunnelled, 20).await, StatusCode::TOO_MANY_REQUESTS);
    // Someone else through the same tunnel, or at home, goes on.
    from([192, 168, 1, 5], "203.0.113.10")
        .signed_in(&app, "sam", SAM)
        .await;
    let mut home = HOME;
    home.peer = Some([192, 168, 1, 7]);
    home.clone().signed_in(&app, "alex", ALEX).await;
    // What someone else says about the visitor does not use up that visitor's tries.
    let liar = from([192, 168, 1, 9], "203.0.113.10");
    for n in 30..55 {
        assert_eq!(guess(&liar, n).await, StatusCode::FORBIDDEN);
    }
    assert_eq!(
        guess(&from([192, 168, 1, 5], "203.0.113.10"), 60).await,
        StatusCode::FORBIDDEN
    );
    // Straight from home the address is the visitor's own.
    for n in 0..20 {
        assert_eq!(guess(&home, 100 + n).await, StatusCode::FORBIDDEN);
    }
    assert_eq!(guess(&home, 120).await, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn a_password_never_crosses_the_internet_in_the_clear_nor_from_another_site() {
    let env = Env::with_passwords().await;
    let app = env.app();
    let mut plain = AWAY;
    plain.origin = "http://block.example.com";
    assert_eq!(
        plain.try_in(&app, "alex", ALEX).await.status,
        StatusCode::FORBIDDEN
    );
    let mut foreign = AWAY;
    foreign.origin = "https://other.example.com";
    assert_eq!(
        foreign.try_in(&app, "alex", ALEX).await.status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(env.sessions().await, 0);
    let away = AWAY.signed_in(&app, "alex", ALEX).await;
    assert_eq!(away.status(&app).await, StatusCode::OK);
    // A sibling domain can set the plain cookie for the public address, so it counts for nothing.
    let home = HOME.signed_in(&app, "alex", ALEX).await;
    let mut tossed = AWAY;
    tossed.cookie = home.cookie.clone();
    tossed.person = "alex";
    assert_eq!(tossed.status(&app).await, StatusCode::UNAUTHORIZED);
    let foreign = Browser {
        origin: "http://192.168.1.10:9090",
        ..home
    };
    let push = foreign
        .json(&app, Method::POST, "/api/sync", task_space("x"))
        .await;
    assert_eq!(push.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn changing_a_password_takes_the_old_one_and_signs_out_the_other_devices() {
    let env = Env::with_passwords().await;
    let app = env.app();
    let here = HOME.signed_in(&app, "sam", SAM).await;
    let lost = AWAY.signed_in(&app, "sam", SAM).await;
    sqlx::query(
        "INSERT INTO push_subscriptions (endpoint, p256dh, auth, person_id, created_at)
         SELECT 'https://push.example/' || id, 'k', 'a', id, 1 FROM people",
    )
    .execute(&env.pool)
    .await
    .unwrap();
    let alex = HOME.signed_in(&app, "alex", ALEX).await;
    let change = |body: Value| here.json(&app, Method::PUT, "/api/me/password", body);
    let new = "a new one for sam";
    for (body, status, error) in [
        (json!({"password": new}), StatusCode::FORBIDDEN, "current"),
        (
            json!({"password": new, "current": ALEX}),
            StatusCode::FORBIDDEN,
            "current",
        ),
        (
            json!({"password": "short", "current": SAM}), // pragma: allowlist secret
            StatusCode::BAD_REQUEST,
            "length",
        ),
    ] {
        let reply = change(body).await;
        assert_eq!(
            (reply.status, &reply.json()["error"]),
            (status, &json!(error))
        );
    }
    let reply = change(json!({"password": new, "current": SAM})).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(here.status(&app).await, StatusCode::OK);
    assert_eq!(alex.status(&app).await, StatusCode::OK);
    assert_eq!(lost.status(&app).await, StatusCode::UNAUTHORIZED);
    let reminded: Vec<String> = sqlx::query_scalar("SELECT person_id FROM push_subscriptions")
        .fetch_all(&env.pool)
        .await
        .unwrap();
    assert_eq!(reminded, ["alex"]);
    assert_eq!(
        HOME.try_in(&app, "sam", SAM).await.status,
        StatusCode::FORBIDDEN
    );
    HOME.signed_in(&app, "sam", new).await;
    // Signing out ends this session alone.
    let out = alex
        .json(&app, Method::POST, "/api/auth/logout", json!({}))
        .await;
    assert!(out.set_cookie(LAN_COOKIE).unwrap().contains("Max-Age=0"));
    assert_eq!(alex.status(&app).await, StatusCode::UNAUTHORIZED);
    assert_eq!(here.status(&app).await, StatusCode::OK);
}

/// The picture of whoever is signed in, as Block serves it.
async fn picture_of(who: &Browser, app: &Router) -> Option<String> {
    let session = who.session(app).await;
    let hash = session["person"]["picture"].as_str()?.to_string();
    let url = format!("/api/people/{}/picture?v={hash}", who.person);
    let reply = who.get(app, &url).await;
    assert_eq!(reply.status, StatusCode::OK);
    Some(reply.body)
}

#[tokio::test]
async fn the_picture_of_google_is_taken_until_one_is_chosen_and_again_when_asked() {
    let env = Env::with_passwords().await;
    let app = env.google_app(None, None);
    let sam = AWAY.signed_in(&app, "sam", SAM).await;
    let ask = |email: &'static str| {
        let (sam, app, env) = (&sam, &app, &env);
        async move {
            let start = sam
                .json(app, Method::POST, "/api/me/google/picture", json!({}))
                .await;
            assert_eq!(start.status, StatusCode::OK, "{}", start.body);
            let url = start.json()["url"].as_str().unwrap().to_string();
            assert!(url.contains("login_hint=sam%40example.com") && !url.contains("prompt="));
            let flow = start.cookie("__Host-block_login");
            sam.come_back(app, env, &url, &flow, email).await
        }
    };
    let early = sam
        .json(&app, Method::POST, "/api/me/google/picture", json!({}))
        .await;
    assert_eq!(early.status, StatusCode::CONFLICT);

    sam.link(&app, &env, "sam@example.com").await;
    let google = picture_of(&sam, &app).await.unwrap();
    assert!(google.contains("sam@example.com"), "{google}");

    // Removed by hand, it stays away at the next sign-in, until it is asked for.
    let gone = sam
        .json(&app, Method::DELETE, "/api/me/picture", json!({}))
        .await;
    assert_eq!(gone.status, StatusCode::OK);
    let start = AWAY.get(&app, "/api/auth/google").await;
    let url = start.headers[header::LOCATION].to_str().unwrap();
    let flow = start.cookie("__Host-block_login");
    let back = AWAY
        .come_back(&app, &env, url, &flow, "sam@example.com")
        .await;
    assert_eq!(back.headers[header::LOCATION], "/");
    assert_eq!(picture_of(&sam, &app).await, None);

    let other = ask("alex@example.com").await;
    assert_eq!(other.status, StatusCode::CONFLICT);
    assert!(other.body.contains("not the Google account"));
    assert_eq!(picture_of(&sam, &app).await, None);
    let taken = ask("sam@example.com").await;
    assert_eq!(taken.headers[header::LOCATION], "/#/settings/account");
    assert_eq!(picture_of(&sam, &app).await, Some(google));
    // Nobody else's changed.
    let alex = AWAY.signed_in(&app, "alex", ALEX).await;
    assert_eq!(picture_of(&alex, &app).await, None);
    // One whose picture cannot be had is linked all the same.
    let linked = alex.link(&app, &env, "stranger@example.com").await;
    assert_eq!(linked.headers[header::LOCATION], "/#/settings/account");
    assert_eq!(picture_of(&alex, &app).await, None);
}

#[tokio::test]
async fn google_opens_the_account_it_was_linked_to_and_no_other() {
    let env = Env::with_passwords().await;
    let app = env.google_app(None, None);
    // Nobody has linked one, so the page does not offer it.
    assert!(
        !AWAY
            .get(&app, "/api/auth/login")
            .await
            .body
            .contains("Google")
    );
    let sam = AWAY.signed_in(&app, "sam", SAM).await;
    let alex = AWAY.signed_in(&app, "alex", ALEX).await;
    // Google comes back to the public address only.
    let home = HOME.signed_in(&app, "sam", SAM).await;
    let reply = home
        .json(&app, Method::POST, "/api/me/google", json!({}))
        .await;
    assert_eq!(reply.json()["error"], "address");

    let linked = sam.link(&app, &env, "Sam@example.com").await;
    assert_eq!(linked.headers[header::LOCATION], "/#/settings/account");
    assert_eq!(sam.session(&app).await["email"], "sam@example.com");
    let taken = alex.link(&app, &env, "sam@example.com").await;
    assert_eq!(taken.status, StatusCode::CONFLICT);
    assert!(taken.body.contains("someone else here uses it"));
    assert_eq!(alex.session(&app).await["email"], Value::Null);

    // A new browser, straight from Google.
    let page = AWAY.get(&app, "/api/auth/login").await;
    assert!(page.body.contains(&format!("{PUBLIC}/api/auth/google")));
    let start = AWAY.get(&app, "/api/auth/google").await;
    let url = start.headers[header::LOCATION].to_str().unwrap();
    let flow = start.cookie("__Host-block_login");
    let back = AWAY
        .come_back(&app, &env, url, &flow, "sam@example.com")
        .await;
    let mut new = AWAY;
    new.cookie = back.cookie(SECURE_COOKIE);
    new.person = "sam";
    assert_eq!(new.session(&app).await["person"]["id"], "sam");
    let stranger = AWAY
        .come_back(&app, &env, url, &flow, "stranger@example.com")
        .await;
    assert_eq!(stranger.status, StatusCode::FORBIDDEN);

    // Taking the account off ends what began with it, but not where that is done.
    let other = AWAY
        .come_back(&app, &env, url, &flow, "sam@example.com")
        .await;
    let mut other_browser = AWAY;
    other_browser.cookie = other.cookie(SECURE_COOKIE);
    let off = new
        .json(&app, Method::DELETE, "/api/me/google", json!({}))
        .await;
    assert_eq!(off.status, StatusCode::OK, "{}", off.body);
    assert_eq!(new.session(&app).await["email"], Value::Null);
    assert_eq!(new.session(&app).await["person"]["id"], "sam");
    assert_eq!(other_browser.status(&app).await, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn an_account_is_linked_only_to_who_started_it_and_is_still_signed_in() {
    let env = Env::with_passwords().await;
    let app = env.google_app(None, None);
    let sam = AWAY.signed_in(&app, "sam", SAM).await;
    let start = sam
        .json(&app, Method::POST, "/api/me/google", json!({}))
        .await;
    let url = start.json()["url"].as_str().unwrap().to_string();
    let flow = start.cookie("__Host-block_login");
    let alex = AWAY.signed_in(&app, "alex", ALEX).await;
    for who in [&alex, &AWAY] {
        let reply = who
            .come_back(&app, &env, &url, &flow, "sam@example.com")
            .await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST);
        assert!(reply.set_cookie(SECURE_COOKIE).is_none());
    }
    let everyone = env.people.all().await.unwrap();
    assert!(everyone.iter().all(|person| person.email.is_none()));
}

#[tokio::test]
async fn nobody_can_lock_themselves_out_by_taking_google_off() {
    let env = env().await;
    env.people
        .set_email("sam", Some("sam@example.com"))
        .await
        .unwrap();
    let app = env.google_app(Some("alex@example.com"), None);
    for (id, email, error) in [
        ("sam", "sam@example.com", "password"),
        ("alex", "alex@example.com", "server"),
    ] {
        // Without any password the address goes straight to Google, as before.
        let start = AWAY.get(&app, "/api/auth/google").await;
        let url = start.headers[header::LOCATION].to_str().unwrap();
        let flow = start.cookie("__Host-block_login");
        let mut who = AWAY;
        let back = AWAY.come_back(&app, &env, url, &flow, email).await;
        who.cookie = back.cookie(SECURE_COOKIE);
        who.person = id;
        if error == "server" {
            let body = json!({"password": ALEX});
            let set = who.json(&app, Method::PUT, "/api/me/password", body).await;
            assert_eq!(set.status, StatusCode::OK, "{}", set.body);
            assert_eq!(who.session(&app).await["google"]["fixed"], true);
        }
        let off = who
            .json(&app, Method::DELETE, "/api/me/google", json!({}))
            .await;
        assert_eq!(off.status, StatusCode::CONFLICT);
        assert_eq!(off.json()["error"], error);
    }
}

#[tokio::test]
async fn a_password_from_the_shell_replaces_a_forgotten_one_on_a_running_server() {
    let env = Env::with_passwords().await;
    let app = env.app();
    let sam = HOME.signed_in(&app, "sam", SAM).await;
    let hash = block::password::hash("made in the shell".into()).await;
    env.people
        .set_password("sam", &hash.unwrap(), None)
        .await
        .unwrap();
    assert_eq!(sam.status(&app).await, StatusCode::UNAUTHORIZED);
    HOME.signed_in(&app, "sam", "made in the shell").await;
}

/// The server does this whenever it starts with Google set up, also before anyone linked one.
#[tokio::test]
async fn a_restart_keeps_the_sessions_of_passwords() {
    let env = Env::with_passwords().await;
    let app = env.app();
    let sam = HOME.signed_in(&app, "sam", SAM).await;
    env.people.end_sessions_of_strangers().await.unwrap();
    assert_eq!(sam.status(&app).await, StatusCode::OK);
}
