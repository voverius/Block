use std::io::Write;

mod common;

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use block::cli::{Cli, Command, Source, import_reading};
use clap::Parser;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower::ServiceExt;

struct App {
    _dir: tempfile::TempDir,
    pool: SqlitePool,
    router: Router,
}

async fn app_with(token: Option<&str>) -> App {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    let token = token.map(str::to_string);
    let router = block::server::router_full(pool.clone(), None, 0, None, None, token);
    App {
        _dir: dir,
        pool,
        router,
    }
}

async fn app() -> App {
    app_with(None).await
}

impl App {
    async fn send(&self, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
        let request = Request::builder()
            .method(method)
            .uri(format!("/api/agent/library{uri}"))
            .header("content-type", "application/json");
        let body = body.map_or(Body::empty(), |body| Body::from(body.to_string()));
        let response = self.router.clone().oneshot(request.body(body).unwrap());
        let response = response.await.unwrap();
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        let text = String::from_utf8_lossy(&bytes).into_owned();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(json!(text)),
        )
    }

    async fn ok(&self, method: &str, uri: &str, body: Option<Value>) -> Value {
        let (status, answer) = self.send(method, uri, body).await;
        assert_eq!(status, StatusCode::OK, "{method} {uri}: {answer}");
        answer
    }

    async fn rows(&self, table: &str) -> Vec<Value> {
        let owner = common::owner(&self.pool).await;
        block::sync::table_rows(&self.pool, &owner, table)
            .await
            .unwrap()
    }

    async fn title(&self, id: &str) -> Value {
        let rows = self.rows("titles").await;
        rows.into_iter().find(|row| row["id"] == id).unwrap()
    }

    async fn rev(&self) -> i64 {
        let rev = sqlx::query_scalar("SELECT value FROM rev_counter");
        rev.fetch_one(&self.pool).await.unwrap()
    }

    async fn mark(&self, mark: Value) {
        let rows = [("title_marks".to_string(), json!([mark]))];
        self.push(rows.into()).await;
    }

    /// A push of the owner's device.
    async fn push(&self, rows: std::collections::BTreeMap<String, Value>) {
        let owner = common::owner(&self.pool).await;
        let pushed = block::sync::push(&self.pool, &owner, None, rows);
        pushed.await.unwrap();
    }
}

fn books(list: Value) -> Value {
    json!({"catalogue": {"a": {"books": list}}, "status": {}})
}

fn numbered(count: usize) -> Value {
    let book = |n: usize| json!({"id": n.to_string(), "t": format!("Book {n}"), "st": "owned"});
    books((0..count).map(book).collect())
}

fn counts(report: &Value) -> [i64; 4] {
    ["added", "changed", "removed", "unchanged"].map(|key| report[key].as_i64().unwrap())
}

#[tokio::test]
async fn a_books_file_becomes_titles() {
    let app = app().await;
    let mut file = books(json!([{
        "id": "1", "t": "First Light", "a": "Ann Author", "st": "read", "g": ["Fantasy"],
        "gr": 4.2, "n": 1200, "my": 4, "ad": "20250501", "dr": "2026-02-03", "s": 101,
        "au": true, "sr": "Dawn", "sp": 1, "sx": {"n": 2, "gr": 4.4, "lo": 4.1}
    }, {"id": "2", "t": "Unrated", "st": "read", "gr": 0}]));
    file["harmony"] = json!({"notes": {"x.md": {"gid": "2", "stars": 3.5, "a": "B"}}});
    let report = app.ok("PUT", "/books", Some(file)).await;
    assert_eq!(counts(&report), [2, 0, 0, 0]);
    let row = app.title("1").await;
    assert_eq!(row["kind"], "book");
    assert_eq!(row["state"], "finished");
    assert_eq!(row["creators"], json!(["Ann Author"]));
    assert_eq!(row["my_rating"], 4.0);
    assert_eq!(row["added_on"], "2025-05-01");
    assert_eq!(row["finished_on"], "2026-02-03");
    let series = json!({"name": "Dawn", "position": 1.0,
        "later": {"count": 2, "rating": 4.4, "lowest": 4.1}});
    let facts = json!({"shelf": 101, "audio": true, "series": series});
    assert_eq!(row["facts"], facts);
    let unrated = app.title("2").await;
    assert_eq!(
        unrated["my_rating"], 3.5,
        "the note's stars count when Goodreads has none"
    );
    assert_eq!(unrated["rating"], Value::Null);
}

#[tokio::test]
async fn a_films_file_becomes_titles_and_leaves_books_alone() {
    let app = app().await;
    app.ok("PUT", "/books", Some(numbered(1))).await;
    let films = json!([
        {"id": "tt1", "t": "Seen", "ty": "m", "my": 8, "own": 1, "dr": 20260203, "rt": 95},
        {"id": "tt2", "t": "Here", "ty": "s", "own": 1, "ad": 20260101, "ss": {"1": 8}},
        {"id": "tt3", "t": "Later", "ty": "m", "wl": 3},
        {"id": "tt4", "t": "New", "ty": "m", "rd": 20261201, "ts": 0.3, "sim": ["tt1"]}
    ]);
    let report = app.ok("PUT", "/films", Some(films)).await;
    assert_eq!(counts(&report), [4, 0, 0, 0]);
    let seen = app.title("tt1").await;
    assert_eq!(seen["state"], "finished");
    assert_eq!(seen["finished_on"], "2026-02-03");
    assert_eq!(seen["facts"], json!({"on_drive": true, "minutes": 95}));
    let here = app.title("tt2").await;
    assert_eq!(
        (&here["kind"], &here["state"]),
        (&json!("show"), &json!("owned"))
    );
    assert_eq!(app.title("tt3").await["state"], "want");
    let new = app.title("tt4").await;
    assert_eq!(new["state"], "found");
    let facts = json!({"taste": 0.3, "similar_to": ["tt1"], "released_on": "2026-12-01"});
    assert_eq!(new["facts"], facts);
}

#[tokio::test]
async fn sending_the_same_file_again_writes_no_title() {
    let app = app().await;
    let mut file = numbered(3);
    file["catalogue"]["a"]["books"][0]["gr"] = json!(4);
    file["catalogue"]["a"]["books"][0]["sp"] = json!(2.5);
    file["catalogue"]["a"]["books"][0]["sr"] = json!("S");
    app.ok("PUT", "/books", Some(file.clone())).await;
    let before = app.rows("titles").await;
    let report = app.ok("PUT", "/books", Some(file)).await;
    assert_eq!(counts(&report), [0, 0, 0, 3]);
    assert_eq!(app.rows("titles").await, before);
}

#[tokio::test]
async fn only_the_differences_are_written() {
    let app = app().await;
    app.ok("PUT", "/books", Some(numbered(20))).await;
    let rev = app.rev().await;
    let mut file = numbered(19);
    file["catalogue"]["a"]["books"][0]["gr"] = json!(4.5);
    file["catalogue"]["b"] = json!({"books": [{"id": "new", "t": "New", "st": "found"}]});
    let report = app.ok("PUT", "/books", Some(file.clone())).await;
    assert_eq!(counts(&report), [1, 1, 1, 18]);
    let rows = app.rows("titles").await;
    let written = rows.iter().filter(|row| row["rev"].as_i64() > Some(rev));
    assert_eq!(written.count(), 3);
    assert!(app.title("19").await["deleted_at"].is_i64());
    // A title that returns is live again and keeps the day it first came.
    let created = app.title("19").await["created_at"].clone();
    app.ok("PUT", "/books", Some(numbered(20))).await;
    let back = app.title("19").await;
    assert_eq!(
        (&back["deleted_at"], &back["created_at"]),
        (&Value::Null, &created)
    );
}

#[tokio::test]
async fn a_file_that_looks_incomplete_is_refused() {
    let app = app().await;
    app.ok("PUT", "/books", Some(numbered(20))).await;
    let rev = app.rev().await;
    for count in [0, 17] {
        let (status, answer) = app.send("PUT", "/books", Some(numbered(count))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(answer["error"].as_str().unwrap().contains("allow_shrink"));
    }
    assert_eq!(app.rev().await, rev);
    let report = app
        .ok("PUT", "/books?allow_shrink=true", Some(numbered(17)))
        .await;
    assert_eq!(counts(&report), [0, 0, 3, 17]);
}

#[tokio::test]
async fn a_dry_run_only_counts() {
    let app = app().await;
    let rev = app.rev().await;
    let report = app
        .ok("PUT", "/books?dry_run=true", Some(numbered(2)))
        .await;
    assert_eq!(counts(&report), [2, 0, 0, 0]);
    assert_eq!(app.rev().await, rev);
}

#[tokio::test]
async fn a_wrong_file_is_refused_with_the_reason() {
    let app = app().await;
    let odd = books(json!([{"id": "1", "t": "A", "st": "lost"}]));
    let twice = json!([{"id": "1", "t": "A", "st": "owned"}, {"id": "1", "t": "B", "st": "owned"}]);
    for (file, reason) in [(odd, "lost"), (books(twice), "twice")] {
        let (status, answer) = app.send("PUT", "/books", Some(file)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(
            answer["error"].as_str().unwrap().contains(reason),
            "{answer}"
        );
    }
    let (status, answer) = app
        .send("PUT", "/films", Some(json!([{"id": "tt1"}])))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(answer.to_string().contains("missing field"), "{answer}");
    assert!(app.rows("titles").await.is_empty());
}

#[tokio::test]
async fn facts_change_only_what_they_name_and_survive_the_next_file() {
    let app = app().await;
    app.ok("PUT", "/books", Some(numbered(2))).await;
    let facts = json!({"facts": [
        {"id": "0", "about": "A tale.", "pages": 300},
        {"id": "0", "year": 1999},
        {"id": "gone", "year": 1}
    ]});
    let report = app.ok("PATCH", "/facts", Some(facts.clone())).await;
    assert_eq!(
        report,
        json!({"changed": 2, "unchanged": 0, "unknown": ["gone"]})
    );
    let again = app.ok("PATCH", "/facts", Some(facts)).await;
    assert_eq!(again["unchanged"], 2);
    let report = app.ok("PUT", "/books", Some(numbered(2))).await;
    assert_eq!(counts(&report), [0, 0, 0, 2]);
    let row = app.title("0").await;
    assert_eq!(
        (&row["about"], &row["year"]),
        (&json!("A tale."), &json!(1999))
    );
    assert_eq!(row["facts"]["pages"], 300);
    assert_eq!(row["name"], "Book 0");
}

#[tokio::test]
async fn the_overview_tells_a_run_what_to_do() {
    let app = app().await;
    let mut file = numbered(2);
    file["status"] = json!({"discoveredAt": "2026-01-01T00:00:00Z", "alert": ""});
    app.ok("PUT", "/books", Some(file)).await;
    let view = app.ok("GET", "", None).await;
    assert_eq!(
        view["discovery"],
        json!({
            "requested": false, "min_rating": 4.0, "min_votes": 1000, "count": 20
        })
    );
    assert_eq!(view["titles"], json!({"book": {"owned": 2}}));
    let gaps = json!({"about": 2, "year": 2, "pages": 2, "hours": 0});
    assert_eq!(view["missing_facts"], gaps);
    assert_eq!(view["run"]["alert"], Value::Null);
    assert_eq!(view["run"]["discovered_at"], 1_767_225_600_000_i64);

    let later = block::push::now_ms() + 60_000;
    app.mark(json!({"title_id": "0", "queue_pos": 2.0, "updated_at": 1}))
        .await;
    app.mark(json!({"title_id": "1", "queue_pos": 1.0, "got_at": later, "updated_at": 1}))
        .await;
    let settings = json!([{"id": "settings", "updated_at": 1,
        "value": {"minRating": 4.3, "discoverRequested": later, "worthNew": true}}]);
    let rows = [("library_state".to_string(), settings)];
    app.push(rows.into()).await;
    let view = app.ok("GET", "", None).await;
    assert_eq!(view["discovery"]["requested"], true);
    assert_eq!(view["discovery"]["min_rating"], 4.3);
    let decided = json!([{"id": "1", "name": "Book 1", "mark": "got"}]);
    assert_eq!(view["decided_since_last_run"], decided);
    assert_eq!(view["queue"][0]["id"], "1");
    assert_eq!(view["queue"][1]["id"], "0");
}

#[tokio::test]
async fn an_alert_stays_until_books_arrive() {
    let app = app().await;
    let message = Some(json!({"message": "signed out"}));
    app.ok("POST", "/alert", message).await;
    assert_eq!(app.ok("GET", "", None).await["run"]["alert"], "signed out");
    app.ok("PUT", "/films", Some(json!([]))).await;
    assert_eq!(app.ok("GET", "", None).await["run"]["alert"], "signed out");
    app.ok("PUT", "/books", Some(numbered(1))).await;
    assert_eq!(app.ok("GET", "", None).await["run"]["alert"], Value::Null);
}

#[tokio::test]
async fn titles_can_be_searched_in_small_answers() {
    let app = app().await;
    let list = json!([
        {"id": "1", "t": "Beta", "a": "Ann Author", "st": "owned", "yr": 2001, "s": 101},
        {"id": "2", "t": "Alpha", "a": "Ann Author", "st": "owned"},
        {"id": "3", "t": "Gamma", "a": "Bob", "st": "read"}
    ]);
    app.ok("PUT", "/books", Some(books(list))).await;
    app.mark(json!({"title_id": "1", "queue_pos": 1.0, "updated_at": 1}))
        .await;
    let found = app
        .ok("GET", "/titles?q=ann&fields=name,queue_pos,shelf", None)
        .await;
    assert_eq!(
        found,
        json!({"total": 2, "titles": [
            {"id": "2", "name": "Alpha"},
            {"id": "1", "name": "Beta", "queue_pos": 1.0, "shelf": 101}
        ]})
    );
    let missing = app.ok("GET", "/titles?missing=year&fields=id", None).await;
    assert_eq!(missing, json!({"total": 1, "titles": [{"id": "2"}]}));
    let page = app
        .ok("GET", "/titles?limit=1&offset=2&fields=name", None)
        .await;
    assert_eq!(page["titles"], json!([{"id": "3", "name": "Gamma"}]));
    for wrong in ["/titles?missing=mood", "/titles?sate=owned"] {
        let (status, _) = app.send("GET", wrong, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{wrong}");
    }
}

#[tokio::test]
async fn a_token_closes_the_agent_routes_and_nothing_else() {
    let app = app_with(Some("secret")).await;
    let get = async |uri: &str, auth: Option<&str>| {
        let mut request = Request::get(uri);
        if let Some(auth) = auth {
            request = request.header("authorization", auth);
        }
        let request = request.body(Body::empty()).unwrap();
        app.router.clone().oneshot(request).await.unwrap().status()
    };
    for path in [
        "/api/agent",
        "/api/agent/library",
        "/api/agent/library/titles",
    ] {
        assert_eq!(get(path, None).await, StatusCode::UNAUTHORIZED);
        assert_eq!(
            get(path, Some("Bearer secreT")).await,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(get(path, Some("Bearer secret")).await, StatusCode::OK);
    }
    assert_eq!(get("/api/sync?since=0", None).await, StatusCode::OK);
    let open = app_with(Some(" ")).await;
    assert_eq!(
        open.send("GET", "", None).await.0,
        StatusCode::OK,
        "empty is unset"
    );
}

#[tokio::test]
async fn importing_the_old_page_never_undoes_a_choice_made_in_block() {
    let app = app().await;
    let bundle = json!({
        "books": numbered(3),
        "films": [{"id": "tt1", "t": "Film", "ty": "m"}],
        "facts": {"0": {"about": "A tale.", "year": 2000}},
        "halves": {"0": 4.5},
        "overrides": {"0": {"uq": 1.5}, "1": {"dismiss": 7}, "old": {"got": 9}, "2": {"snooze": 4}},
        "config": {"minRating": 3.9, "discoverRequested": "2026-12-27T11:05:00.000Z"}
    });
    let path = app._dir.path().join("reading.json");
    std::fs::File::create(&path)
        .unwrap()
        .write_all(bundle.to_string().as_bytes())
        .unwrap();
    let db = app._dir.path().join("block.db");
    let run = async || {
        let words = ["block", "import", "reading", "--db"].map(Into::into);
        let paths = [db.clone().into_os_string(), path.clone().into_os_string()];
        let cli = Cli::try_parse_from(words.into_iter().chain(paths)).unwrap();
        let Command::Import {
            source: Source::Reading(args),
        } = cli.command
        else {
            panic!("not a reading import");
        };
        import_reading(args).await.unwrap()
    };
    let first = run().await;
    assert_eq!((first.books.added, first.films.added), (3, 1));
    assert_eq!(
        (first.facts.changed, first.marks, first.settings),
        (1, 3, true)
    );
    let marks = app.rows("title_marks").await;
    let mark = |id: &str| marks.iter().find(|row| row["title_id"] == id).unwrap();
    assert_eq!(mark("0")["queue_pos"], 1.5);
    assert_eq!(mark("0")["my_rating"], 4.5);
    assert_eq!(mark("1")["dismissed_at"], 7);
    assert!(!marks.iter().any(|row| row["title_id"] == "2"));
    assert_eq!(mark("old")["got_at"], 9);
    let state = app.rows("library_state").await;
    let settings = state.iter().find(|row| row["id"] == "settings").unwrap();
    let asked = json!({"minRating": 3.9, "discoverRequested": 1_798_369_500_000_i64});
    assert_eq!(settings["value"], asked);

    let later = block::push::now_ms() + 60_000;
    app.mark(json!({"title_id": "0", "queue_pos": null, "updated_at": later}))
        .await;
    let second = run().await;
    assert_eq!(
        (second.books.unchanged, second.marks, second.settings),
        (3, 0, false)
    );
    let marks = app.rows("title_marks").await;
    let mark = marks.iter().find(|row| row["title_id"] == "0").unwrap();
    assert_eq!(mark["queue_pos"], Value::Null);
}

#[tokio::test]
async fn how_a_book_was_read_stays() {
    let app = app().await;
    let file = books(json!([{"id": "1", "t": "Done", "st": "read", "my": 4}]));
    app.ok("PUT", "/books", Some(file.clone())).await;
    let send = |day: &str, how: &str| {
        let facts = json!({"id": "1", "started_on": day, "read_as": how, "price": 12.5});
        json!({"facts": [facts]})
    };
    let facts = Some(send("2026-03-04", "audio"));
    app.ok("PATCH", "/facts", facts).await;
    let report = app.ok("PUT", "/books", Some(file)).await;
    assert_eq!(counts(&report), [0, 0, 0, 1], "a file knows neither");
    let shown = app
        .ok("GET", "/titles?fields=started_on,read_as,price", None)
        .await;
    assert_eq!(shown["titles"][0]["started_on"], "2026-03-04");
    assert_eq!(shown["titles"][0]["read_as"], "audio");
    assert_eq!(shown["titles"][0]["price"], 12.5);
    let negative = json!({"facts": [{"id": "1", "price": -1}]});
    let status = app.send("PATCH", "/facts", Some(negative)).await.0;
    assert!(status.is_client_error());
    for wrong in [send("2026-02-30", "audio"), send("2026-03-04", "tape")] {
        let status = app.send("PATCH", "/facts", Some(wrong)).await.0;
        assert!(status.is_client_error());
    }
}
