//! Several people on one install: the people table and its shell commands, who a request is, and
//! that nobody reaches anyone else's rows.

mod common;

use block::people::People;
use sqlx::Connection;

mod routes {
    use std::collections::BTreeSet;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use axum::Router;
    use axum::body::Body;
    use axum::http::{HeaderMap, Method, Request, StatusCode, header};
    use base64ct::{Base64UrlUnpadded, Encoding};
    use block::desk::Desk;
    use block::login::{Endpoints, Login, Values};
    use block::people::People;
    use block::push;
    use block::sync::TABLES;
    use http_body_util::BodyExt;
    use serde_json::{Value, json};
    use sqlx::SqlitePool;
    use tokio::task::JoinSet;
    use tower::ServiceExt;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    /// Id and email. The first is the owner; the name is the id.
    type Members<'a> = &'a [(&'a str, Option<&'a str>)];
    const TWO: Members = &[
        ("alex", Some("alex@example.com")),
        ("sam", Some("Sam@example.com")),
    ];

    const ORIGIN: &str = "https://block.example.com";
    const HOME: &str = "192.168.1.10:8080";
    const ALEX: (&str, &str) = ("x-block-person", "alex");
    const SAM: (&str, &str) = ("x-block-person", "sam");
    const DATA: [(Method, &str); 10] = [
        (Method::GET, "/api/sync?since=0"),
        (Method::POST, "/api/sync"),
        (Method::POST, "/api/clickup/sync"),
        (Method::GET, "/api/push/key"),
        (Method::POST, "/api/push/subscribe"),
        (Method::POST, "/api/push/unsubscribe"),
        (Method::PATCH, "/api/me"),
        (Method::PUT, "/api/me/picture"),
        (Method::DELETE, "/api/me/picture"),
        (Method::GET, "/api/not/a/route"),
    ];
    const SUBSCRIPTION: &str =
        r#"{"endpoint": "https://push.example.com/1", "keys": {"p256dh": "k", "auth": "a"}}"#;

    struct Env {
        google: MockServer,
        pool: SqlitePool,
        _dir: tempfile::TempDir,
    }

    async fn env(members: Members<'_>) -> Env {
        let dir = tempfile::tempdir().unwrap();
        let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
        let env = Env {
            google: MockServer::start().await,
            pool,
            _dir: dir,
        };
        env.have(members).await;
        env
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
        /// Gives the owner the first id and adds the others.
        async fn have(&self, members: Members<'_>) {
            let people = People::new(self.pool.clone(), None);
            for (at, (id, email)) in members.iter().enumerate() {
                if at == 0 {
                    // The shipped plans are the owner's, so they move to the new id with them.
                    let moved: String =
                        ["workout_plans", "workout_templates", "template_exercises"]
                            .map(|table| format!("UPDATE {table} SET person_id = '{id}';"))
                            .concat();
                    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
                        "PRAGMA foreign_keys = OFF; {moved} UPDATE people SET id = '{id}';
                         PRAGMA foreign_keys = ON"
                    )))
                    .execute(&self.pool)
                    .await
                    .unwrap();
                    sqlx::query("UPDATE people SET name = ?1")
                        .bind(id)
                        .execute(&self.pool)
                        .await
                        .unwrap();
                    people.set_email(id, *email).await.unwrap();
                } else {
                    people.add(id, *email, Some(id)).await.unwrap();
                }
            }
        }

        /// Without sign-in.
        fn app(&self) -> Router {
            self.app_with(None)
        }

        fn app_with(&self, desk: Option<Desk>) -> Router {
            block::server::router_login(self.pool.clone(), None, 0, None, None, desk, None)
        }

        /// With sign-in, and `BLOCK_LOGIN_EMAIL` when given.
        fn login_app(&self, email: Option<&str>) -> Router {
            self.login_app_with(email, None)
        }

        fn login_app_with(&self, email: Option<&str>, desk: Option<Desk>) -> Router {
            let login = Some(self.login(email));
            block::server::router_login(self.pool.clone(), None, 0, None, login, desk, None)
        }

        /// The app as agents meet it, with or without their token.
        fn agent_app(&self, sign_in: bool, token: Option<&str>) -> Router {
            let login = sign_in.then(|| self.login(None));
            let token = token.map(Into::into);
            block::server::router_login(self.pool.clone(), None, 0, None, login, None, token)
        }

        fn login(&self, email: Option<&str>) -> Login {
            let endpoints = Endpoints {
                auth: format!("{}/auth", self.google.uri()),
                token: format!("{}/token", self.google.uri()),
                pictures: None,
            };
            let values = Values {
                email: email.map(Into::into),
                ..values()
            };
            Login::configure(values, endpoints).unwrap().unwrap()
        }

        /// Signs in as `email` and gives the session cookie.
        async fn sign_in(&self, app: &Router, email: &str) -> String {
            let reply = send(app, Method::GET, "/api/auth/google", &[], "").await;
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

    async fn stored(env: &Env, person: &str, table: &str) -> i64 {
        let sql = format!("SELECT COUNT(*) FROM {table} WHERE person_id = ?");
        sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
            .bind(person)
            .fetch_one(&env.pool)
            .await
            .unwrap()
    }

    async fn count(env: &Env, table: &str) -> i64 {
        sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}")))
            .fetch_one(&env.pool)
            .await
            .unwrap()
    }

    fn assert_person_refused(reply: &Reply, what: &str) {
        assert_eq!(reply.status, StatusCode::CONFLICT, "{what}");
        assert_eq!(reply.body, json!({"error": "person"}), "{what}");
    }

    fn person(id: &str, owner: bool) -> Value {
        // The colours in the order they are given out.
        let color = if owner { "blue" } else { "violet" };
        json!({"id": id, "name": id, "owner": owner, "color": color, "picture": null})
    }

    #[tokio::test]
    async fn one_persons_writes_never_reach_the_other() {
        let env = env(TWO).await;
        let app = env.app();
        assert_eq!(write(&app, &[ALEX], "a").await.status, StatusCode::OK);
        assert_eq!(write(&app, &[SAM], "s").await.status, StatusCode::OK);
        assert_eq!(tags(&app, &[ALEX]).await, ["a"]);
        assert_eq!(tags(&app, &[SAM]).await, ["s"]);
    }

    #[tokio::test]
    async fn several_people_must_be_named_on_every_data_route() {
        let env = env(TWO).await;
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
        for table in ["tags", "push_subscriptions", "push_vapid"] {
            assert_eq!(count(&env, table).await, 0);
        }
        let health = send(&app, Method::GET, "/api/health", &[], "").await;
        assert_eq!(health.status, StatusCode::OK);
    }

    const TOKEN: &str = "agents-token";

    fn desk() -> Option<Desk> {
        Desk::new(Some(TOKEN), Duration::from_millis(10))
    }

    const AGENT: [(Method, &str); 7] = [
        (Method::GET, "/api/agent"),
        (Method::GET, "/api/agent/library"),
        (Method::GET, "/api/agent/library/titles"),
        (Method::PUT, "/api/agent/library/books"),
        (Method::PUT, "/api/agent/library/films"),
        (Method::PATCH, "/api/agent/library/facts"),
        (Method::POST, "/api/agent/library/alert"),
    ];
    const BOOKS: &str =
        r#"{"catalogue": {"a": {"books": [{"id": "1", "t": "One", "st": "owned"}]}}}"#;

    /// The library rows of both people after an agent's books file.
    async fn assert_owners_books(env: &Env) {
        assert_eq!(stored(env, "alex", "titles").await, 1);
        assert_eq!(stored(env, "alex", "library_state").await, 1);
        assert_eq!(stored(env, "sam", "titles").await, 0);
        assert_eq!(stored(env, "sam", "library_state").await, 0);
    }

    #[tokio::test]
    async fn with_a_token_an_agent_needs_it_and_nothing_else() {
        let env = env(TWO).await;
        for sign_in in [false, true] {
            let app = env.agent_app(sign_in, Some(TOKEN));
            let bearer = format!("Bearer {TOKEN}");
            for (verb, uri) in AGENT {
                for headers in [
                    &[][..],
                    &[ALEX],
                    &[("authorization", "Bearer agents-toke")],
                    &[("authorization", TOKEN)],
                ] {
                    let reply = send(&app, verb.clone(), uri, headers, "{}").await;
                    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{uri} {headers:?}");
                    assert!(reply.body["login_url"].is_null(), "{uri}");
                }
            }
            let auth = [("authorization", bearer.as_str())];
            let reply = send(&app, Method::PUT, "/api/agent/library/books", &auth, BOOKS).await;
            assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        }
        assert_owners_books(&env).await;
    }

    #[tokio::test]
    async fn without_a_token_the_agent_routes_need_a_session_of_the_owner() {
        let env = env(TWO).await;
        let app = env.agent_app(true, None);
        for (verb, uri) in AGENT {
            let reply = send(&app, verb.clone(), uri, &[ALEX], BOOKS).await;
            assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{uri}");
            assert_eq!(reply.body["error"], "sign in required", "{uri}");
        }
        assert_eq!(count(&env, "titles").await, 0);
        let alex = env.sign_in(&app, "alex@example.com").await;
        let sam = env.sign_in(&app, "sam@example.com").await;
        for (verb, uri) in AGENT {
            for headers in [&[("cookie", sam.as_str())][..], &[("cookie", &sam), SAM]] {
                let reply = send(&app, verb.clone(), uri, headers, BOOKS).await;
                assert_eq!(reply.status, StatusCode::FORBIDDEN, "{uri}");
                assert_eq!(reply.body, json!({"error": "owner"}), "{uri}");
            }
        }
        let elsewhere = [
            ("cookie", alex.as_str()),
            ("origin", "https://evil.example.com"),
        ];
        let books = "/api/agent/library/books";
        let reply = send(&app, Method::PUT, books, &elsewhere, BOOKS).await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN);
        assert_eq!(count(&env, "titles").await, 0);
        let as_alex = [("cookie", alex.as_str())];
        let reply = send(&app, Method::PUT, books, &as_alex, BOOKS).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        assert_owners_books(&env).await;
    }

    #[tokio::test]
    async fn at_home_an_agent_that_names_nobody_works_for_the_owner() {
        let env = env(TWO).await;
        let home = ("host", HOME);
        for (app, host) in [
            (env.agent_app(false, None), None),
            (env.agent_app(true, None), Some(home)),
        ] {
            let with = |named: Option<(&'static str, &'static str)>| {
                host.into_iter().chain(named).collect::<Vec<_>>()
            };
            for (verb, uri) in AGENT {
                let theirs = send(&app, verb.clone(), uri, &with(Some(SAM)), BOOKS).await;
                assert_eq!(theirs.status, StatusCode::FORBIDDEN, "{uri}");
                assert_eq!(theirs.body, json!({"error": "owner"}), "{uri}");
                let kim = with(Some(("x-block-person", "kim")));
                let reply = send(&app, verb.clone(), uri, &kim, BOOKS).await;
                assert_person_refused(&reply, uri);
            }
            for named in [None, Some(ALEX)] {
                let books = "/api/agent/library/books";
                let reply = send(&app, Method::PUT, books, &with(named), BOOKS).await;
                assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
                let headers = with(named);
                let overview = send(&app, Method::GET, "/api/agent/library", &headers, "").await;
                assert_eq!(overview.body["titles"]["book"]["owned"], 1);
            }
        }
        assert_owners_books(&env).await;
    }

    #[tokio::test]
    async fn an_agents_file_may_be_large() {
        let env = env(TWO).await;
        let large = json!({"facts": [{"id": "x", "about": "a".repeat(3 << 20)}]}).to_string();
        let bearer = format!("Bearer {TOKEN}");
        let auth = [("authorization", bearer.as_str())];
        for (app, headers) in [
            (env.agent_app(false, Some(TOKEN)), &auth[..]),
            (env.agent_app(false, None), &[][..]),
        ] {
            let facts = "/api/agent/library/facts";
            let reply = send(&app, Method::PATCH, facts, headers, &large).await;
            assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        }
    }

    #[tokio::test]
    async fn the_desk_is_the_owners_alone() {
        let env = env(TWO).await;
        let press = (Method::POST, "/api/desk/press");
        let read = (Method::GET, "/api/desk?watch=true");
        for app in [env.app_with(desk()), env.app()] {
            let own = send(&app, Method::GET, "/api/desk", &[ALEX], "").await;
            assert_eq!(own.status, StatusCode::OK);
            let nobodys = send(&app, Method::GET, "/api/desk", &[], "").await;
            assert_person_refused(&nobodys, "nobody");
            let theirs = send(&app, Method::GET, "/api/desk", &[SAM], "").await;
            assert_eq!(theirs.status, StatusCode::FORBIDDEN);
            assert_eq!(theirs.body, json!({"error": "owner"}));
        }
        let app = env.app_with(desk());
        // The owner's press reaches a desk whose computer is away.
        let pressed = send(&app, press.0.clone(), press.1, &[ALEX], "{}").await;
        assert_eq!(pressed.status, StatusCode::SERVICE_UNAVAILABLE);

        let app = env.login_app_with(None, desk());
        let alex = env.sign_in(&app, "alex@example.com").await;
        let sam = env.sign_in(&app, "sam@example.com").await;
        for (verb, uri) in [press, read] {
            let as_sam = [("cookie", sam.as_str()), SAM];
            let reply = send(&app, verb.clone(), uri, &as_sam, "{}").await;
            assert_eq!(reply.status, StatusCode::FORBIDDEN, "{uri}");
            assert_eq!(reply.body, json!({"error": "owner"}), "{uri}");
            let as_alex = [("cookie", sam.as_str()), ALEX];
            let reply = send(&app, verb.clone(), uri, &as_alex, "{}").await;
            assert_person_refused(&reply, uri);
            let nobody = send(&app, verb.clone(), uri, &[ALEX], "{}").await;
            assert_eq!(nobody.status, StatusCode::UNAUTHORIZED, "{uri}");
            let at_home = [("host", HOME), SAM];
            let reply = send(&app, verb, uri, &at_home, "{}").await;
            assert_eq!(reply.status, StatusCode::FORBIDDEN, "{uri}");
        }
        let own = [("cookie", alex.as_str()), ALEX];
        let reply = send(&app, Method::GET, "/api/desk", &own, "").await;
        assert_eq!(reply.status, StatusCode::OK);
    }

    #[tokio::test]
    async fn agents_need_their_token_and_nothing_else() {
        let env = env(TWO).await;
        let bearer = format!("Bearer {TOKEN}");
        let outside = [("host", "block.example.com"), ("cf-ray", "1")];
        let with = |auth: &'static str| [outside[0], outside[1], ("authorization", auth)];
        let right = [outside[0], outside[1], ("authorization", bearer.as_str())];
        let state = r#"{"asks": [], "agents": []}"#;
        let thread = r#"{"project": "Garden", "title": "Beds", "state": "working"}"#;
        let routes = [
            (Method::PUT, "/api/agent/desk", state, 204),
            (Method::PUT, "/api/agent/desk/threads/t", thread, 204),
            (Method::GET, "/api/agent/desk/next", "", 200),
            (Method::GET, "/api/agent/desk", "", 200),
            (Method::POST, "/api/agent/desk/presses/1", "{}", 404),
        ];
        for app in [env.app_with(desk()), env.login_app_with(None, desk())] {
            for (verb, uri, body, status) in &routes {
                let reply = send(&app, verb.clone(), uri, &right, body).await;
                assert_eq!(reply.status.as_u16(), *status, "{verb} {uri}");
                for wrong in [&outside[..], &with("Bearer agents-tokem"), &with("Bearer ")] {
                    let reply = send(&app, verb.clone(), uri, wrong, body).await;
                    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{verb} {uri}");
                }
            }
        }
        // It opens nothing else, not even an address beside its own.
        let app = env.login_app_with(None, desk());
        for (verb, uri) in DATA.into_iter().chain([
            (Method::GET, "/api/desk"),
            (Method::POST, "/api/desk/press"),
            (Method::GET, "/api/agent"),
            (Method::GET, "/api/agent/desk/"),
            (Method::GET, "/api/agent/desk/other"),
            (Method::GET, "/api/agent/desk/../../sync?since=0"),
        ]) {
            let reply = send(&app, verb, uri, &right, "{}").await;
            assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{uri}");
        }
        // Without a Desk there is no such side.
        let reply = send(
            &env.login_app(None),
            Method::GET,
            "/api/agent/desk",
            &right,
            "",
        )
        .await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn one_named_person_may_be_left_out_but_not_replaced() {
        let env = env(&TWO[..1]).await;
        let app = env.app();
        assert_eq!(write(&app, &[], "a").await.status, StatusCode::OK);
        assert_eq!(write(&app, &[ALEX], "b").await.status, StatusCode::OK);
        assert_person_refused(&write(&app, &[SAM], "c").await, "sam");
        assert_eq!(count(&env, "tags").await, 2);
    }

    #[tokio::test]
    async fn without_people_everything_is_as_before() {
        let env = env(&[]).await;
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
    }

    #[tokio::test]
    async fn the_session_answer_lists_everyone_without_sign_in() {
        let env = env(TWO).await;
        let app = env.app();
        let everyone = json!([person("alex", true), person("sam", false)]);
        let cases: [(&[(&str, &str)], Value); 3] = [
            (&[], Value::Null),
            (&[("x-block-person", "kim")], Value::Null),
            (&[SAM], person("sam", false)),
        ];
        for (headers, chosen) in cases {
            let reply = send(&app, Method::GET, "/api/auth/session", headers, "").await;
            assert_eq!(
                reply.body,
                json!({"login": false, "signed_in": false, "person": chosen, "people": everyone})
            );
        }
    }

    async fn patch(app: &Router, headers: &[(&str, &str)], body: &str) -> (StatusCode, Value) {
        let reply = send(app, Method::PATCH, "/api/me", headers, body).await;
        (reply.status, reply.body)
    }

    /// Everyone as the table has them: id, name, email and colour.
    async fn everyone(env: &Env) -> Vec<(String, String, Option<String>, String)> {
        sqlx::query_as("SELECT id, name, email, color FROM people ORDER BY is_owner DESC, id")
            .fetch_all(&env.pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn a_person_changes_their_own_name_and_colour_and_nothing_else() {
        let env = env(TWO).await;
        let app = env.app();
        let before = everyone(&env).await;
        let me = |name: &str, color: &str| {
            let me = json!({"id": "sam", "name": name, "owner": false, "color": color,
                "picture": null});
            (StatusCode::OK, json!({ "person": me }))
        };
        let changes = [
            (r#"{"name": "  Sam B "}"#, me("Sam B", "violet")),
            (r#"{"color": "teal"}"#, me("Sam B", "teal")),
            (r#"{"name": "sam b", "color": "rose"}"#, me("sam b", "rose")),
            ("{}", me("sam b", "rose")),
        ];
        for (body, answer) in changes {
            assert_eq!(patch(&app, &[SAM], body).await, answer, "{body}");
        }
        let after = everyone(&env).await;
        assert_eq!(after[0], before[0], "alex is as before");
        let sam = ("sam", "sam b", Some("sam@example.com"), "rose");
        let (id, name, email, color) = &after[1];
        assert_eq!((&**id, &**name, email.as_deref(), &**color), sam);
        let session = send(&app, Method::GET, "/api/auth/session", &[SAM], "").await;
        assert_eq!(session.body["person"]["name"], "sam b");
        assert_eq!(session.body["people"][1]["color"], "rose");
    }

    #[tokio::test]
    async fn a_refused_change_of_a_person_changes_nothing() {
        let env = env(TWO).await;
        let app = env.app();
        let before = everyone(&env).await;
        let long = json!({"name": "x".repeat(41)}).to_string();
        let refused = [
            (r#"{"name": "ALEX", "color": "teal"}"#, 409, "name"),
            (r#"{"name": " "}"#, 400, "the name is empty"),
            (&long, 400, "the name is longer than 40 characters"),
            (r#"{"color": "red", "name": "Kim"}"#, 400, "unknown colour"),
        ];
        for (body, status, error) in refused {
            let (got, answer) = patch(&app, &[SAM], body).await;
            assert_eq!(got.as_u16(), status, "{body}");
            assert_eq!(answer, json!({ "error": error }), "{body}");
        }
        for body in [
            r#"{"email": "kim@example.com"}"#,
            r#"{"name": "Kim", "email": "kim@example.com"}"#,
            r#"{"id": "alex", "name": "Kim"}"#,
            r#"{"name": 1}"#,
            "nonsense",
        ] {
            let (status, answer) = patch(&app, &[SAM], body).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
            assert!(answer["error"].is_string(), "{body}");
        }
        assert_eq!(everyone(&env).await, before);
        let longest = json!({"name": "é".repeat(40)}).to_string();
        assert_eq!(patch(&app, &[SAM], &longest).await.0, StatusCode::OK);
    }

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n and the rest";
    const JPEG: &[u8] = b"\xff\xd8\xff\xe0 and the rest";
    const WEBP: &[u8] = b"RIFF\x10\0\0\0WEBPVP8 and the rest";

    type Headers<'a> = &'a [(&'a str, &'a str)];

    /// Sends bytes and gives the whole answer.
    async fn raw(
        app: &Router,
        verb: Method,
        uri: &str,
        headers: Headers<'_>,
        body: Vec<u8>,
    ) -> (StatusCode, HeaderMap, Vec<u8>) {
        let mut request = Request::builder().method(verb).uri(uri);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let request = request.body(Body::from(body)).unwrap();
        let (parts, body) = app.clone().oneshot(request).await.unwrap().into_parts();
        let bytes = body.collect().await.unwrap().to_bytes();
        (parts.status, parts.headers, bytes.to_vec())
    }

    /// Sets a picture and gives its address.
    async fn picture(app: &Router, headers: &[(&str, &str)], bytes: &[u8]) -> String {
        let (status, _, answer) =
            raw(app, Method::PUT, "/api/me/picture", headers, bytes.into()).await;
        assert_eq!(status, StatusCode::OK);
        let answer: Value = serde_json::from_slice(&answer).unwrap();
        let person = &answer["person"];
        let (id, hash) = (person["id"].as_str().unwrap(), person["picture"].as_str());
        format!("/api/people/{id}/picture?v={}", hash.unwrap())
    }

    #[tokio::test]
    async fn a_picture_is_kept_as_what_it_is_and_shown_until_it_changes() {
        let env = env(TWO).await;
        let app = env.app();
        let mut last = String::new();
        for (bytes, kind) in [
            (PNG, "image/png"),
            (JPEG, "image/jpeg"),
            (WEBP, "image/webp"),
        ] {
            // What the sender calls it does not count.
            let url = picture(&app, &[SAM, ("content-type", "text/html")], bytes).await;
            // An <img> sends no header.
            let (status, headers, shown) = raw(&app, Method::GET, &url, &[], vec![]).await;
            assert_eq!((status, shown.as_slice()), (StatusCode::OK, bytes));
            assert_eq!(headers["content-type"], kind);
            assert_eq!(headers["x-content-type-options"], "nosniff");
            assert_eq!(
                headers["cache-control"],
                "private, max-age=31536000, immutable"
            );
            if !last.is_empty() {
                let gone = raw(&app, Method::GET, &last, &[], vec![]).await;
                assert_eq!(gone.0, StatusCode::NOT_FOUND);
            }
            last = url;
        }
        let hash = last.rsplit('=').next().unwrap();
        let session = send(&app, Method::GET, "/api/auth/session", &[SAM], "").await;
        assert_eq!(session.body["person"]["picture"], hash);
        assert_eq!(session.body["people"][0]["picture"], Value::Null);
        assert_eq!(patch(&app, &[SAM], "{}").await.1["person"]["picture"], hash);
        // Someone else's id with it, and no hash at all.
        for url in [last.replace("sam", "alex"), last.replace("sam", "kim")] {
            let (status, ..) = raw(&app, Method::GET, &url, &[], vec![]).await;
            assert_eq!(status, StatusCode::NOT_FOUND);
        }
        let bare = "/api/people/sam/picture";
        let (status, ..) = raw(&app, Method::GET, bare, &[], vec![]).await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let removed = send(&app, Method::DELETE, "/api/me/picture", &[SAM], "").await;
        assert_eq!(removed.body["person"]["picture"], Value::Null);
        assert_eq!(removed.body["person"]["color"], "violet");
        let (status, ..) = raw(&app, Method::GET, &last, &[], vec![]).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn only_a_small_picture_is_taken() {
        let env = env(TWO).await;
        let app = env.app();
        let url = picture(&app, &[ALEX], PNG).await;
        let mut largest = PNG.to_vec();
        largest.resize(200 * 1024, 0);
        let mut larger = largest.clone();
        larger.push(0);
        let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script/></svg>".to_vec();
        for (bytes, status) in [
            (svg, 415),
            (b"GIF89a".to_vec(), 415),
            (b"RIFF\x10\0\0\0WAVE".to_vec(), 415),
            (vec![], 415),
            (larger, 413),
        ] {
            let put = raw(&app, Method::PUT, "/api/me/picture", &[ALEX], bytes).await;
            assert_eq!(put.0.as_u16(), status);
            let answer: Value = serde_json::from_slice(&put.2).unwrap();
            assert!(answer["error"].is_string());
        }
        let still = raw(&app, Method::GET, &url, &[], vec![]).await;
        assert_eq!(still.2, PNG);
        picture(&app, &[ALEX], &largest).await;
    }

    #[tokio::test]
    async fn with_a_session_only_ones_own_picture_is_shown() {
        let env = env(TWO).await;
        let app = env.login_app(None);
        let alex = env.sign_in(&app, "alex@example.com").await;
        let sam = env.sign_in(&app, "sam@example.com").await;
        let (alex, sam) = (("cookie", alex.as_str()), ("cookie", sam.as_str()));
        let of_alex = picture(&app, &[alex, ALEX], PNG).await;
        let of_sam = picture(&app, &[sam, SAM], JPEG).await;
        let home = ("host", HOME);
        let cases: [(&str, Headers, u16); 8] = [
            (&of_alex, &[alex], 200),
            (&of_sam, &[sam], 200),
            (&of_alex, &[sam], 404),
            // The header does not help.
            (&of_alex, &[sam, ALEX], 404),
            (&of_alex, &[], 401),
            (&of_alex, &[home, ("cf-ray", "1")], 401),
            (&of_alex, &[home], 200),
            (&of_sam, &[home], 200),
        ];
        for (url, headers, status) in cases {
            let got = raw(&app, Method::GET, url, headers, vec![]).await;
            assert_eq!(got.0.as_u16(), status, "{url} {headers:?}");
        }
        // Setting one needs what every change does.
        let foreign = ("origin", "https://evil.example.com");
        let cases: [(Headers, u16); 3] = [
            (&[SAM], 401),
            (&[sam, ALEX], 409),
            (&[sam, SAM, foreign], 403),
        ];
        for (headers, status) in cases {
            for verb in [Method::PUT, Method::DELETE] {
                let got = raw(&app, verb, "/api/me/picture", headers, PNG.into()).await;
                assert_eq!(got.0.as_u16(), status, "{headers:?}");
            }
        }
        let still = raw(&app, Method::GET, &of_alex, &[alex], vec![]).await;
        assert_eq!(still.2, PNG);
    }

    #[tokio::test]
    async fn the_only_person_gives_themselves_a_name() {
        let env = env(&[]).await;
        let app = env.app();
        // A colour alone does not make someone without a name known.
        let unnamed = (StatusCode::OK, json!({ "person": null }));
        assert_eq!(patch(&app, &[], r#"{"color": "rose"}"#).await, unnamed);
        let (status, answer) = patch(&app, &[], r#"{"name": "Alex"}"#).await;
        assert_eq!(status, StatusCode::OK);
        let session = send(&app, Method::GET, "/api/auth/session", &[], "").await;
        assert_eq!(session.body["people"], json!([answer["person"]]));
        assert_eq!(answer["person"]["name"], "Alex");
        assert_eq!(answer["person"]["color"], "rose");
    }

    #[tokio::test]
    async fn a_session_changes_only_its_own_person() {
        let env = env(TWO).await;
        let app = env.login_app(None);
        let sam = env.sign_in(&app, "sam@example.com").await;
        let body = r#"{"name": "Kim"}"#;
        let (status, _) = patch(&app, &[("cookie", &sam), ALEX], body).await;
        assert_eq!(status, StatusCode::CONFLICT);
        let foreign = [("cookie", &*sam), SAM, ("origin", "https://example.org")];
        assert_eq!(patch(&app, &foreign, body).await.0, StatusCode::FORBIDDEN);
        let own = [("cookie", &*sam), SAM, ("origin", ORIGIN)];
        assert_eq!(patch(&app, &own, body).await.0, StatusCode::OK);
        let names: Vec<String> = everyone(&env).await.into_iter().map(|p| p.1).collect();
        assert_eq!(names, ["alex", "Kim"]);
    }

    #[tokio::test]
    async fn two_added_at_once_cannot_take_one_name() {
        let env = env(&TWO[..1]).await;
        let people = People::new(env.pool.clone(), None);
        let (a, b) = tokio::join!(
            people.add("Sam", None, Some("a")),
            people.add("sam", None, Some("b"))
        );
        assert!(a.is_ok() != b.is_ok(), "{a:?} {b:?}");
        assert_eq!(count(&env, "people").await, 2);
    }

    #[tokio::test]
    async fn everyone_added_gets_the_first_colour_that_is_free() {
        let env = env(&TWO[..1]).await;
        let people = People::new(env.pool.clone(), None);
        for id in ["b", "c", "d", "e", "f", "g", "h"] {
            people.add(id, None, Some(id)).await.unwrap();
        }
        let colors: Vec<String> = everyone(&env).await.into_iter().map(|p| p.3).collect();
        let once = ["blue", "violet", "teal", "rose", "orange", "graphite"];
        assert_eq!(colors[..6], once);
        assert_eq!(colors[6..], once[..2]);
    }

    #[tokio::test]
    async fn adding_a_second_person_leaves_the_owners_data_as_it_was() {
        let env = env(&TWO[..1]).await;
        let app = env.app();
        write(&app, &[], "a").await;
        let before = send(&app, Method::GET, "/api/sync?since=0", &[], "").await;

        // From another process, while the server runs.
        People::new(env.pool.clone(), None)
            .add("sam", None, Some("sam"))
            .await
            .unwrap();
        // The owner's devices never named anyone, so they have to ask who is there.
        assert_person_refused(&write(&app, &[], "b").await, "unnamed");
        let after = send(&app, Method::GET, "/api/sync?since=0", &[ALEX], "").await;
        // The revision counter is everyone's, and Sam's catalogue moved it.
        for part in ["changes", "db_id"] {
            assert_eq!(after.body[part], before.body[part], "{part}");
        }
        assert_eq!(tags(&app, &[SAM]).await, [""; 0]);
    }

    /// The columns of a table a test row has to fill, with a value for each: `id` for text that
    /// is a key or points at one.
    async fn full_row(env: &Env, table: &block::sync::Table, id: &str) -> Value {
        let columns: Vec<(String, String)> = sqlx::query_as(
            "SELECT name, type FROM pragma_table_info(?) WHERE name NOT IN
             ('person_id', 'rev', 'clickup_id', 'deleted_at')",
        )
        .bind(table.name)
        .fetch_all(&env.pool)
        .await
        .unwrap();
        let mut row = serde_json::Map::new();
        for (name, kind) in columns {
            let value = match (name.as_str(), kind.as_str()) {
                (name, _) if table.json.contains(&name) => json!({}),
                ("source_kind", _) => json!("list"),
                ("location_kind", _) => json!("team"),
                ("status", _) if table.name == "items" => json!("todo"),
                ("status", _) => json!("paid"),
                ("repeat", _) => json!("none"),
                ("kind", _) if table.name == "item_links" => json!("linked"),
                ("kind", _) if table.name == "reminders" => json!("at"),
                ("kind", _) if table.name == "titles" => json!("book"),
                ("kind", _) => json!("expense"),
                ("type", _) if table.name == "views" => json!("list"),
                ("mode", _) => json!("weekly"),
                ("source", _) if table.name == "routine_checkins" => json!("manual"),
                ("state", _) if table.name == "routine_checkins" => json!("done"),
                ("state", _) if table.name == "titles" => json!("owned"),
                ("state", _) => json!("skipped"),
                ("period", _) => json!("2026-12"),
                ("date" | "due" | "paid_on" | "started_on" | "effective_from", _) => {
                    json!("2026-12-29")
                }
                (_, "TEXT") => json!(id),
                (_, "REAL") => json!(1.5),
                _ => json!(1),
            };
            row.insert(name, value);
        }
        Value::Object(row)
    }

    async fn insert(env: &Env, table: &str, person: &str, row: &Value) {
        let row = row.as_object().unwrap();
        let columns = row.keys().cloned().collect::<Vec<_>>().join(", ");
        let marks = vec!["?"; row.len()].join(", ");
        let sql = format!("INSERT INTO {table} (person_id, {columns}) VALUES (?, {marks})");
        let mut query = sqlx::query(sqlx::AssertSqlSafe(sql)).bind(person);
        for value in row.values() {
            query = match value {
                Value::String(text) => query.bind(text.clone()),
                other => query.bind(other.as_f64()),
            };
        }
        query.execute(&env.pool).await.unwrap();
    }

    /// Two people write the same ids with different texts, in every synced table.
    #[tokio::test]
    async fn no_synced_table_shows_or_changes_another_persons_rows() {
        let env = env(TWO).await;
        let app = env.app();
        // Without the shipped catalogue, so that every row here is one of the test's.
        sqlx::raw_sql(
            "DELETE FROM template_exercises; DELETE FROM workout_templates;
             DELETE FROM workout_plans; DELETE FROM exercises",
        )
        .execute(&env.pool)
        .await
        .unwrap();
        let mut changes = serde_json::Map::new();
        let mut from_the_server = Vec::new();
        for table in &TABLES {
            let row = full_row(&env, table, "one").await;
            // Garmin's tables refuse a push: their rows go in as the import writes them.
            if table.name.starts_with("garmin_") {
                insert(&env, table.name, "alex", &row).await;
                from_the_server.push((table.name, row));
            } else {
                changes.insert(table.name.into(), json!([row]));
            }
        }
        let push =
            |changes: &serde_json::Map<String, Value>| json!({ "changes": changes }).to_string();
        let url = "/api/sync";
        let reply = send(&app, Method::POST, url, &[ALEX], &push(&changes)).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        let pull = "/api/sync?since=0";
        let alex = send(&app, Method::GET, pull, &[ALEX], "").await;
        assert_eq!(
            alex.body["changes"].as_object().unwrap().len(),
            TABLES.len()
        );
        // What is common is there for both, and nothing else.
        let sam = send(&app, Method::GET, pull, &[SAM], "").await;
        let common: Vec<&str> = TABLES
            .iter()
            .filter(|table| table.common)
            .map(|table| table.name)
            .collect();
        let seen: BTreeSet<&str> = sam.body["changes"]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(seen, common.iter().copied().collect());
        for table in common {
            assert_eq!(sam.body["changes"][table], alex.body["changes"][table]);
            changes.remove(table);
        }

        // Newer, and claiming to be alex's.
        for rows in changes.values_mut() {
            rows[0]["updated_at"] = json!(9);
            rows[0]["person_id"] = json!("alex");
        }
        for (table, mut row) in from_the_server {
            row["updated_at"] = json!(9);
            insert(&env, table, "sam", &row).await;
        }
        let reply = send(&app, Method::POST, url, &[SAM], &push(&changes)).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        let after = send(&app, Method::GET, pull, &[ALEX], "").await;
        assert_eq!(after.body["changes"], alex.body["changes"]);
        let sam = send(&app, Method::GET, pull, &[SAM], "").await;
        for table in TABLES.iter().filter(|table| !table.common) {
            let rows = sam.body["changes"][table.name].as_array().unwrap();
            assert_eq!(rows.len(), 1, "{}", table.name);
            assert_eq!(rows[0]["updated_at"], 9, "{}", table.name);
            assert_eq!(rows[0].get("person_id"), None, "{}", table.name);
        }
    }

    /// The exercises are common to both, while hiding one, the plans and weights are each person's.
    #[tokio::test]
    async fn two_people_share_the_exercises_and_not_their_plans() {
        let env = env(TWO).await;
        let app = env.app();
        let pull = "/api/sync?since=0";
        let before = send(&app, Method::GET, pull, &[ALEX], "").await;
        let sam = send(&app, Method::GET, pull, &[SAM], "").await;
        let exercises = &before.body["changes"]["exercises"];
        assert!(!exercises.as_array().unwrap().is_empty());
        assert_eq!(exercises, &sam.body["changes"]["exercises"]);

        let mut exercise = exercises[0].clone();
        let later = json!(exercise["updated_at"].as_i64().unwrap() + 1);
        exercise.as_object_mut().unwrap().remove("rev");
        exercise["name"] = json!("A better name");
        exercise["updated_at"] = later.clone();
        let id = exercise["id"].clone();
        let mark = json!({"exercise_id": id, "hidden": 1, "updated_at": 1});
        let mut plan = sam.body["changes"]["workout_plans"][0].clone();
        plan.as_object_mut().unwrap().remove("rev");
        plan["name"] = json!("Sam's plan");
        plan["updated_at"] = later;
        let weight =
            |kg: f64| json!({"id": "2026-01-02", "date": "2026-01-02", "kg": kg, "updated_at": 1});
        let body = json!({"changes": {"exercises": [exercise], "exercise_marks": [mark],
            "workout_plans": [plan], "weigh_ins": [weight(80.5)]}});
        let reply = send(&app, Method::POST, "/api/sync", &[SAM], &body.to_string()).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);

        // A device that was up to date gets the change of the other person.
        let since = format!("/api/sync?since={}", before.body["rev"]);
        let news = send(&app, Method::GET, &since, &[ALEX], "").await;
        let changes = news.body["changes"].as_object().unwrap();
        assert_eq!(changes.keys().collect::<Vec<_>>(), ["exercises"]);
        assert_eq!(changes["exercises"].as_array().unwrap().len(), 1);
        assert_eq!(changes["exercises"][0]["name"], "A better name");

        let body = json!({"changes": {"weigh_ins": [weight(70.5)]}}).to_string();
        let reply = send(&app, Method::POST, "/api/sync", &[ALEX], &body).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        for (who, kg, marks) in [(ALEX, 70.5, 0), (SAM, 80.5, 1)] {
            let reply = send(&app, Method::GET, pull, &[who], "").await;
            let changes = &reply.body["changes"];
            let weights = changes["weigh_ins"].as_array().unwrap();
            assert_eq!(weights.len(), 1, "{who:?}");
            assert_eq!(weights[0]["kg"], kg, "{who:?}");
            let hidden = changes["exercise_marks"].as_array().map_or(0, Vec::len);
            assert_eq!(hidden, marks, "{who:?}");
        }
    }

    /// A recipe is everyone's and says who added it. What was eaten of it is each person's own.
    #[tokio::test]
    async fn recipes_are_shared_with_their_creator_and_the_food_log_is_not() {
        let env = env(TWO).await;
        let app = env.app();
        let recipe = |title: &str, at: i64| json!({"id": "r1", "title": title, "own": 1, "created_by": "alex", "updated_at": at});
        let eaten = json!({"id": "e1", "date": "2026-03-10", "name": "Soup", "kcal": 300,
            "recipe_id": "r1", "updated_at": 1});
        let mark = json!({"recipe_id": "r1", "hidden": 1, "updated_at": 1});
        // Whatever a row claims, whoever sent it first is its creator.
        for (who, changes) in [
            (
                SAM,
                json!({"recipes": [recipe("Soup", 1)], "food_entries": [eaten]}),
            ),
            (
                ALEX,
                json!({"recipes": [recipe("Leek soup", 2)], "recipe_marks": [mark]}),
            ),
        ] {
            let body = json!({ "changes": changes }).to_string();
            let reply = send(&app, Method::POST, "/api/sync", &[who], &body).await;
            assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        }
        for (who, entries, marks) in [(ALEX, 0, 1), (SAM, 1, 0)] {
            let reply = send(&app, Method::GET, "/api/sync?since=0", &[who], "").await;
            let changes = &reply.body["changes"];
            assert_eq!(changes["recipes"][0]["title"], "Leek soup", "{who:?}");
            assert_eq!(changes["recipes"][0]["created_by"], "sam", "{who:?}");
            let count = |table: &str| changes[table].as_array().map_or(0, Vec::len);
            assert_eq!(count("food_entries"), entries, "{who:?}");
            assert_eq!(count("recipe_marks"), marks, "{who:?}");
        }
        // The owner deleted it from their meals, so their agent is not offered it.
        let uri = "/api/food/day?date=2026-03-10";
        let day = send(&app, Method::GET, uri, &[ALEX], "").await;
        assert_eq!(day.body["recipes"], json!([]));
    }

    /// An `<img>` cannot name the person, so the drawings ask for the sign-in alone.
    #[tokio::test]
    async fn a_drawing_needs_a_sign_in_but_no_name() {
        let env = env(TWO).await;
        // An unknown picture, so nothing is fetched: 404 says the guard let the request through.
        let uri = "/api/drawings/1/violet/m/nothing";
        let open = send(&env.app(), Method::GET, uri, &[], "").await;
        assert_eq!(open.status, StatusCode::NOT_FOUND);
        let app = env.login_app(None);
        let nobody = send(&app, Method::GET, uri, &[], "").await;
        assert_eq!(nobody.status, StatusCode::UNAUTHORIZED);
        let cookie = env.sign_in(&app, "sam@example.com").await;
        let sam = send(&app, Method::GET, uri, &[("cookie", &cookie)], "").await;
        assert_eq!(sam.status, StatusCode::NOT_FOUND);
    }

    /// The food log is the owner's, as the Library is.
    #[tokio::test]
    async fn an_agent_logs_food_for_the_owner_alone() {
        let env = env(TWO).await;
        let app = env.app();
        let body = json!({"request_id": "r", "date": "2026-03-10", "name": "Soup", "kcal": 300});
        let body = body.to_string();
        let uri = "/api/food/log";
        let sam = send(&app, Method::POST, uri, &[SAM], &body).await;
        assert_eq!(sam.status, StatusCode::FORBIDDEN);
        let unnamed = send(&app, Method::POST, uri, &[], &body).await;
        assert_eq!(unnamed.status, StatusCode::OK, "{}", unnamed.body);
        let whose: Vec<String> = sqlx::query_scalar("SELECT person_id FROM food_entries")
            .fetch_all(&env.pool)
            .await
            .unwrap();
        assert_eq!(whose, ["alex"]);
        let token = env.agent_app(true, Some("made-up-token"));
        let without = send(&token, Method::POST, uri, &[], &body).await;
        assert_eq!(without.status, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn a_row_cannot_point_at_another_persons_row() {
        let env = env(TWO).await;
        let app = env.app();
        write(&app, &[ALEX], "tag").await;
        let list = |id: &str| json!({"id": id, "name": id, "created_at": 1, "updated_at": 1});
        let item = |id: &str, list: &str, parent: Option<&str>| {
            json!({"id": id, "container_id": list, "parent_item_id": parent, "name": id,
                   "created_at": 1, "updated_at": 1})
        };
        let push = async |who, changes: Value| {
            let body = json!({ "changes": changes }).to_string();
            send(&app, Method::POST, "/api/sync", &[who], &body).await
        };
        let own = json!({"containers": [list("alexs")], "items": [item("a", "alexs", None)]});
        assert_eq!(push(ALEX, own).await.status, StatusCode::OK);
        let own = json!({"containers": [list("sams")]});
        assert_eq!(push(SAM, own).await.status, StatusCode::OK);
        for changes in [
            json!({"items": [item("s", "alexs", None)]}),
            json!({"items": [item("s", "sams", Some("a"))]}),
            json!({"items": [item("s", "sams", None)],
                   "item_tags": [{"item_id": "s", "tag_id": "tag", "updated_at": 1}]}),
        ] {
            let reply = push(SAM, changes).await;
            assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
            assert!(
                reply.body["error"]
                    .as_str()
                    .unwrap()
                    .contains("FOREIGN KEY")
            );
        }
        assert_eq!(stored(&env, "sam", "items").await, 0);
    }

    #[tokio::test]
    async fn a_subscription_belongs_to_the_last_person_who_made_it() {
        let env = env(TWO).await;
        let app = env.app();
        let url = "/api/push/subscribe";
        send(&app, Method::POST, url, &[ALEX], SUBSCRIPTION).await;
        assert_eq!(stored(&env, "alex", "push_subscriptions").await, 1);
        assert_eq!(stored(&env, "sam", "push_subscriptions").await, 0);
        let reply = send(&app, Method::POST, url, &[SAM], SUBSCRIPTION).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(stored(&env, "alex", "push_subscriptions").await, 0);
        assert_eq!(stored(&env, "sam", "push_subscriptions").await, 1);
    }

    #[tokio::test]
    async fn the_push_key_is_the_owners_for_everyone() {
        let env = env(TWO).await;
        let app = env.app();
        let alex = send(&app, Method::GET, "/api/push/key", &[ALEX], "").await;
        let sam = send(&app, Method::GET, "/api/push/key", &[SAM], "").await;
        assert_eq!(alex.body, sam.body);
        assert_eq!(count(&env, "push_vapid").await, 1);
    }

    #[tokio::test]
    async fn only_the_owner_reaches_clickup() {
        let env = env(TWO).await;
        let app = env.app();
        let url = "/api/clickup/sync";
        let sam = send(&app, Method::POST, url, &[SAM], "").await;
        assert_eq!(sam.status, StatusCode::FORBIDDEN);
        let alex = send(&app, Method::POST, url, &[ALEX], "").await;
        assert_eq!(alex.status, StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn two_people_signing_in_get_their_own_data() {
        let env = env(TWO).await;
        let app = env.login_app(None);
        let alex = env.sign_in(&app, "alex@example.com").await;
        let sam = env.sign_in(&app, "Sam@example.com").await;
        let as_alex = [("cookie", alex.as_str()), ALEX];
        let as_sam = [("cookie", sam.as_str()), SAM];
        assert_eq!(write(&app, &as_alex, "a").await.status, StatusCode::OK);
        assert_eq!(write(&app, &as_sam, "s").await.status, StatusCode::OK);
        assert_eq!(tags(&app, &as_alex).await, ["a"]);
        assert_eq!(tags(&app, &as_sam).await, ["s"]);

        let session = send(&app, Method::GET, "/api/auth/session", &as_sam[..1], "").await;
        let me = person("sam", false);
        assert_eq!(
            session.body,
            json!({"login": true, "signed_in": true, "email": "sam@example.com",
                   "person": me, "people": [me], "password": false,
                   "names": {"alex": "alex", "sam": "sam"},
                   "google": {"url": ORIGIN, "fixed": false}})
        );
        let spoofed = [("cookie", sam.as_str()), ALEX];
        let session = send(&app, Method::GET, "/api/auth/session", &spoofed, "").await;
        assert_eq!(session.body["person"], me);
    }

    #[tokio::test]
    async fn the_header_never_selects_someone_else_on_a_login_host() {
        let env = env(TWO).await;
        let app = env.login_app(None);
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
        for table in ["tags", "push_subscriptions"] {
            assert_eq!(count(&env, table).await, 0);
        }
    }

    #[tokio::test]
    async fn signed_out_nothing_is_told_and_the_header_opens_nothing() {
        let env = env(TWO).await;
        let app = env.login_app(None);
        let session = send(&app, Method::GET, "/api/auth/session", &[ALEX], "").await;
        assert_eq!(
            session.body,
            json!({"login": true, "signed_in": false, "person": null, "people": [],
                "login_url": format!("{ORIGIN}/api/auth/login")})
        );
        for (verb, uri) in DATA {
            let reply = send(&app, verb.clone(), uri, &[ALEX], "{}").await;
            assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{verb} {uri}");
        }
    }

    #[tokio::test]
    async fn a_home_address_selects_by_header_unless_a_proxy_was_in_between() {
        let env = env(TWO).await;
        let app = env.login_app(None);
        let home = ("host", HOME);
        assert_eq!(write(&app, &[home, SAM], "s").await.status, StatusCode::OK);
        assert_eq!(stored(&env, "sam", "tags").await, 1);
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
    async fn a_session_ends_when_its_email_is_nobodys_and_that_account_stays_out() {
        let env = env(TWO).await;
        let app = env.login_app(None);
        let sam = env.sign_in(&app, "sam@example.com").await;
        let people = People::new(env.pool.clone(), None);
        people.set_email("sam", None).await.unwrap();
        let headers = [("cookie", sam.as_str()), SAM];
        let reply = send(&app, Method::GET, "/api/sync?since=0", &headers, "").await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
        let session = send(&app, Method::GET, "/api/auth/session", &headers, "").await;
        assert_eq!(session.body["signed_in"], false);
        assert_eq!(env.sign_in(&app, "sam@example.com").await, "");
    }

    async fn session_of(app: &Router, cookie: &str) -> Value {
        let headers = [("cookie", cookie)];
        let session = send(app, Method::GET, "/api/auth/session", &headers, "").await;
        session.body["signed_in"].clone()
    }

    /// An address given back to someone, or to somebody else, must not bring back the sessions
    /// it had before.
    #[tokio::test]
    async fn an_address_that_was_taken_away_comes_back_without_its_sessions() {
        let env = env(TWO).await;
        let app = env.login_app(None);
        let people = People::new(env.pool.clone(), None);
        for between in [None, Some("other@example.com")] {
            let sam = env.sign_in(&app, "sam@example.com").await;
            let alex = env.sign_in(&app, "alex@example.com").await;
            // The same address again changes nothing.
            people
                .set_email("sam", Some("SAM@example.com"))
                .await
                .unwrap();
            assert_eq!(session_of(&app, &sam).await, true);
            people.set_email("sam", between).await.unwrap();
            people
                .set_email("sam", Some("sam@example.com"))
                .await
                .unwrap();
            assert_eq!(session_of(&app, &sam).await, false);
            assert_eq!(session_of(&app, &alex).await, true);
        }
    }

    #[tokio::test]
    async fn a_start_with_another_login_email_ends_the_sessions_of_the_old_one_for_good() {
        let env = env(&TWO[..1]).await;
        let old = Some("first@example.com");
        let app = env.login_app(old);
        let cookie = env.sign_in(&app, "first@example.com").await;
        for (email, sessions) in [(old, 1), (Some("second@example.com"), 0)] {
            let people = People::new(env.pool.clone(), email);
            people.end_sessions_of_strangers().await.unwrap();
            assert_eq!(count(&env, "login_sessions").await, sessions);
        }
        assert_eq!(session_of(&env.login_app(old), &cookie).await, false);
    }

    #[tokio::test]
    async fn the_login_email_is_the_owners_whatever_the_table_says() {
        // The table gives the owner another email, and someone else the owner's.
        let env = env(&[
            ("alex", Some("old@example.com")),
            ("sam", Some("alex@example.com")),
        ])
        .await;
        let app = env.login_app(Some("Alex@example.com"));
        let alex = env.sign_in(&app, "alex@example.com").await;
        let headers = [("cookie", alex.as_str())];
        let session = send(&app, Method::GET, "/api/auth/session", &headers, "").await;
        assert_eq!(session.body["person"], person("alex", true));
        assert_eq!(env.sign_in(&app, "old@example.com").await, "");
    }

    /// Records which title went to which endpoint.
    #[derive(Default)]
    struct Fake {
        sent: Mutex<Vec<(String, String)>>,
        /// An endpoint whose sends never return.
        hangs: Option<&'static str>,
        /// Run once, during the first send: a browser moving while a tick is under way.
        during: Mutex<Option<(SqlitePool, push::Subscription)>>,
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
            if let Some((pool, moved)) = during {
                push::save_subscription(&pool, "sam", &moved, 1)
                    .await
                    .unwrap();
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
    fn push_loop(env: &Env, fake: &Arc<Fake>) -> JoinSet<()> {
        let mut tasks = JoinSet::new();
        let every = Duration::from_millis(20);
        tasks.spawn(push::run(env.pool.clone(), fake.clone(), every));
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
        let env = env(TWO).await;
        let app = env.app();
        for (header, name) in [(ALEX, "a"), (SAM, "s")] {
            due(&app, header, name).await;
            subscribe(&app, header, name).await;
        }
        let fake = Arc::new(Fake::default());
        let _loop = push_loop(&env, &fake);
        assert_eq!(fake.sent(2).await, [pushed("a", "a"), pushed("s", "s")]);
    }

    #[tokio::test]
    async fn a_hanging_push_service_holds_up_only_its_person() {
        let env = env(TWO).await;
        let app = env.app();
        for (header, name) in [(ALEX, "a"), (SAM, "s")] {
            due(&app, header, name).await;
            subscribe(&app, header, name).await;
        }
        let fake = Arc::new(Fake {
            hangs: Some("/a"),
            ..Fake::default()
        });
        let _loop = push_loop(&env, &fake);
        assert_eq!(fake.sent(1).await, [pushed("s", "s")]);
        // And again at a later tick, while the first one still hangs.
        due(&app, SAM, "later").await;
        assert_eq!(fake.sent(2).await, [pushed("s", "later"), pushed("s", "s")]);
    }

    #[tokio::test]
    async fn a_browser_that_moved_during_a_tick_gets_nothing_more() {
        let env = env(TWO).await;
        let app = env.app();
        due(&app, ALEX, "a").await;
        subscribe(&app, ALEX, "1").await;
        subscribe(&app, ALEX, "2").await;
        let fake = Fake::default();
        *fake.during.lock().unwrap() = Some((env.pool.clone(), subscription("2")));
        push::tick(&env.pool, &fake, "alex", push::now_ms())
            .await
            .unwrap();
        assert_eq!(*fake.sent.lock().unwrap(), [pushed("1", "a")]);
    }

    fn subscription(name: &str) -> push::Subscription {
        push::Subscription {
            endpoint: endpoint(name),
            p256dh: "k".into(),
            auth: "a".into(),
        }
    }

    /// Who holds the endpoint.
    async fn holders(env: &Env, name: &str) -> Vec<&'static str> {
        let mut found = Vec::new();
        for person in ["alex", "sam"] {
            let subscriptions = push::subscriptions(&env.pool, person).await.unwrap();
            if subscriptions.iter().any(|s| s.endpoint == endpoint(name)) {
                found.push(person);
            }
        }
        found
    }

    #[tokio::test]
    async fn two_people_taking_one_browser_at_once_leave_it_with_one() {
        let env = env(TWO).await;
        let app = env.app();
        for turn in 0..20 {
            let name = turn.to_string();
            tokio::join!(subscribe(&app, ALEX, &name), subscribe(&app, SAM, &name));
            assert_eq!(holders(&env, &name).await.len(), 1, "turn {turn}");
        }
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
fn people_are_managed_from_the_shell() {
    let dir = tempfile::tempdir().unwrap();
    let env = [("BLOCK_DB", "block.db")];
    new_database(dir.path());
    let people = |args: &[&str]| {
        let output = block(dir.path(), &[&["people"], args].concat(), &env);
        let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
        match output.status.success() {
            true => Ok(text(&output.stdout)),
            false => Err(text(&output.stderr)),
        }
    };
    let refused = |args: &[&str], why: &str| {
        let error = people(args).unwrap_err();
        assert!(error.contains(why), "{args:?}: {error}");
    };
    // The one person there has no name yet: naming them comes first.
    let list = people(&["list"]).unwrap();
    let owner = list.split_whitespace().next().unwrap().to_string();
    assert_eq!(list, format!("{owner}  (no name)  (no email)  owner\n"));
    refused(&["add", "Sam"], &format!("block people rename {owner}"));
    people(&["rename", &owner, " Alex "]).unwrap();

    people(&["add", "Sam", "--email", "Sam@example.com"]).unwrap();
    let list = people(&["add", "Kim", "--id", "kim"]).unwrap();
    let lines: Vec<&str> = list.lines().collect();
    assert_eq!(lines[0], format!("{owner}  Alex  (no email)  owner"));
    assert!(lines[1].ends_with("  Sam  sam@example.com"), "{list}");
    assert_eq!(lines[2], "kim  Kim  (no email)");
    assert_eq!(lines.len(), 3);

    refused(&["add", "Kim", "--id", "kim"], "already");
    refused(&["add", "Lee", "--id", "Lee!"], "a-z");
    refused(&["add", "Lee", "--email", "SAM@example.com"], "already");
    refused(&["add", "Lee", "--email", "nobody"], "no @");
    refused(&["add", " "], "empty");
    refused(&["add", &"x".repeat(41)], "longer than 40");
    // Two people of one name could not tell which of them to choose.
    refused(&["add", " sAM "], "already");
    refused(&["rename", "kim", "alex"], "already");
    people(&["rename", "kim", "KIM"]).unwrap();
    people(&["rename", "kim", "Kim"]).unwrap();
    refused(&["rename", "lee", "Lee"], "no person");
    refused(&["email", "lee", "lee@example.com"], "no person");

    people(&["email", "kim", "kim@example.com"]).unwrap();
    // Their own email again is no change.
    let list = people(&["email", "kim", "KIM@example.com"]).unwrap();
    assert!(list.contains("kim  Kim  kim@example.com"), "{list}");
    let list = people(&["email", "kim"]).unwrap();
    assert!(list.contains("kim  Kim  (no email)"), "{list}");
}

fn new_database(dir: &std::path::Path) {
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        let pool = block::db::open(&dir.join("block.db")).await.unwrap();
        pool.close().await;
    });
}

/// Looking at a file, such as the database a restore put aside, leaves it as it is.
#[tokio::test]
async fn listing_the_people_of_a_file_changes_nothing_about_it() {
    let dir = tempfile::tempdir().unwrap();
    let list = |file: &str| {
        let output = block(dir.path(), &["people", "list", "--db", file], &[]);
        let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
        match output.status.success() {
            true => Ok(text(&output.stdout)),
            false => Err(text(&output.stderr)),
        }
    };
    let look = || {
        let mut files: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .map(|path| (std::fs::read(&path).unwrap(), path))
            .collect();
        files.sort();
        files
    };
    let error = list("missing.db").unwrap_err();
    assert!(error.contains("no file at missing.db"), "{error}");

    let live = block::db::open(&dir.path().join("live.db")).await.unwrap();
    People::new(live.clone(), None)
        .change(&common::owner(&live).await, Some("Alex"), None)
        .await
        .unwrap();
    // While a server has it open, and as a copy.
    assert!(list("live.db").unwrap().contains("  Alex  "));
    sqlx::query("VACUUM INTO ?")
        .bind(dir.path().join("replaced.db").to_str().unwrap())
        .execute(&live)
        .await
        .unwrap();
    live.close().await;
    // A copy from before the upgrade that brought people.
    let old = dir.path().join("before.db");
    let mut conn = sqlx::SqliteConnection::connect_with(
        &sqlx::sqlite::SqliteConnectOptions::new()
            .filename(&old)
            .create_if_missing(true),
    )
    .await
    .unwrap();
    sqlx::query("CREATE TABLE containers (id TEXT)")
        .execute(&mut conn)
        .await
        .unwrap();
    conn.close().await.unwrap();

    let before = look();
    assert!(list("replaced.db").unwrap().contains("  Alex  "));
    let error = list("before.db").unwrap_err();
    assert!(error.contains("from before Block had people"), "{error}");
    assert!(before == look(), "a file changed or appeared");
}

/// `BLOCK_LOGIN_EMAIL` hides an address the owner was given before. It is still theirs.
#[test]
fn an_email_hidden_by_the_login_email_is_explained_and_can_be_removed() {
    let dir = tempfile::tempdir().unwrap();
    new_database(dir.path());
    let without = |args: &[&str]| {
        let args = [&["people"], args].concat();
        block(dir.path(), &args, &[("BLOCK_DB", "block.db")])
    };
    let with = |args: &[&str]| {
        let args = [&["people"], args].concat();
        let env = [
            ("BLOCK_DB", "block.db"),
            ("BLOCK_LOGIN_EMAIL", "new@example.com"),
        ];
        block(dir.path(), &args, &env)
    };
    let list = String::from_utf8(without(&["list"]).stdout).unwrap();
    let owner = list.split_whitespace().next().unwrap();
    assert!(without(&["rename", owner, "Alex"]).status.success());
    assert!(
        without(&["email", owner, "old@example.com"])
            .status
            .success()
    );
    assert!(with(&["add", "Sam", "--id", "sam"]).status.success());

    for args in [
        &["add", "Kim", "--email", "Old@example.com"][..],
        &["email", "sam", "old@example.com"],
    ] {
        let output = with(args);
        assert!(!output.status.success());
        let error = String::from_utf8_lossy(&output.stderr);
        assert!(!error.contains("UNIQUE"), "{error}");
        assert!(error.contains("Alex"), "{error}");
        assert!(
            error.contains(&format!("block people email {owner}")),
            "{error}"
        );
    }
    let cleared = with(&["email", owner]);
    assert!(cleared.status.success());
    let list = String::from_utf8(cleared.stdout).unwrap();
    assert!(list.contains("  Alex  new@example.com  owner"), "{list}");
    assert!(with(&["email", "sam", "old@example.com"]).status.success());
}

#[test]
fn the_owners_login_email_is_respected_from_the_shell() {
    let dir = tempfile::tempdir().unwrap();
    let env = [
        ("BLOCK_DB", "block.db"),
        ("BLOCK_LOGIN_EMAIL", "alex@example.com"),
    ];
    new_database(dir.path());
    let people = |args: &[&str]| block(dir.path(), &[&["people"], args].concat(), &env);
    let list = String::from_utf8(people(&["list"]).stdout).unwrap();
    let owner = list.split_whitespace().next().unwrap();
    assert!(list.contains("alex@example.com"), "{list}");
    assert!(people(&["rename", owner, "Alex"]).status.success());
    let taken = people(&["add", "Sam", "--email", "Alex@example.com"]);
    assert!(!taken.status.success());
    let output = people(&["email", owner, "other@example.com"]);
    assert!(!output.status.success());
    assert!(String::from_utf8_lossy(&output.stderr).contains("BLOCK_LOGIN_EMAIL"));
}

#[test]
fn serve_needs_someone_who_can_sign_in() {
    let dir = tempfile::tempdir().unwrap();
    let serve = ["serve", "--addr", "127.0.0.1:0", "--db", "block.db"];
    let vars = [
        ("BLOCK_PUBLIC_URL", "https://block.example.com"),
        ("BLOCK_GOOGLE_CLIENT_ID", "fake-client-id"),
        ("BLOCK_GOOGLE_CLIENT_SECRET", "fake-client-secret"),
    ];
    let output = block(dir.path(), &serve, &vars);
    assert!(!output.status.success());
    let error = String::from_utf8_lossy(&output.stderr);
    assert!(error.contains("BLOCK_LOGIN_EMAIL"), "{error}");
}

#[test]
fn a_password_comes_from_the_shell_and_stands_in_for_google() {
    let dir = tempfile::tempdir().unwrap();
    new_database(dir.path());
    let env = [("BLOCK_DB", "block.db")];
    let run = |args: &[&str]| block(dir.path(), &[&["people"], args].concat(), &env);
    let out = |output: &std::process::Output| String::from_utf8_lossy(&output.stdout).into_owned();
    let refused = |args: &[&str], why: &str| {
        let output = run(args);
        assert!(!output.status.success());
        let error = String::from_utf8_lossy(&output.stderr).into_owned();
        assert!(error.contains(why), "{error}");
    };
    let list = out(&run(&["list"]));
    let owner = list.split_whitespace().next().unwrap();
    refused(&["password", owner], "set that first");
    run(&["rename", owner, "Alex"]);
    run(&["add", "Sam", "--id", "sam"]);
    refused(&["password", "sam"], "the owner has a password");
    let made = out(&run(&["password", owner]));
    let line = made.lines().next().unwrap();
    let password = line.strip_prefix("New password, to be changed in Settings: ");
    assert_eq!(password.unwrap().len(), 19);
    assert!(run(&["password", "sam"]).status.success());
}
