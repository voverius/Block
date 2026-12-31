//! Food: the tables sync, the agent route logs once, and the import never takes the owner's
//! edits away. Every recipe here is invented.

use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower::ServiceExt;

async fn open() -> (SqlitePool, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    (pool, dir)
}

async fn call(pool: &SqlitePool, request: Request<Body>) -> (u16, Value) {
    let app = block::server::router(pool.clone(), None);
    let response = app.oneshot(request).await.unwrap();
    let status = response.status().as_u16();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn get(pool: &SqlitePool, path: &str) -> (u16, Value) {
    call(pool, Request::get(path).body(Body::empty()).unwrap()).await
}

async fn post(pool: &SqlitePool, path: &str, body: Value) -> (u16, Value) {
    let request = Request::post(path)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    call(pool, request).await
}

async fn changes(pool: &SqlitePool, since: i64) -> Value {
    get(pool, &format!("/api/sync?since={since}")).await.1
}

#[tokio::test]
async fn food_rows_pushed_by_a_device_come_back_on_pull() {
    let (pool, _dir) = open().await;
    let row = |mut row: Value| {
        row["updated_at"] = json!(5);
        row
    };
    let body = json!({"changes": {
        "foods": [row(json!({"id": "f1", "name": "Oats", "aliases": ["porridge"],
            "kcal": 370.0, "staple": 0}))],
        "recipes": [row(json!({"id": "r1", "title": "Test stew", "slots": ["dinner"],
            "portions": 4.0, "figures_basis": "unknown"}))],
        "recipe_ingredients": [row(json!({"id": "i1", "recipe_id": "r1", "position": 1,
            "food_id": "f1", "name": "Oats", "grams": 40.0}))],
        "food_phases": [row(json!({"id": "h1", "kind": "keto", "start_date": "2026-03-01",
            "days": 14, "kcal": 1600.0}))],
        "food_entries": [row(json!({"id": "e1", "date": "2026-03-02", "name": "Test stew",
            "portions": 1.0, "kcal": 450.0,
            "source": "hand"}))],
        "food_days": [row(json!({"id": "d1", "date": "2026-03-02", "kcal": 1600.0,
            "yolo_kcal": 4000.0}))],
    }});
    let (status, reply) = post(&pool, "/api/sync", body).await;
    assert_eq!(status, 200, "{reply}");

    let all = changes(&pool, 0).await;
    for table in [
        "foods",
        "recipes",
        "recipe_ingredients",
        "food_phases",
        "food_entries",
        "food_days",
    ] {
        assert_eq!(
            all["changes"][table].as_array().map(Vec::len),
            Some(1),
            "{table}"
        );
    }
    assert_eq!(all["changes"]["foods"][0]["aliases"], json!(["porridge"]));
    assert_eq!(all["changes"]["recipes"][0]["slots"], json!(["dinner"]));
    assert_eq!(all["changes"]["food_entries"][0]["kcal"], json!(450.0));
}

// Pinned in web/src/lib/food.test.ts too: both sides must derive the same ids.
const DAY: &str = "1d147111-8fe1-5f9c-8d69-cdfc8df774a5";

async fn push(pool: &SqlitePool, rows: Value) {
    let (status, reply) = post(pool, "/api/sync", json!({ "changes": rows })).await;
    assert_eq!(status, 200, "{reply}");
}

async fn log(pool: &SqlitePool, body: Value) -> (u16, Value) {
    post(pool, "/api/food/log", body).await
}

fn entries(all: &Value) -> Vec<Value> {
    all["changes"]["food_entries"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

fn soup(request: &str) -> Value {
    json!({"request_id": request, "date": "2026-03-10", "name": "Test soup", "kcal": 300,
        "protein": 20, "time": "12:30", "slot": "lunch"})
}

#[tokio::test]
async fn an_agent_log_reaches_devices_once_however_often_it_is_sent() {
    let (pool, _dir) = open().await;
    let (status, first) = log(&pool, soup("a1")).await;
    assert_eq!(status, 200, "{first}");
    assert_eq!(first["created"], json!(true));
    let rev = changes(&pool, 0).await["rev"].clone();

    let (status, again) = log(&pool, soup("a1")).await;
    assert_eq!(status, 200);
    assert_eq!(again["created"], json!(false));
    assert_eq!(again["entry"]["id"], first["entry"]["id"]);

    let all = changes(&pool, 0).await;
    assert_eq!(all["rev"], rev, "a retry changes nothing");
    let rows = entries(&all);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["source"], json!("agent"));
    assert_eq!(rows[0]["time"], json!("12:30"));
    assert_eq!(rows[0]["portions"], json!(1.0));
    // Targets come from the plan: the day row is left to Yolo.
    assert!(
        all["changes"]["food_days"]
            .as_array()
            .is_none_or(Vec::is_empty)
    );
}

#[tokio::test]
async fn a_retry_never_brings_back_a_deleted_entry() {
    let (pool, _dir) = open().await;
    let (_, first) = log(&pool, soup("a1")).await;
    let mut row = first["entry"].clone();
    row["deleted_at"] = json!(9_999_999_999_999_i64);
    row["updated_at"] = json!(9_999_999_999_999_i64);
    push(&pool, json!({"food_entries": [row]})).await;

    log(&pool, soup("a1")).await;
    let rows = entries(&changes(&pool, 0).await);
    assert_eq!(rows.len(), 1);
    assert!(!rows[0]["deleted_at"].is_null());
}

#[tokio::test]
async fn the_agent_route_says_plainly_what_is_wrong() {
    let (pool, _dir) = open().await;
    let cases = [
        ("request_id", json!(""), "request_id"),
        ("date", json!("2026-02-30"), "date"),
        ("time", json!("25:00"), "time"),
        ("slot", json!("brunch"), "slot"),
        ("name", json!("  "), "name"),
        ("kcal", json!(-1), "kcal"),
        ("protein", json!(100_000), "protein"),
        ("portions", json!(0), "portions"),
        ("recipe_id", json!("nope"), "recipe"),
        ("colour", json!("red"), "colour"),
    ];
    for (field, value, word) in cases {
        let mut body = soup("bad");
        body[field] = value;
        let (status, reply) = log(&pool, body).await;
        assert_eq!(status, 400, "{field}: {reply}");
        let message = reply["error"].as_str().unwrap_or_default();
        assert!(message.contains(word), "{field}: {message}");
    }
    let mut missing = soup("bad");
    missing.as_object_mut().unwrap().remove("kcal");
    assert_eq!(log(&pool, missing).await.0, 400);
    assert!(entries(&changes(&pool, 0).await).is_empty());

    for path in ["/api/food/day", "/api/food/day?date=yesterday"] {
        let (status, reply) = get(&pool, path).await;
        assert_eq!(status, 400, "{path}");
        assert!(reply["error"].as_str().unwrap().contains("date"), "{reply}");
    }
}

#[tokio::test]
async fn the_day_route_gives_what_an_agent_needs_to_match() {
    let (pool, _dir) = open().await;
    push(
        &pool,
        json!({"recipes": [{"id": "r1", "title": "Test stew", "kcal": 450.0, "updated_at": 1}]}),
    )
    .await;
    push(
        &pool,
        json!({
            "food_entries": [{"id": "e1", "date": "2026-03-10", "name": "Test stew",
                "portions": 1.0, "kcal": 300.0, "protein": 25.0, "updated_at": 1}],
            "food_days": [{"id": DAY, "date": "2026-03-10", "kcal": 1800.0,
                "yolo_kcal": 4000.0, "updated_at": 1}],
        }),
    )
    .await;
    let (status, day) = get(&pool, "/api/food/day?date=2026-03-10").await;
    assert_eq!(status, 200, "{day}");
    // A stored day row never sets the target.
    assert_eq!(
        day["targets"],
        json!({"kcal": null, "protein": null, "carbs": null, "fat": null, "fibre": null})
    );
    assert_eq!(day["total_kcal"], json!(4000.0));
    assert_eq!(day["logged"]["kcal"], json!(300.0));
    assert_eq!(day["logged"]["protein"], json!(25.0));
    assert_eq!(day["entries"].as_array().unwrap().len(), 1);
    assert_eq!(day["recipes"][0], json!({"id": "r1", "title": "Test stew"}));
}

fn write(dir: &std::path::Path, name: &str, value: &Value) -> std::path::PathBuf {
    let path = dir.join(name);
    std::fs::write(&path, value.to_string()).unwrap();
    path
}

fn invented(dir: &std::path::Path, kcal: f64) -> block::food::Files {
    let found = json!({"checked": "x", "recipes": [
        {"title": "Perfect Low-Carb Taco Salad", "url": "https://example.test/taco",
            "meal": "lunch", "phase": "keto", "portions": 2, "kcal": 400.0,
            "protein_g": 30.0, "fat_g": 25.0, "carbs_g": 8.0, "fibre_g": null,
            "minutes": 20, "tags": [],
            "ingredients": [{"name": "Beans", "amount": 200, "unit": "g",
                "aisle": "tins and jars", "staple": false, "as_stated": "200 g"}]}]});
    let own = json!([
        {"title": "Invented porridge", "source_url": null, "meal": "snack", "portions": null,
            "minutes": null, "favourite": true, "problem": null,
            "per_portion": {"kcal": kcal, "protein_g": null, "carbs_g": null,
                "fat_g": null, "fibre_g": null},
            "figures_basis": "stated",
            "ingredients": [
                {"name": "porridge oats", "food": "Oats", "amount": 40, "unit": "g",
                    "grams": 40, "optional": false},
                {"name": "pinch of magic", "food": null, "amount": null, "unit": null,
                    "grams": null, "optional": true}]}]);
    let foods = json!([{"name": "Oats", "aliases": ["porridge"], "aisle": "bread and grains",
        "staple": false, "kcal": 370, "protein_g": 13.0, "carbs_g": 60.0, "fat_g": 7.0,
        "fibre_g": 10.0, "g_per_piece": null, "g_per_ml": null, "basis": "x"}]);
    block::food::Files {
        recipes: Some(write(dir, "recipes.json", &found)),
        own: Some(write(dir, "own.json", &own)),
        foods: Some(write(dir, "foods.json", &foods)),
    }
}

fn text<'a>(row: &'a Value, key: &str) -> &'a str {
    row[key].as_str().unwrap()
}

fn by<'a>(all: &'a Value, table: &str, key: &str, value: &str) -> &'a Value {
    all["changes"][table]
        .as_array()
        .and_then(|rows| rows.iter().find(|row| row[key] == json!(value)))
        .unwrap_or_else(|| panic!("no {table} {value}"))
}

#[tokio::test]
async fn the_import_is_idempotent_and_goes_out_through_sync() {
    let (pool, dir) = open().await;
    let files = invented(dir.path(), 350.0);
    block::food::import(&pool, &files, 100).await.unwrap();

    let all = changes(&pool, 0).await;
    let porridge = by(&all, "recipes", "title", "Invented porridge");
    assert_eq!(porridge["own"], json!(1));
    let mark = by(&all, "recipe_marks", "recipe_id", text(porridge, "id"));
    assert_eq!(mark["favourite"], json!(1));
    assert_eq!(porridge["slots"], json!([]));
    assert_eq!(porridge["kcal"], json!(350.0));
    assert_eq!(porridge["suggestable"], json!(1));
    assert_eq!(porridge["tags"], json!(["Breakfast", "Oats & yoghurt"]));
    let taco = by(&all, "recipes", "title", "Perfect Low-Carb Taco Salad");
    assert_eq!(taco["tags"], json!(["Lunch", "Soups & veg"]));
    assert_eq!(taco["own"], json!(0));
    assert_eq!(taco["slots"], json!(["lunch"]));
    assert_eq!(taco["phase"], json!("keto"));
    assert_eq!(taco["suggestable"], json!(1));
    assert_eq!(taco["figures_basis"], json!("stated"));
    let oats = by(&all, "recipe_ingredients", "name", "porridge oats");
    assert_eq!(oats["food_id"], by(&all, "foods", "name", "Oats")["id"]);
    assert_eq!(oats["recipe_id"], porridge["id"]);
    assert_eq!(oats["grams"], json!(40.0));
    assert_eq!(oats["aisle"], json!("bread and grains"));

    block::food::import(&pool, &files, 200).await.unwrap();
    assert_eq!(
        changes(&pool, 0).await["rev"],
        all["rev"],
        "a re-run writes nothing"
    );

    let newer = invented(dir.path(), 360.0);
    block::food::import(&pool, &newer, 300).await.unwrap();
    let after = changes(&pool, all["rev"].as_i64().unwrap()).await;
    let changed = by(&after, "recipes", "title", "Invented porridge");
    assert_eq!(changed["kcal"], json!(360.0));
    assert_eq!(changed["id"], porridge["id"]);
}

#[tokio::test]
async fn the_import_never_overwrites_what_the_owner_changed() {
    let (pool, dir) = open().await;
    block::food::import(&pool, &invented(dir.path(), 350.0), 100)
        .await
        .unwrap();
    let all = changes(&pool, 0).await;
    let mut edited = by(&all, "recipes", "title", "Invented porridge").clone();
    edited["kcal"] = json!(999.0);
    edited["updated_at"] = json!(150);
    let mut gone = by(&all, "recipes", "title", "Perfect Low-Carb Taco Salad").clone();
    gone["deleted_at"] = json!(150);
    gone["updated_at"] = json!(150);
    push(&pool, json!({"recipes": [edited, gone]})).await;
    let rev = changes(&pool, 0).await["rev"].clone();

    block::food::import(&pool, &invented(dir.path(), 360.0), 200)
        .await
        .unwrap();
    assert_eq!(changes(&pool, 0).await["rev"], rev);
}

/// A stretch as the app stores it: the calories and the rule its grams come from.
fn stretch(id: &str, start: &str, days: i64, kcal: i64, macros: [Value; 4], updated: i64) -> Value {
    let [protein, carbs, fat, fibre] = macros;
    json!({"id": id, "kind": id, "start_date": start, "days": days, "kcal": kcal,
        "rule": {"name": id, "colour": "#5b8def", "protein": protein, "carbs": carbs,
            "fat": fat, "fibre": fibre},
        "updated_at": updated})
}

#[tokio::test]
async fn a_free_day_leaves_carbs_and_fat_open() {
    let (pool, _dir) = open().await;
    let g = |value: i64| json!({"value": value, "unit": "g"});
    let free = stretch(
        "free",
        "2026-03-09",
        3,
        2500,
        [g(150), Value::Null, Value::Null, g(30)],
        1,
    );
    push(&pool, json!({"food_phases": [free]})).await;
    let (_, day) = get(&pool, "/api/food/day?date=2026-03-10").await;
    assert_eq!(
        day["targets"],
        json!({"kcal": 2500.0, "protein": 150.0, "carbs": null, "fat": null, "fibre": 30.0})
    );
    assert_eq!(day["phase"], json!({"kind": "free", "day": 2, "days": 3}));
}

/// The latest start wins, then the latest written; a row without a rule counts as none.
#[tokio::test]
async fn the_stretch_of_a_day_is_the_newest_one_with_a_rule() {
    let (pool, _dir) = open().await;
    let open_macros = || [Value::Null, Value::Null, Value::Null, Value::Null];
    push(
        &pool,
        json!({"food_phases": [
            stretch("long", "2026-03-01", 100, 2000, open_macros(), 9),
            stretch("first", "2026-03-05", 5, 1800, open_macros(), 1),
            stretch("second", "2026-03-05", 5, 1700, open_macros(), 2),
            {"id": "bare", "kind": "keto", "start_date": "2026-03-07", "days": 1,
                "kcal": 1200, "updated_at": 3},
        ]}),
    )
    .await;
    for (date, kcal) in [
        ("2026-03-04", 2000.0),
        ("2026-03-07", 1700.0),
        ("2026-03-10", 2000.0),
    ] {
        let (_, day) = get(&pool, &format!("/api/food/day?date={date}")).await;
        assert_eq!(day["targets"]["kcal"], json!(kcal), "{date}");
    }
}

/// Garmin rows come from the server alone, so they go in by hand.
async fn insert(pool: &SqlitePool, table: &str, row: &Value) {
    let mut row = row.as_object().unwrap().clone();
    if table == "garmin_activities" {
        row.entry("start").or_insert(json!("07:00"));
    }
    let columns = row.keys().cloned().collect::<Vec<_>>().join(", ");
    let marks = vec!["?"; row.len()].join(", ");
    let sql = format!(
        "INSERT INTO {table} (person_id, {columns}) VALUES ((SELECT id FROM people), {marks})"
    );
    let mut query = sqlx::query(sqlx::AssertSqlSafe(sql));
    for value in row.values() {
        query = match value {
            Value::Null => query.bind(None::<f64>),
            Value::String(text) => query.bind(text.clone()),
            other => query.bind(other.as_f64()),
        };
    }
    query.execute(pool).await.unwrap();
}

/// Two made-up people: web/src/lib/dayTargets.test.ts expects the same figures from the same file.
#[tokio::test]
async fn each_person_gets_their_own_figures() {
    let people: Value = serde_json::from_str(include_str!("fixtures/two_people.json")).unwrap();
    let people = people.as_array().unwrap();
    assert_eq!(people.len(), 2);
    for person in people {
        let (pool, _dir) = open().await;
        let settings: Vec<Value> = ["burn", "goal", "diets"]
            .iter()
            .map(|id| json!({"id": id, "updated_at": 1, "value": person[id]}))
            .collect();
        push(&pool, json!({ "settings": settings })).await;
        for (table, rows) in person["tables"].as_object().unwrap() {
            if table.starts_with("garmin_") {
                for row in rows.as_array().unwrap() {
                    insert(&pool, table, row).await;
                }
            } else {
                push(&pool, json!({ table: rows })).await;
            }
        }
        for expect in person["expect"].as_array().unwrap() {
            let date = expect["date"].as_str().unwrap();
            let (status, day) = get(&pool, &format!("/api/food/day?date={date}")).await;
            assert_eq!(status, 200, "{day}");
            let who = format!("{} on {date}", person["who"]);
            for key in ["kcal", "protein", "carbs", "fat", "fibre"] {
                assert_eq!(
                    day["targets"][key].as_f64(),
                    expect["targets"][key].as_f64(),
                    "{who}: {key} in {day}"
                );
            }
            assert_eq!(
                day["budget"]["total"].as_f64(),
                expect["total"].as_f64(),
                "{who}: total in {day}"
            );
        }
    }
}

#[tokio::test]
async fn the_import_keeps_add_ons_apart() {
    let (pool, dir) = open().await;
    let found = json!({"recipes": [], "addons": [
        {"id": "x", "name": "Invented curd", "serving": 200, "unit": "g", "kcal": 130.0,
            "protein_g": 24.0, "fat_g": 1.0, "carbs_g": 8.0, "fibre_g": 0.0,
            "aisle": "dairy and eggs"}]});
    let files = block::food::Files {
        recipes: Some(write(dir.path(), "recipes.json", &found)),
        ..Default::default()
    };
    block::food::import(&pool, &files, 100).await.unwrap();
    let all = changes(&pool, 0).await;
    let curd = by(&all, "recipes", "title", "Invented curd");
    assert_eq!(curd["addon"], json!(1));
    assert_eq!(curd["slots"], json!([]));
    assert_eq!(curd["portions"], json!(1.0));
    assert_eq!(curd["kcal"], json!(130.0));
    assert_eq!(curd["figures_basis"], json!("stated"));
    let one = by(
        &all,
        "recipe_ingredients",
        "recipe_id",
        curd["id"].as_str().unwrap(),
    );
    assert_eq!(
        (one["amount"].clone(), one["grams"].clone()),
        (json!(200.0), json!(200.0))
    );

    block::food::import(&pool, &files, 200).await.unwrap();
    assert_eq!(changes(&pool, 0).await["rev"], all["rev"]);
}

/// The phone set Yolo while offline, the agent logged the day's first food: both stay.
#[tokio::test]
async fn yolo_set_offline_survives_the_agents_log_in_either_order() {
    for phone_first in [false, true] {
        let (pool, _dir) = open().await;
        let yolo = json!({"food_days": [{"id": DAY, "date": "2026-03-10", "kcal": null,
            "yolo_kcal": 4000.0, "created_at": 5, "updated_at": 5}]});
        if phone_first {
            push(&pool, yolo.clone()).await;
        }
        log(&pool, soup("y1")).await;
        if !phone_first {
            push(&pool, yolo).await;
        }
        let (_, day) = get(&pool, "/api/food/day?date=2026-03-10").await;
        assert_eq!(day["yolo_kcal"], json!(4000.0), "{day}");
        assert_eq!(day["total_kcal"], json!(4000.0));
        assert_eq!(entries(&changes(&pool, 0).await).len(), 1);
    }
}

#[tokio::test]
async fn a_retry_without_its_request_row_stays_one_entry() {
    let (pool, _dir) = open().await;
    log(&pool, soup("s1")).await;
    sqlx::query("DELETE FROM food_requests")
        .execute(&pool)
        .await
        .unwrap();
    let (_, again) = log(&pool, soup("s1")).await;
    assert_eq!(again["created"], json!(false), "{again}");
    assert_eq!(entries(&changes(&pool, 0).await).len(), 1);
}

#[tokio::test]
async fn the_day_route_names_unknown_macros_and_the_drink_sizes() {
    let (pool, _dir) = open().await;
    push(
        &pool,
        json!({"food_entries": [{"id": "a", "date": "2026-03-10", "name": "Test wrap",
            "portions": 1.0, "kcal": 700.0, "protein": 30.0, "updated_at": 1}]}),
    )
    .await;
    let (_, day) = get(&pool, "/api/food/day?date=2026-03-10").await;
    assert_eq!(day["unknown"], json!(["carbs", "fat", "fibre"]), "{day}");
    let drink = |name: &str, size: &str, kcal: u32, alcohol: u32, carbs: u32| {
        json!({"name": name, "size": size, "kcal": kcal, "alcohol": alcohol, "carbs": carbs,
            "protein": 0, "fat": 0, "fibre": 0})
    };
    assert_eq!(
        day["drinks"],
        json!([
            drink("Beer", "330 ml", 130, 13, 10),
            drink("Wine", "150 ml", 125, 15, 4),
            drink("Spirit", "50 ml", 110, 16, 0),
        ])
    );
}

#[tokio::test]
async fn a_drink_said_in_spanish_is_logged_under_its_english_name() {
    let (pool, _dir) = open().await;
    let said = [
        ("Caña", "Beer", "200 ml"),
        ("tercio", "Beer", "330 ml"),
        ("Copa", "Spirit", "50 ml"),
        ("vino", "Wine", "150 ml"),
    ];
    for (word, name, size) in said {
        let body = json!({"request_id": word, "date": "2026-03-10", "name": word, "kcal": 90});
        let (status, reply) = log(&pool, body).await;
        assert_eq!(status, 200, "{reply}");
        assert_eq!(reply["entry"]["name"], json!(name), "{word}");
        assert_eq!(reply["entry"]["note"], json!(size), "{word}");
    }
}

#[tokio::test]
async fn a_days_budget_takes_half_of_what_sport_burnt() {
    let (pool, _dir) = open().await;
    for sql in [
        "INSERT INTO garmin_days (person_id, id, date, resting_kcal, created_at, updated_at)
            SELECT id, 'd', '2026-03-02', 1728.0, 1, 1 FROM people",
        // 600 less an hour of resting (72), and a walk that counts as moving.
        "INSERT INTO garmin_activities
            (person_id, id, date, type, start, seconds, kcal, created_at, updated_at)
            SELECT id, 'a', '2026-03-02', 'running', '07:00', 3600, 600.0, 1, 1 FROM people
            UNION ALL
            SELECT id, 'b', '2026-03-02', 'walking', '12:00', 3600, 300.0, 1, 1 FROM people",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    push(
        &pool,
        json!({"workouts": [
            {"id": "w1", "task_id": "", "type": "row", "day": "2026-03-02", "kcal": 200.0,
                "created_at": 1, "updated_at": 1},
            // Garmin's own row and weights are not counted twice.
            {"id": "w2", "task_id": "", "type": "run", "day": "2026-03-02", "kcal": 500.0,
                "garmin_activity_id": "a", "created_at": 1, "updated_at": 1},
            {"id": "w3", "task_id": "", "type": "weights", "day": "2026-03-02", "kcal": 500.0,
                "created_at": 1, "updated_at": 1}]}),
    )
    .await;
    let open = [Value::Null, Value::Null, Value::Null, Value::Null];
    push(
        &pool,
        json!({"food_phases": [stretch("diet", "2026-03-02", 2, 1600, open, 1)]}),
    )
    .await;
    let (status, day) = get(&pool, "/api/food/day?date=2026-03-02").await;
    assert_eq!(status, 200, "{day}");
    // (528 + 200) / 2, down to tens.
    assert_eq!(
        day["budget"],
        json!({"base": 1600.0, "sport": 360.0, "total": 1960.0})
    );
    let (_, rest) = get(&pool, "/api/food/day?date=2026-03-03").await;
    assert_eq!(
        rest["budget"],
        json!({"base": 1600.0, "sport": 0.0, "total": 1600.0})
    );
    // No diet and nothing to work a figure out from: no budget, and sport adds to nothing.
    let (_, none) = get(&pool, "/api/food/day?date=2026-03-04").await;
    assert_eq!(
        none["budget"],
        json!({"base": null, "sport": 0.0, "total": null})
    );
}

#[tokio::test]
async fn the_import_and_the_migration_give_a_title_the_same_kind() {
    let (pool, dir) = open().await;
    // the web app is held to these cases too: web/src/lib/mealTypes.test.ts
    let cases: Vec<Value> = serde_json::from_str(include_str!("fixtures/meal_types.json")).unwrap();
    let titles: Vec<(&str, &Value, &Value)> = cases
        .iter()
        .map(|c| (c["title"].as_str().unwrap(), c, &c["tags"]))
        .collect();
    let found: Vec<Value> = titles
        .iter()
        .map(|(title, c, _)| {
            json!({"title": title, "meal": c["meal"], "portions": 1, "kcal": c["kcal"],
                "protein_g": 1.0, "fat_g": 1.0, "carbs_g": 1.0, "fibre_g": null,
                "ingredients": []})
        })
        .collect();
    let files = block::food::Files {
        recipes: Some(write(
            dir.path(),
            "recipes.json",
            &json!({"recipes": found}),
        )),
        ..Default::default()
    };
    block::food::import(&pool, &files, 100).await.unwrap();
    let all = changes(&pool, 0).await;
    for (title, _, kind) in &titles {
        assert_eq!(
            by(&all, "recipes", "title", title)["tags"],
            **kind,
            "{title}"
        );
    }

    let sql = include_str!("../migrations/0039_catalogue.sql");
    let from = sql.find("WITH named AS (").unwrap();
    let update = &sql[from..from + sql[from..].find(';').unwrap()];
    sqlx::raw_sql(update).execute(&pool).await.unwrap();
    let after = changes(&pool, 0).await;
    for (title, _, kind) in &titles {
        assert_eq!(
            by(&after, "recipes", "title", title)["tags"],
            **kind,
            "{title}"
        );
    }
}

#[tokio::test]
async fn a_figure_the_owner_picked_rules_over_the_measured_one() {
    let (pool, _dir) = open().await;
    // Fifteen logged days between two weigh-ins: enough to measure from.
    let weighed: Vec<Value> = [1, 15]
        .iter()
        .map(|day| {
            json!({"id": format!("2026-03-{day:02}"), "date": format!("2026-03-{day:02}"),
                "kg": 80.0, "created_at": 1, "updated_at": 1})
        })
        .collect();
    push(&pool, json!({ "weigh_ins": weighed })).await;
    for day in 1..=15 {
        let date = format!("2026-03-{day:02}");
        let body = json!({"request_id": date, "date": date, "name": "Stew", "kcal": 2000});
        assert_eq!(log(&pool, body).await.0, 200);
    }
    let body = json!({"source": "body", "height": 180, "birthYear": 1990, "sex": "male"});
    let typed = json!({"source": "typed", "typed": 2455});
    for (at, burn, expected) in [(1, typed, 2455.0), (2, body, 2450.0)] {
        let settings = json!([{"id": "burn", "updated_at": at, "value": burn}]);
        push(&pool, json!({ "settings": settings })).await;
        let (_, day) = get(&pool, "/api/food/day?date=2026-03-16").await;
        assert_eq!(day["targets"]["kcal"].as_f64(), Some(expected), "{day}");
    }
}
