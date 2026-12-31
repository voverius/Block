use std::process::{Child, Command, Stdio};
use std::time::Duration;

use block::desk::Desk;
use reqwest::{Client, Method, StatusCode};
use serde_json::{Value, json};
use wiremock::matchers::{body_partial_json, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const TOKEN: &str = "test-token";

struct App {
    _dir: tempfile::TempDir,
    url: String,
    client: Client,
}

/// A real server, since presses and answers meet over several connections.
async fn app(answer_within: Duration) -> App {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    let desk = Desk::new(Some(TOKEN), answer_within);
    let router = block::server::router_full(pool, None, 0, None, desk, None);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    App {
        _dir: dir,
        url,
        client: Client::builder().no_proxy().build().unwrap(),
    }
}

impl App {
    async fn send(&self, method: Method, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut request = self
            .client
            .request(method, format!("{}{path}", self.url))
            .bearer_auth(TOKEN);
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        let text = response.text().await.unwrap();
        (status, serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    async fn read(&self) -> Value {
        self.send(Method::GET, "/api/desk?watch=true", None).await.1
    }
}

fn state(question: &str) -> Value {
    json!({"asks": [{"id": "D-1", "question": question}], "agents": []})
}

#[tokio::test]
async fn the_state_sent_last_is_the_one_shown() {
    let app = app(Duration::from_secs(5)).await;
    let empty = app.read().await;
    assert_eq!(
        empty,
        json!({"on": true, "stale": true, "age_ms": null, "state": null, "threads": []})
    );

    for question in ["One?", "Two?"] {
        let sent = app.send(Method::PUT, "/api/agent/desk", Some(state(question)));
        assert_eq!(sent.await.0, StatusCode::NO_CONTENT);
    }
    let shown = app.read().await;
    assert_eq!(shown["state"], state("Two?"));
    assert_eq!(shown["stale"], false);

    let bad = app.send(Method::PUT, "/api/agent/desk", Some(json!({"asks": 1})));
    assert_eq!(bad.await.0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_thread_shows_what_it_reported_last_until_it_is_done() {
    let app = app(Duration::from_secs(5)).await;
    let report = async |body: Value| {
        let mut full = json!({"project": "App", "title": "Fix export"});
        full.as_object_mut()
            .unwrap()
            .extend(body.as_object().unwrap().clone());
        let path = "/api/agent/desk/threads/t-1";
        let status = app.send(Method::PUT, path, Some(full)).await.0;
        tokio::time::sleep(Duration::from_millis(5)).await;
        (status, app.read().await["threads"].clone())
    };
    let ask = |question: &str| json!({"state": "blocked", "question": question});

    let (status, first) = report(json!({"state": "working", "doing": "Reading"})).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(
        (&first[0]["id"], &first[0]["quiet"]),
        (&json!("t-1"), &json!(false))
    );
    // Another word on the same work keeps its age; a question starts a new one.
    let (_, second) = report(json!({"state": "working", "doing": "Testing"})).await;
    assert_eq!(second[0]["doing"], "Testing");
    assert_eq!(second[0]["since"], first[0]["since"]);
    let (_, one) = report(ask("Red?")).await;
    let (_, two) = report(ask("Blue?")).await;
    assert_ne!(one[0]["since"], first[0]["since"]);
    assert_ne!(two[0]["since"], one[0]["since"]);

    for bad in [
        ask(" "),
        json!({"state": "working", "title": ""}),
        json!({"state": "working", "url": "javascript:alert(1)"}),
        json!({"state": "working", "doing": "x".repeat(81)}),
        json!({"state": "blocked", "question": "Red? Or blue?"}),
        json!({"state": "blocked", "question": "x".repeat(121)}),
    ] {
        assert_eq!(report(bad).await, (StatusCode::BAD_REQUEST, two.clone()));
    }
    let (status, none) = report(json!({"state": "done"})).await;
    assert_eq!((status, none), (StatusCode::NO_CONTENT, json!([])));
}

#[tokio::test]
async fn a_press_waits_for_the_answer_of_the_owners_computer() {
    let app = app(Duration::from_secs(5)).await;
    for (error, status) in [
        (Value::Null, StatusCode::OK),
        (json!("asked again"), StatusCode::CONFLICT),
    ] {
        let press = json!({"id": "D-1", "verdict": "approve"});
        let page = app.send(Method::POST, "/api/desk/press", Some(press.clone()));
        let sender = async {
            let next = "/api/agent/desk/next?wait=5";
            let (_, found) = app.send(Method::GET, next, None).await;
            assert_eq!(found["presses"][0]["body"], press);
            let id = &found["presses"][0]["id"];
            let to = format!("/api/agent/desk/presses/{id}");
            let first = app
                .send(Method::POST, &to, Some(json!({"error": error})))
                .await;
            assert_eq!(first.0, StatusCode::NO_CONTENT);
            let again = app
                .send(Method::POST, &to, Some(json!({"error": error})))
                .await;
            assert_eq!(again.0, StatusCode::NOT_FOUND);
        };
        let ((got, body), ()) = tokio::join!(page, sender);
        assert_eq!(got, status);
        if !error.is_null() {
            assert_eq!(body["error"], error);
        }
    }
}

#[tokio::test]
async fn a_press_nobody_took_is_never_delivered_late() {
    let app = app(Duration::from_millis(100)).await;
    let press = Some(json!({"id": "D-1", "verdict": "approve"}));
    let (status, body) = app
        .send(Method::POST, "/api/desk/press", press.clone())
        .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"], "away");
    let (_, found) = app.send(Method::GET, "/api/agent/desk/next", None).await;
    assert_eq!(found["presses"], json!([]));

    // Taken without an answer: it may have been saved, and the page must not claim either.
    let page = app.send(Method::POST, "/api/desk/press", press);
    let sender = app.send(Method::GET, "/api/agent/desk/next?wait=5", None);
    let ((_, body), _) = tokio::join!(page, sender);
    assert_eq!(body["error"], "unknown");
}

#[tokio::test]
async fn opening_the_page_wakes_the_sender() {
    let app = app(Duration::from_secs(5)).await;
    let sender = app.send(Method::GET, "/api/agent/desk/next?wait=20", None);
    let page = async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        app.send(Method::GET, "/api/desk", None).await; // a glance does not count
        tokio::time::sleep(Duration::from_millis(100)).await;
        app.read().await
    };
    let begun = std::time::Instant::now();
    let ((_, found), _) = tokio::join!(sender, page);
    assert_eq!(found, json!({"watched": true, "presses": []}));
    let took = begun.elapsed();
    assert!(took > Duration::from_millis(190) && took < Duration::from_secs(5));
}

#[tokio::test]
async fn only_the_token_opens_the_senders_side_and_only_a_desk_has_routes() {
    let app = app(Duration::from_secs(5)).await;
    let bare = |method: Method, path: &str| {
        let request = app.client.request(method, format!("{}{path}", app.url));
        request.json(&state("Forged?")).send()
    };
    for (method, path) in [
        (Method::GET, "/api/agent/desk"),
        (Method::PUT, "/api/agent/desk"),
        (Method::PUT, "/api/agent/desk/threads/t"),
        (Method::GET, "/api/agent/desk/next"),
        (Method::POST, "/api/agent/desk/presses/1"),
    ] {
        let answer = bare(method, path).await.unwrap();
        assert_eq!(answer.status(), StatusCode::UNAUTHORIZED, "{path}");
    }
    let guide = app.client.get(format!("{}/api/agent/desk", app.url));
    let guide = guide.bearer_auth(TOKEN).send().await.unwrap();
    assert!(guide.text().await.unwrap().starts_with("# The Desk"));
    // Another site can send a form to an address the owner can open, but never JSON.
    let form = app.client.post(format!("{}/api/desk/press", app.url));
    let form = form.header("content-type", "text/plain").body("{}");
    let status = form.send().await.unwrap().status();
    assert_eq!(status, StatusCode::UNSUPPORTED_MEDIA_TYPE);

    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    let without = block::server::router_with(pool, None, 0);
    let asked = axum::http::Request::get("/api/desk").body(axum::body::Body::empty());
    let answer = tower::ServiceExt::oneshot(without, asked.unwrap())
        .await
        .unwrap();
    let body = axum::body::to_bytes(answer.into_body(), 1000)
        .await
        .unwrap();
    assert_eq!(&body[..], br#"{"on":false}"#);

    assert!(Desk::new(Some("  "), Duration::ZERO).is_none());
    assert!(block::cli::desk(true, None).is_err());
    assert!(block::cli::desk(false, Some(TOKEN)).unwrap().is_none());
}

struct Sender(Child);

impl Drop for Sender {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[tokio::test]
async fn the_sender_connects_a_desk_with_block() {
    let app = app(Duration::from_secs(8)).await;
    let home = tempfile::tempdir().unwrap();
    let desk = MockServer::start().await;
    // A chat the desk lists with the age of a restart.
    let row = |id: &str, state: &str, since: &str| json!({"id": id, "kind": "lead", "state": state, "since": since});
    let mut desks = state("Real?");
    desks["agents"] = json!([
        row("old", "idle", "2026-03-10T12:00:00+00:00"),
        row("busy", "work", "2026-03-10T12:00:00+00:00"),
        row("lost", "work", "2026-03-10T12:00:00+00:00"),
    ]);
    desks["agents"][1]["app"] = json!("claude://busy");
    desks["asks"][0]["chat"] = json!({"app": "claude://busy"});
    let records = home.path().join(".config/Claude/claude-code-sessions/a/b");
    std::fs::create_dir_all(&records).unwrap();
    for id in ["old", "busy", "unlisted"] {
        let record = json!({"cliSessionId": id, "lastActivityAt": 1_773_000_000_000_i64});
        std::fs::write(records.join(format!("local_{id}.json")), record.to_string()).unwrap();
    }
    // One is a thread of a project, which its transcript names, and one of an unknown project.
    let transcripts = home.path().join(".claude/projects/-tmp");
    std::fs::create_dir_all(&transcripts).unwrap();
    for id in ["busy", "lost"] {
        let record =
            json!({"cliSessionId": id, "remoteControlSpawn": {"projectThreadChild": true}});
        std::fs::write(records.join(format!("local_{id}.json")), record.to_string()).unwrap();
    }
    let told =
        "Project: \"Garden\" (id: `chan_1`)\nhttps://claude.ai/code/project/chan_1?thread=cmsg_2";
    let line = json!({"type": "snapshot", "text": told}).to_string();
    std::fs::write(transcripts.join("busy.jsonl"), format!("{{}}\n{line}\n")).unwrap();
    let logo = home.path().join("logo.png");
    std::fs::write(&logo, b"\x89PNG").unwrap();
    // Notes what it is asked to open.
    let bin = home.path().join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let opened = home.path().join("opened");
    let program = bin.join("xdg-open");
    std::fs::write(
        &program,
        format!("#!/bin/sh\necho \"$*\" >> {}\n", opened.display()),
    )
    .unwrap();
    let runs = std::os::unix::fs::PermissionsExt::from_mode(0o755);
    std::fs::set_permissions(&program, runs).unwrap();
    Mock::given(method("GET"))
        .and(path("/desk/api/state"))
        .respond_with(ResponseTemplate::new(200).set_body_json(desks))
        .mount(&desk)
        .await;
    let refused = ResponseTemplate::new(400).set_body_json(json!({"error": "no open ask"}));
    Mock::given(method("POST"))
        .and(body_partial_json(json!({"id": "D-9"})))
        .respond_with(refused)
        .mount(&desk)
        .await;
    Mock::given(method("POST"))
        .and(path("/desk/api/press"))
        .and(body_partial_json(json!({"id": "D-1"})))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"ok": true})))
        .expect(1)
        .mount(&desk)
        .await;
    let script = concat!(env!("CARGO_MANIFEST_DIR"), "/deploy/desk-sender.py");
    let _sender = Sender(
        Command::new("python3")
            .arg(script)
            .env("DESK_URL", format!("{}/desk/", desk.uri()))
            .env("BLOCK_URL", &app.url)
            .env("BLOCK_AGENT_TOKEN", TOKEN)
            .env("DESK_NAME", "My Desk")
            .env("DESK_LOGO", &logo)
            .env("HOME", home.path())
            .env(
                "PATH",
                format!("{}:/usr/local/bin:/usr/bin:/bin", bin.display()),
            )
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let mut shown = Value::Null;
    for _ in 0..100 {
        shown = app.read().await;
        if !shown["state"].is_null() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let links = json!({"app": "claude://claude.ai/code/project/chan_1?thread=cmsg_2",
        "web": "https://claude.ai/code/project/chan_1?thread=cmsg_2"});
    let ask = &shown["state"]["asks"][0];
    assert_eq!((&ask["project"], &ask["chat"]), (&json!("Garden"), &links));
    let agents = shown["state"]["agents"].as_array().unwrap();
    let ages: Vec<_> = agents.iter().map(|g| (&g["id"], &g["since"])).collect();
    let levels: Vec<_> = agents
        .iter()
        .map(|g| (&g["level"], &g["project"]))
        .collect();
    let (thread, garden) = (json!("thread"), json!("Garden"));
    let none = &Value::Null;
    assert_eq!(levels, [(none, none), (&thread, &garden), (&thread, none)]);
    assert_eq!(agents[1]["web"], links["web"]);
    let ids = [json!("old"), json!("busy"), json!("lost")];
    let last = json!("2026-03-08T20:00:00+00:00");
    let restart = json!("2026-03-10T12:00:00+00:00");
    assert_eq!(
        ages,
        [(&ids[0], &last), (&ids[1], &restart), (&ids[2], &restart)]
    );
    assert_eq!(shown["state"]["name"], "My Desk");
    assert_eq!(shown["state"]["logo"], "data:image/png;base64,iVBORw==");

    let press = |id: &str| Some(json!({"id": id, "verdict": "approve"}));
    let (status, _) = app
        .send(Method::POST, "/api/desk/press", press("D-1"))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = app
        .send(Method::POST, "/api/desk/press", press("D-9"))
        .await;
    assert_eq!(
        (status, &body["error"]),
        (StatusCode::CONFLICT, &json!("no open ask"))
    );

    let chat = "claude://claude.ai/code/project/chan_1?thread=cmsg_2";
    for (href, status) in [
        (chat, StatusCode::OK),
        ("claude://claude.ai/settings", StatusCode::CONFLICT),
        (
            "claude://claude.ai/epitaxy/local_1 --x",
            StatusCode::CONFLICT,
        ),
        ("https://example.com/", StatusCode::CONFLICT),
    ] {
        let press = json!({"id": "x", "verdict": "open", "href": href});
        let got = app.send(Method::POST, "/api/desk/press", Some(press)).await;
        assert_eq!(got.0, status, "{href}");
    }
    let opened = std::fs::read_to_string(opened).unwrap();
    assert_eq!(opened, format!("{chat}\n"));
}
