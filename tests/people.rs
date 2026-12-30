//! Several people on one install: the configuration, who a request is, and separate files.

use block::people::{self, Spec};

fn spec(id: &str, name: &str, email: Option<&str>) -> Spec {
    Spec {
        id: id.into(),
        name: name.into(),
        email: email.map(Into::into),
    }
}

const TWO: &str = "alex:Alex:Alex@example.com, sam:Sam:sam@example.com";

#[test]
fn people_are_read_with_the_owner_first_and_emails_in_lower_case() {
    assert_eq!(
        people::parse(Some(TWO), None).unwrap(),
        [
            spec("alex", "Alex", Some("alex@example.com")),
            spec("sam", "Sam", Some("sam@example.com")),
        ]
    );
    assert_eq!(
        people::parse(Some("alex:Alex,sam:Sam,"), None).unwrap(),
        [spec("alex", "Alex", None), spec("sam", "Sam", None)]
    );
    for unset in [None, Some(""), Some("  "), Some(",")] {
        assert!(
            people::parse(unset, Some("alex@example.com"))
                .unwrap()
                .is_empty()
        );
    }
}

#[test]
fn the_allowed_email_supplies_the_owners() {
    for list in ["alex:Alex,sam:Sam", "alex:Alex:ALEX@example.com,sam:Sam"] {
        let people = people::parse(Some(list), Some("Alex@example.com")).unwrap();
        assert_eq!(people[0].email.as_deref(), Some("alex@example.com"));
        assert_eq!(people[1].email, None);
    }
}

#[test]
fn a_bad_or_contradictory_list_is_refused() {
    let long = format!("{}:Long", "a".repeat(33));
    let cases = [
        ("alex", None, "alex"),
        ("alex:", None, "name"),
        ("Alex:Alex", None, "id"),
        ("../x:X", None, "id"),
        (long.as_str(), None, "id"),
        ("alex:Alex:a@example.com:more", None, "alex"),
        ("alex:Alex:nobody", None, "email"),
        ("alex:Alex,alex:Sam", None, "twice"),
        (
            "alex:Alex:a@example.com,sam:Sam:A@example.com",
            None,
            "twice",
        ),
        (
            "alex:Alex:alex@example.com",
            Some("sam@example.com"),
            "BLOCK_LOGIN_EMAIL",
        ),
        (
            "alex:Alex,sam:Sam:sam@example.com",
            Some("sam@example.com"),
            "twice",
        ),
    ];
    for (list, email, part) in cases {
        let error = people::parse(Some(list), email).unwrap_err().to_string();
        assert!(error.contains("BLOCK_PEOPLE"), "{list}: {error}");
        assert!(error.contains(part), "{list}: {error}");
    }
}

mod routes {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use axum::Router;
    use axum::body::Body;
    use axum::http::{Method, Request, StatusCode, header};
    use base64ct::{Base64UrlUnpadded, Encoding};
    use block::login::{Endpoints, Login, Values};
    use block::people::{self, People};
    use block::push;
    use http_body_util::BodyExt;
    use serde_json::{Value, json};
    use sqlx::SqlitePool;
    use tokio::task::JoinSet;
    use tower::ServiceExt;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::TWO;

    const ORIGIN: &str = "https://block.example.com";
    const HOME: &str = "192.168.1.10:8080";
    const ALEX: (&str, &str) = ("x-block-person", "alex");
    const SAM: (&str, &str) = ("x-block-person", "sam");
    const DATA: [(Method, &str); 7] = [
        (Method::GET, "/api/sync?since=0"),
        (Method::POST, "/api/sync"),
        (Method::POST, "/api/clickup/sync"),
        (Method::GET, "/api/push/key"),
        (Method::POST, "/api/push/subscribe"),
        (Method::POST, "/api/push/unsubscribe"),
        (Method::GET, "/api/not/a/route"),
    ];
    const SUBSCRIPTION: &str =
        r#"{"endpoint": "https://push.example.com/1", "keys": {"p256dh": "k", "auth": "a"}}"#;

    struct Env {
        google: MockServer,
        people: People,
        dir: tempfile::TempDir,
    }

    async fn env(list: Option<&str>) -> Env {
        let dir = tempfile::tempdir().unwrap();
        Env {
            google: MockServer::start().await,
            people: open(&dir, list).await,
            dir,
        }
    }

    async fn open(dir: &tempfile::TempDir, list: Option<&str>) -> People {
        let specs = people::parse(list, None).unwrap();
        People::open(&dir.path().join("block.db"), specs)
            .await
            .unwrap()
    }

    fn values() -> Values {
        Values {
            public_url: Some(ORIGIN.into()),
            client_id: Some("fake-client-id".into()),
            client_secret: Some("fake-client-secret".into()),
            open_hosts: Some(HOME.into()),
            ..Values::default()
        }
    }

    impl Env {
        /// Without sign-in.
        fn app(&self) -> Router {
            block::server::router_people(self.people.clone(), None, 0, None, None)
        }

        /// With sign-in for the people of `list`.
        fn login_app(&self, list: &str) -> Router {
            let specs = people::parse(Some(list), None).unwrap();
            let endpoints = Endpoints {
                auth: format!("{}/auth", self.google.uri()),
                token: format!("{}/token", self.google.uri()),
            };
            let login = Login::configure_for(values(), &specs, endpoints).unwrap();
            assert!(login.is_some());
            block::server::router_people(self.people.clone(), None, 0, None, login)
        }

        /// Signs in as `email` and gives the session cookie.
        async fn sign_in(&self, app: &Router, email: &str) -> String {
            let reply = send(app, Method::GET, "/api/auth/login", &[], "").await;
            let location = reply.location;
            let flow = reply.cookie.unwrap();
            let url = reqwest::Url::parse(&location).unwrap();
            let param = |name: &str| {
                url.query_pairs()
                    .find(|(key, _)| key == name)
                    .map(|(_, value)| value.into_owned())
                    .unwrap()
            };
            let claims = json!({
                "iss": "https://accounts.google.com",
                "aud": "fake-client-id",
                "exp": push::now_ms() / 1000 + 3600,
                "nonce": param("nonce"),
                "email": email,
                "email_verified": true,
            });
            let part = Base64UrlUnpadded::encode_string(claims.to_string().as_bytes());
            self.google.reset().await;
            Mock::given(method("POST"))
                .and(path("/token"))
                .respond_with(
                    ResponseTemplate::new(200)
                        .set_body_json(json!({"id_token": format!("h.{part}.s")})),
                )
                .mount(&self.google)
                .await;
            let uri = format!("/api/auth/callback?code=c&state={}", param("state"));
            let reply = send(app, Method::GET, &uri, &[("cookie", &flow)], "").await;
            reply
                .cookie
                .filter(|cookie| cookie.starts_with("__Host-block_session="))
                .unwrap_or_default()
        }
    }

    struct Reply {
        status: StatusCode,
        location: String,
        /// The first cookie set, as `name=value`.
        cookie: Option<String>,
        body: Value,
    }

    async fn send(
        app: &Router,
        verb: Method,
        uri: &str,
        headers: &[(&str, &str)],
        body: &str,
    ) -> Reply {
        let mut request = Request::builder().method(verb).uri(uri);
        request = request.header("content-type", "application/json");
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let response = app
            .clone()
            .oneshot(request.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        let text = |name: header::HeaderName| {
            response
                .headers()
                .get(name)
                .map(|v| v.to_str().unwrap().to_string())
        };
        let status = response.status();
        let location = text(header::LOCATION).unwrap_or_default();
        let cookie = text(header::SET_COOKIE).map(|line| line.split(';').next().unwrap().into());
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        Reply {
            status,
            location,
            cookie,
            body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        }
    }

    fn tag(id: &str) -> String {
        json!({"changes": {"tags": [{"id": id, "name": id, "updated_at": 1}]}}).to_string()
    }

    async fn write(app: &Router, headers: &[(&str, &str)], id: &str) -> Reply {
        send(app, Method::POST, "/api/sync", headers, &tag(id)).await
    }

    /// The ids of the tags a pull gives.
    async fn tags(app: &Router, headers: &[(&str, &str)]) -> Vec<String> {
        let reply = send(app, Method::GET, "/api/sync?since=0", headers, "").await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        reply.body["changes"]["tags"]
            .as_array()
            .map(|rows| {
                rows.iter()
                    .map(|row| row["id"].as_str().unwrap().into())
                    .collect()
            })
            .unwrap_or_default()
    }

    fn pool(people: &People, person: usize) -> &SqlitePool {
        people.members()[person].pool.as_ref().unwrap()
    }

    async fn stored(env: &Env, person: usize, table: &str) -> i64 {
        let sql = format!("SELECT COUNT(*) FROM {table}");
        sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
            .fetch_one(pool(&env.people, person))
            .await
            .unwrap()
    }

    fn assert_person_refused(reply: &Reply, what: &str) {
        assert_eq!(reply.status, StatusCode::CONFLICT, "{what}");
        assert_eq!(reply.body, json!({"error": "person"}), "{what}");
    }

    fn person(id: &str, name: &str, owner: bool) -> Value {
        json!({"id": id, "name": name, "owner": owner})
    }

    #[tokio::test]
    async fn one_persons_writes_never_reach_the_other() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        assert_eq!(write(&app, &[ALEX], "a").await.status, StatusCode::OK);
        assert_eq!(write(&app, &[SAM], "s").await.status, StatusCode::OK);
        assert_eq!(tags(&app, &[ALEX]).await, ["a"]);
        assert_eq!(tags(&app, &[SAM]).await, ["s"]);
        assert!(env.dir.path().join("people/sam.db").exists());
        assert!(!env.dir.path().join("people/alex.db").exists());
    }

    #[tokio::test]
    async fn several_people_must_be_named_on_every_data_route() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        let cases: [&[(&str, &str)]; 4] = [
            &[],
            &[("x-block-person", "kim")],
            &[("x-block-person", "")],
            &[ALEX, SAM],
        ];
        for (verb, uri) in DATA {
            for headers in cases {
                let body = if uri == "/api/sync" {
                    tag("x")
                } else {
                    SUBSCRIPTION.into()
                };
                let reply = send(&app, verb.clone(), uri, headers, &body).await;
                assert_person_refused(&reply, &format!("{verb} {uri} {headers:?}"));
            }
        }
        for at in 0..2 {
            assert_eq!(stored(&env, at, "tags").await, 0);
            assert_eq!(stored(&env, at, "push_subscriptions").await, 0);
            assert_eq!(stored(&env, at, "push_vapid").await, 0);
        }
        let health = send(&app, Method::GET, "/api/health", &[], "").await;
        assert_eq!(health.status, StatusCode::OK);
    }

    #[tokio::test]
    async fn one_named_person_may_be_left_out_but_not_replaced() {
        let env = env(Some("alex:Alex")).await;
        let app = env.app();
        assert_eq!(write(&app, &[], "a").await.status, StatusCode::OK);
        assert_eq!(write(&app, &[ALEX], "b").await.status, StatusCode::OK);
        assert_person_refused(&write(&app, &[SAM], "c").await, "sam");
        assert_eq!(stored(&env, 0, "tags").await, 2);
    }

    #[tokio::test]
    async fn without_people_everything_is_as_before() {
        let env = env(None).await;
        let app = env.app();
        assert_eq!(write(&app, &[], "a").await.status, StatusCode::OK);
        assert_eq!(tags(&app, &[]).await, ["a"]);
        // Nobody has a name, so a client that names someone is wrong.
        assert_person_refused(&write(&app, &[SAM], "b").await, "sam");
        let session = send(&app, Method::GET, "/api/auth/session", &[], "").await;
        assert_eq!(
            session.body,
            json!({"login": false, "signed_in": false, "person": null, "people": []})
        );
        assert!(!env.dir.path().join("people").exists());
    }

    #[tokio::test]
    async fn the_session_answer_lists_everyone_without_sign_in() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        let everyone = json!([person("alex", "Alex", true), person("sam", "Sam", false)]);
        let cases: [(&[(&str, &str)], Value); 3] = [
            (&[], Value::Null),
            (&[("x-block-person", "kim")], Value::Null),
            (&[SAM], person("sam", "Sam", false)),
        ];
        for (headers, chosen) in cases {
            let reply = send(&app, Method::GET, "/api/auth/session", headers, "").await;
            assert_eq!(
                reply.body,
                json!({"login": false, "signed_in": false, "person": chosen, "people": everyone})
            );
        }
    }

    #[tokio::test]
    async fn a_push_for_another_database_writes_nothing() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        let pulled = send(&app, Method::GET, "/api/sync?since=0", &[SAM], "").await;
        let sam = pulled.body["db_id"].as_str().unwrap().to_string();
        let wrong = write(&app, &[ALEX, ("x-block-db", &sam)], "a").await;
        assert_eq!(wrong.status, StatusCode::CONFLICT);
        assert_eq!(wrong.body, json!({"error": "database"}));
        assert_eq!(stored(&env, 0, "tags").await, 0);
        let right = write(&app, &[SAM, ("x-block-db", &sam)], "s").await;
        assert_eq!(right.status, StatusCode::OK);
        assert_eq!(stored(&env, 1, "tags").await, 1);
    }

    #[tokio::test]
    async fn adding_a_second_person_keeps_the_owners_file_and_its_id() {
        let env = env(None).await;
        let app = env.app();
        write(&app, &[], "a").await;
        let before = send(&app, Method::GET, "/api/sync?since=0", &[], "").await;
        env.people.owner().close().await;

        let people = open(&env.dir, Some(TWO)).await;
        let app = block::server::router_people(people, None, 0, None, None);
        let after = send(&app, Method::GET, "/api/sync?since=0", &[ALEX], "").await;
        assert_eq!(after.body, before.body);
        let other = send(&app, Method::GET, "/api/sync?since=0", &[SAM], "").await;
        assert_ne!(other.body["db_id"], before.body["db_id"]);
        assert_eq!(other.body["changes"]["tags"], Value::Null);
    }

    #[tokio::test]
    async fn a_subscription_belongs_to_the_last_person_who_made_it() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        let url = "/api/push/subscribe";
        send(&app, Method::POST, url, &[ALEX], SUBSCRIPTION).await;
        assert_eq!(stored(&env, 0, "push_subscriptions").await, 1);
        assert_eq!(stored(&env, 1, "push_subscriptions").await, 0);
        let reply = send(&app, Method::POST, url, &[SAM], SUBSCRIPTION).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(stored(&env, 0, "push_subscriptions").await, 0);
        assert_eq!(stored(&env, 1, "push_subscriptions").await, 1);
    }

    #[tokio::test]
    async fn the_push_key_is_the_owners_for_everyone() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        let alex = send(&app, Method::GET, "/api/push/key", &[ALEX], "").await;
        let sam = send(&app, Method::GET, "/api/push/key", &[SAM], "").await;
        assert_eq!(alex.body, sam.body);
        assert_eq!(stored(&env, 1, "push_vapid").await, 0);
    }

    #[tokio::test]
    async fn only_the_owner_reaches_clickup() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        let url = "/api/clickup/sync";
        let sam = send(&app, Method::POST, url, &[SAM], "").await;
        assert_eq!(sam.status, StatusCode::FORBIDDEN);
        let alex = send(&app, Method::POST, url, &[ALEX], "").await;
        assert_eq!(alex.status, StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn two_people_signing_in_get_their_own_data() {
        let env = env(Some(TWO)).await;
        let app = env.login_app(TWO);
        let alex = env.sign_in(&app, "alex@example.com").await;
        let sam = env.sign_in(&app, "Sam@example.com").await;
        let as_alex = [("cookie", alex.as_str()), ALEX];
        let as_sam = [("cookie", sam.as_str()), SAM];
        assert_eq!(write(&app, &as_alex, "a").await.status, StatusCode::OK);
        assert_eq!(write(&app, &as_sam, "s").await.status, StatusCode::OK);
        assert_eq!(tags(&app, &as_alex).await, ["a"]);
        assert_eq!(tags(&app, &as_sam).await, ["s"]);
        // Sessions stay with the owner.
        assert_eq!(stored(&env, 0, "login_sessions").await, 2);
        assert_eq!(stored(&env, 1, "login_sessions").await, 0);

        let session = send(&app, Method::GET, "/api/auth/session", &as_sam[..1], "").await;
        let me = person("sam", "Sam", false);
        assert_eq!(
            session.body,
            json!({"login": true, "signed_in": true, "email": "sam@example.com",
                   "person": me, "people": [me]})
        );
        let spoofed = [("cookie", sam.as_str()), ALEX];
        let session = send(&app, Method::GET, "/api/auth/session", &spoofed, "").await;
        assert_eq!(session.body["person"], me);
    }

    #[tokio::test]
    async fn the_header_never_selects_someone_else_on_a_login_host() {
        let env = env(Some(TWO)).await;
        let app = env.login_app(TWO);
        let sam = env.sign_in(&app, "sam@example.com").await;
        let cookie = ("cookie", sam.as_str());
        for (verb, uri) in DATA {
            for headers in [&[cookie, ALEX][..], &[cookie], &[cookie, SAM, ALEX]] {
                let body = if uri == "/api/sync" {
                    tag("x")
                } else {
                    SUBSCRIPTION.into()
                };
                let reply = send(&app, verb.clone(), uri, headers, &body).await;
                assert_person_refused(&reply, &format!("{verb} {uri} {headers:?}"));
            }
        }
        for at in 0..2 {
            assert_eq!(stored(&env, at, "tags").await, 0);
            assert_eq!(stored(&env, at, "push_subscriptions").await, 0);
        }
    }

    #[tokio::test]
    async fn signed_out_nothing_is_told_and_the_header_opens_nothing() {
        let env = env(Some(TWO)).await;
        let app = env.login_app(TWO);
        let session = send(&app, Method::GET, "/api/auth/session", &[ALEX], "").await;
        assert_eq!(
            session.body,
            json!({"login": true, "signed_in": false, "person": null, "people": []})
        );
        for (verb, uri) in DATA {
            let reply = send(&app, verb.clone(), uri, &[ALEX], "{}").await;
            assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{verb} {uri}");
        }
    }

    #[tokio::test]
    async fn a_home_address_selects_by_header_unless_a_proxy_was_in_between() {
        let env = env(Some(TWO)).await;
        let app = env.login_app(TWO);
        let home = ("host", HOME);
        assert_eq!(write(&app, &[home, SAM], "s").await.status, StatusCode::OK);
        assert_eq!(stored(&env, 1, "tags").await, 1);
        assert_person_refused(&write(&app, &[home], "x").await, "unnamed");
        let proxied = [home, SAM, ("x-forwarded-for", "192.0.2.1")];
        assert_eq!(
            write(&app, &proxied, "y").await.status,
            StatusCode::UNAUTHORIZED
        );
        let session = send(&app, Method::GET, "/api/auth/session", &[home], "").await;
        assert_eq!(session.body["login"], false);
        assert_eq!(session.body["people"].as_array().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_session_of_a_removed_email_ends_and_that_account_stays_out() {
        let env = env(Some(TWO)).await;
        let app = env.login_app(TWO);
        let sam = env.sign_in(&app, "sam@example.com").await;
        let app = env.login_app("alex:Alex:alex@example.com,sam:Sam");
        let headers = [("cookie", sam.as_str()), SAM];
        let reply = send(&app, Method::GET, "/api/sync?since=0", &headers, "").await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
        let session = send(&app, Method::GET, "/api/auth/session", &headers, "").await;
        assert_eq!(session.body["signed_in"], false);
        assert_eq!(env.sign_in(&app, "sam@example.com").await, "");
    }

    #[test]
    fn people_emails_alone_do_not_turn_sign_in_on() {
        let specs = people::parse(Some(TWO), None).unwrap();
        let configure = |values: Values, list| {
            let specs = people::parse(Some(list), None).unwrap();
            Login::configure_for(values, &specs, Endpoints::default())
        };
        let off = Login::configure_for(Values::default(), &specs, Endpoints::default());
        assert!(off.unwrap().is_none());
        assert!(configure(values(), TWO).unwrap().is_some());
        let error = |result: anyhow::Result<Option<Login>>| result.err().unwrap().to_string();
        let nobody = error(configure(values(), "alex:Alex,sam:Sam"));
        assert!(nobody.contains("BLOCK_LOGIN_EMAIL"), "{nobody}");
        let required = Values {
            required: Some("true".into()),
            ..Values::default()
        };
        let required = error(configure(required, TWO));
        assert!(required.contains("BLOCK_PUBLIC_URL"), "{required}");
    }

    /// Records which title went to which endpoint.
    #[derive(Default)]
    struct Fake {
        sent: Mutex<Vec<(String, String)>>,
        /// An endpoint whose sends never return.
        hangs: Option<&'static str>,
        /// Run once, during the first send: a browser moving while a tick is under way.
        during: Mutex<Option<(SqlitePool, String)>>,
    }

    impl push::Sender for Fake {
        async fn send(
            &self,
            sub: &push::Subscription,
            payload: &str,
        ) -> Result<(), push::SendError> {
            if self.hangs.is_some_and(|end| sub.endpoint.ends_with(end)) {
                std::future::pending::<()>().await;
            }
            let payload: Value = serde_json::from_str(payload).unwrap();
            let title = payload["title"].as_str().unwrap().to_string();
            self.sent
                .lock()
                .unwrap()
                .push((sub.endpoint.clone(), title));
            let during = self.during.lock().unwrap().take();
            if let Some((pool, endpoint)) = during {
                push::delete_subscription(&pool, &endpoint).await.unwrap();
            }
            Ok(())
        }
    }

    impl Fake {
        /// Waits until `count` pushes were sent and gives them in a fixed order.
        async fn sent(&self, count: usize) -> Vec<(String, String)> {
            for _ in 0..500 {
                let mut sent = self.sent.lock().unwrap().clone();
                if sent.len() >= count {
                    sent.sort();
                    return sent;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            panic!("fewer than {count} pushes: {:?}", self.sent.lock().unwrap());
        }
    }

    /// The push loop as `block serve` runs it, until the test ends.
    fn push_loop(people: &People, fake: &Arc<Fake>) -> JoinSet<()> {
        let mut tasks = JoinSet::new();
        let every = Duration::from_millis(20);
        tasks.spawn(push::run(people.pools(), fake.clone(), every));
        tasks
    }

    /// A due reminder titled `name`.
    async fn due(app: &Router, header: (&str, &str), name: &str) {
        let reminder = json!({"changes": {"reminders": [{"id": name, "title": name, "kind": "at",
            "at_ms": push::now_ms() - 1000, "updated_at": 1}]}});
        let body = reminder.to_string();
        let pushed = send(app, Method::POST, "/api/sync", &[header], &body).await;
        assert_eq!(pushed.status, StatusCode::OK, "{}", pushed.body);
    }

    fn endpoint(name: &str) -> String {
        format!("https://push.example.com/{name}")
    }

    async fn subscribe(app: &Router, header: (&str, &str), name: &str) -> Reply {
        let body = json!({"endpoint": endpoint(name), "keys": {"p256dh": "k", "auth": "a"}});
        let url = "/api/push/subscribe";
        send(app, Method::POST, url, &[header], &body.to_string()).await
    }

    fn pushed(name: &str, title: &str) -> (String, String) {
        (endpoint(name), title.into())
    }

    #[tokio::test]
    async fn reminders_reach_only_their_persons_browsers() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        for (header, name) in [(ALEX, "a"), (SAM, "s")] {
            due(&app, header, name).await;
            subscribe(&app, header, name).await;
        }
        let fake = Arc::new(Fake::default());
        let _loop = push_loop(&env.people, &fake);
        assert_eq!(fake.sent(2).await, [pushed("a", "a"), pushed("s", "s")]);
    }

    #[tokio::test]
    async fn one_persons_failure_does_not_stop_the_others_reminders() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        due(&app, SAM, "s").await;
        subscribe(&app, SAM, "s").await;
        pool(&env.people, 0).close().await;
        let fake = Arc::new(Fake::default());
        let _loop = push_loop(&env.people, &fake);
        assert_eq!(fake.sent(1).await, [pushed("s", "s")]);
    }

    #[tokio::test]
    async fn a_hanging_push_service_holds_up_only_its_person() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        for (header, name) in [(ALEX, "a"), (SAM, "s")] {
            due(&app, header, name).await;
            subscribe(&app, header, name).await;
        }
        let fake = Arc::new(Fake {
            hangs: Some("/a"),
            ..Fake::default()
        });
        let _loop = push_loop(&env.people, &fake);
        assert_eq!(fake.sent(1).await, [pushed("s", "s")]);
        // And again at a later tick, while the first one still hangs.
        due(&app, SAM, "later").await;
        assert_eq!(fake.sent(2).await, [pushed("s", "later"), pushed("s", "s")]);
    }

    #[tokio::test]
    async fn a_browser_that_moved_during_a_tick_gets_nothing_more() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        due(&app, ALEX, "a").await;
        subscribe(&app, ALEX, "1").await;
        subscribe(&app, ALEX, "2").await;
        let fake = Fake::default();
        *fake.during.lock().unwrap() = Some((pool(&env.people, 0).clone(), endpoint("2")));
        push::tick(pool(&env.people, 0), &fake, push::now_ms())
            .await
            .unwrap();
        assert_eq!(*fake.sent.lock().unwrap(), [pushed("1", "a")]);
    }

    /// Which of the two people hold the endpoint.
    async fn holders(people: &People, name: &str) -> Vec<usize> {
        let mut found = Vec::new();
        for at in 0..2 {
            let subscriptions = push::subscriptions(pool(people, at)).await.unwrap();
            if subscriptions.iter().any(|s| s.endpoint == endpoint(name)) {
                found.push(at);
            }
        }
        found
    }

    #[tokio::test]
    async fn two_people_taking_one_browser_at_once_leave_it_with_one() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        for turn in 0..20 {
            let name = turn.to_string();
            tokio::join!(subscribe(&app, ALEX, &name), subscribe(&app, SAM, &name));
            assert_eq!(holders(&env.people, &name).await.len(), 1, "turn {turn}");
        }
    }

    async fn saved(people: &People, at: usize, name: &str, when: i64) {
        let subscription = push::Subscription {
            endpoint: endpoint(name),
            p256dh: "k".into(),
            auth: "a".into(),
        };
        push::save_subscription(pool(people, at), &subscription, when)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn a_person_who_returns_does_not_take_a_moved_browser_back() {
        let env = env(Some(TWO)).await;
        saved(&env.people, 1, "moved", 1).await;
        saved(&env.people, 0, "kept", 1).await;
        saved(&env.people, 1, "kept", 2).await;
        // Sam is away while alex takes one browser and confirms the other.
        let alone = open(&env.dir, Some("alex:Alex")).await;
        saved(&alone, 0, "moved", 3).await;
        saved(&alone, 0, "kept", 4).await;
        let back = open(&env.dir, Some(TWO)).await;
        assert_eq!(holders(&back, "moved").await, [0]);
        assert_eq!(holders(&back, "kept").await, [0]);
    }

    #[tokio::test]
    async fn a_database_failing_later_does_not_stop_others_subscribing() {
        let env = env(Some(TWO)).await;
        let app = env.app();
        assert_eq!(subscribe(&app, SAM, "moved").await.status, StatusCode::OK);
        pool(&env.people, 1).close().await;
        let reply = subscribe(&app, ALEX, "moved").await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        // Sam's file still holds it, so the next start must leave it with alex, who came last.
        let back = open(&env.dir, Some(TWO)).await;
        assert_eq!(holders(&back, "moved").await, [0]);
    }

    const THREE: &str = "alex:Alex,sam:Sam,kim:Kim";

    #[tokio::test]
    async fn a_damaged_file_takes_only_its_person_offline() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("people")).unwrap();
        let damaged = dir.path().join("people/sam.db");
        std::fs::write(&damaged, "no database".repeat(200)).unwrap();
        let people = open(&dir, Some(THREE)).await;
        let app = block::server::router_people(people.clone(), None, 0, None, None);
        for (verb, url) in DATA {
            let reply = send(&app, verb, url, &[SAM], "{}").await;
            assert_eq!(reply.status, StatusCode::SERVICE_UNAVAILABLE, "{url}");
            assert_eq!(reply.body, json!({"error": "unavailable"}), "{url}");
        }
        let kim = ("x-block-person", "kim");
        assert_eq!(write(&app, &[kim], "k").await.status, StatusCode::OK);
        assert_eq!(subscribe(&app, ALEX, "a").await.status, StatusCode::OK);
        let session = send(&app, Method::GET, "/api/auth/session", &[SAM], "").await;
        assert_eq!(session.body["people"].as_array().unwrap().len(), 3);
        assert_eq!(session.body["person"], person("sam", "Sam", false));
        due(&app, kim, "k").await;
        subscribe(&app, kim, "k").await;
        let fake = Arc::new(Fake::default());
        let _loop = push_loop(&people, &fake);
        assert_eq!(fake.sent(1).await, [pushed("k", "k")]);
    }

    async fn refusal(dir: &tempfile::TempDir, list: &str) -> String {
        let specs = people::parse(Some(list), None).unwrap();
        match People::open(&dir.path().join("block.db"), specs).await {
            Ok(_) => panic!("{list} was accepted"),
            Err(error) => format!("{error:#}"),
        }
    }

    #[tokio::test]
    async fn the_owners_file_is_never_given_to_someone_else() {
        let env = env(Some(TWO)).await;
        for (list, other) in [("sam:Sam,alex:Alex", "sam"), ("kim:Kim", "kim")] {
            let error = refusal(&env.dir, list).await;
            for part in ["alex", other, "block.db"] {
                assert!(error.contains(part), "{list}: {error}");
            }
        }
        assert!(!env.dir.path().join("people/alex.db").exists());
        // Without the list the marked file is served as ever.
        open(&env.dir, None).await;
    }

    #[tokio::test]
    async fn another_persons_file_takes_that_person_offline() {
        let env = env(Some(THREE)).await;
        for at in 0..3 {
            pool(&env.people, at).close().await;
        }
        let folder = env.dir.path().join("people");
        for left in ["kim.db-wal", "kim.db-shm"] {
            let _ = std::fs::remove_file(folder.join(left));
        }
        std::fs::copy(folder.join("sam.db"), folder.join("kim.db")).unwrap();
        let people = open(&env.dir, Some(THREE)).await;
        let available: Vec<bool> = people.members().iter().map(|m| m.pool.is_some()).collect();
        assert_eq!(available, [true, true, false]);
    }

    #[tokio::test]
    async fn marking_a_file_again_renames_its_person() {
        let env = env(Some(TWO)).await;
        pool(&env.people, 0).close().await;
        let args = ["mark-person", "--db", "block.db", "lex"];
        let output = super::block(env.dir.path(), &args, &[]);
        assert!(output.status.success(), "{output:?}");
        open(&env.dir, Some("lex:Alex,sam:Sam")).await;
        let missing = ["mark-person", "--db", "gone.db", "lex"];
        assert!(!super::block(env.dir.path(), &missing, &[]).status.success());
        assert!(!env.dir.path().join("gone.db").exists());
    }

    #[test]
    fn emails_without_sign_in_are_worth_a_warning() {
        let with = people::parse(Some(TWO), None).unwrap();
        let without = people::parse(Some("alex:Alex"), None).unwrap();
        assert!(people::emails_unused(&with, false));
        assert!(!people::emails_unused(&with, true));
        assert!(!people::emails_unused(&without, false));
    }
}

/// `block` as the containers run it, with nothing but `vars` in its environment.
fn block(dir: &std::path::Path, args: &[&str], vars: &[(&str, &str)]) -> std::process::Output {
    std::process::Command::new(env!("CARGO_BIN_EXE_block"))
        .current_dir(dir)
        .env_clear()
        .envs(vars.iter().copied())
        .args(args)
        .output()
        .unwrap()
}

#[test]
fn serve_refuses_a_bad_list_before_opening_a_database() {
    let dir = tempfile::tempdir().unwrap();
    let serve = ["serve", "--addr", "127.0.0.1:0", "--db", "data/block.db"];
    let cases: [&[(&str, &str)]; 2] = [
        &[("BLOCK_PEOPLE", "alex:Alex,alex:Sam")],
        &[
            ("BLOCK_PEOPLE", "alex:Alex:alex@example.com"),
            ("BLOCK_LOGIN_EMAIL", "sam@example.com"),
        ],
    ];
    for vars in cases {
        let output = block(dir.path(), &serve, vars);
        assert!(!output.status.success());
        let error = String::from_utf8_lossy(&output.stderr);
        assert!(error.contains("BLOCK_PEOPLE"), "{error}");
    }
    assert!(!dir.path().join("data").exists());
}

async fn database(path: &std::path::Path, tag: &str) {
    let pool = block::db::open(path).await.unwrap();
    sqlx::query("INSERT INTO tags (id, name, created_at, updated_at) VALUES (?, ?, 1, 1)")
        .bind(tag)
        .bind(tag)
        .execute(&pool)
        .await
        .unwrap();
    pool.close().await;
}

/// The names of the backups in `dir`, oldest first.
fn backups(dir: &std::path::Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.ends_with(".db"))
        .collect();
    names.sort();
    names
}

async fn tag_of(dir: &std::path::Path) -> String {
    let newest = dir.join(backups(dir).pop().unwrap());
    let pool = block::db::open(&newest).await.unwrap();
    sqlx::query_scalar("SELECT id FROM tags")
        .fetch_one(&pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn backup_covers_everyone_found_and_prunes_each_on_their_own() {
    let dir = tempfile::tempdir().unwrap();
    database(&dir.path().join("data/block.db"), "alex").await;
    database(&dir.path().join("data/people/sam.db"), "sam").await;
    let to = dir.path().join("backups");
    let sam = to.join("people/sam");
    std::fs::create_dir_all(&sam).unwrap();
    // The first of a month stays, the second of the month goes.
    for (folder, day) in [(&to, "01"), (&to, "02"), (&sam, "03"), (&sam, "04")] {
        std::fs::write(folder.join(format!("block-202001{day}-030000.db")), "old").unwrap();
    }
    let args = [
        "backup",
        "--db",
        "data/block.db",
        "--dir",
        "backups",
        "--keep-days",
        "1",
    ];
    // No BLOCK_PEOPLE: an older compose file does not pass it to the backup.
    let output = block(dir.path(), &args, &[]);
    assert!(output.status.success(), "{output:?}");
    for (folder, first, tag) in [(&to, "01", "alex"), (&sam, "03", "sam")] {
        let names = backups(folder);
        assert_eq!(names.len(), 2, "{names:?}");
        assert_eq!(names[0], format!("block-202001{first}-030000.db"));
        assert_eq!(tag_of(folder).await, tag);
    }
    assert!(!to.join("people/alex").exists());
}

#[tokio::test]
async fn a_damaged_database_fails_the_backup_without_stopping_the_others() {
    let dir = tempfile::tempdir().unwrap();
    database(&dir.path().join("data/block.db"), "alex").await;
    database(&dir.path().join("data/people/sam.db"), "sam").await;
    std::fs::write(
        dir.path().join("data/people/kim.db"),
        "no database".repeat(200),
    )
    .unwrap();
    let args = ["backup", "--db", "data/block.db", "--dir", "backups"];
    let output = block(dir.path(), &args, &[]);
    assert!(!output.status.success());
    assert!(String::from_utf8_lossy(&output.stderr).contains("kim"));
    assert_eq!(tag_of(&dir.path().join("backups")).await, "alex");
    assert_eq!(tag_of(&dir.path().join("backups/people/sam")).await, "sam");
}

#[tokio::test]
async fn a_file_of_someone_else_is_not_backed_up_into_a_persons_folder() {
    let dir = tempfile::tempdir().unwrap();
    database(&dir.path().join("data/block.db"), "alex").await;
    let wrong = dir.path().join("data/people/sam.db");
    database(&wrong, "kim").await;
    let pool = block::db::open(&wrong).await.unwrap();
    sqlx::query("INSERT INTO db_meta (key, value) VALUES ('person', 'kim')")
        .execute(&pool)
        .await
        .unwrap();
    pool.close().await;
    let args = ["backup", "--db", "data/block.db", "--dir", "backups"];
    let output = block(dir.path(), &args, &[]);
    assert!(!output.status.success());
    assert!(String::from_utf8_lossy(&output.stderr).contains("sam"));
    assert!(!dir.path().join("backups/people/sam").exists());
    assert_eq!(tag_of(&dir.path().join("backups")).await, "alex");
}
