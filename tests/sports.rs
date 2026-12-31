//! Sports: the seeded exercises and workouts match the shipped catalogue, and the six
//! tables sync.

use std::collections::BTreeSet;

use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::{Row, SqlitePool};
use tower::ServiceExt;

/// The first seeds; the library has ids from 101 on.
const FIRST: &str = "5b0e0001-0000-7000-8000-000000000101";

/// The drawing's host and folder; every address starts with it.
const DRAWINGS: &str = "https://cdn.shopify.com/s/files/1/0269/5551/3900/files/";

/// Ids of the retired ones: four without a drawing in the one style, seven duplicates.
const RETIRED: usize = 11;

type Workout = (&'static str, &'static [(&'static str, i64, i64, i64)]);

/// Workout name and its exercises in order, with sets and the rep range.
#[rustfmt::skip]
const WORKOUTS: [Workout; 12] = [
    ("Push 1", &[
        ("Machine chest press", 4, 6, 10),
        ("Smith machine shoulder press", 3, 8, 12),
        ("Incline dumbbell press", 3, 8, 12),
        ("Cable lateral raise", 3, 12, 20),
        ("Cable pushdown", 3, 10, 15),
        ("Overhead dumbbell extension", 3, 10, 15),
    ]),
    ("Push 2", &[
        ("Machine chest press", 4, 6, 10),
        ("Smith machine shoulder press", 3, 8, 12),
        ("Pec deck", 3, 10, 15),
        ("Dumbbell lateral raise", 3, 12, 20),
        ("Lying dumbbell triceps extension", 3, 10, 15),
        ("One-arm cable pushdown", 3, 12, 15),
    ]),
    ("Push 3", &[
        ("Machine chest press", 4, 6, 10),
        ("Smith machine shoulder press", 3, 8, 12),
        ("Incline barbell bench press", 3, 8, 12),
        ("Cable lateral raise", 3, 12, 20),
        ("Seated barbell french press", 3, 10, 15),
        ("Reverse-grip cable pushdown", 3, 10, 15),
    ]),
    ("Pull 1", &[
        ("Lat pulldown", 4, 6, 10),
        ("Seated cable row", 3, 8, 12),
        ("Straight arm lat pulldown", 2, 10, 15),
        ("High cable rear delt fly", 3, 12, 20),
        ("Cable bar curl", 4, 10, 15),
        ("Cable crunch", 3, 10, 15),
    ]),
    ("Pull 2", &[
        ("Lat pulldown", 4, 6, 10),
        ("Seated cable row", 3, 8, 12),
        ("Dumbbell shrugs", 2, 10, 15),
        ("Bent-over dumbbell rear delt fly", 3, 12, 20),
        ("Dumbbell hammer curl", 4, 10, 15),
        ("Bent knee reverse crunch", 3, 12, 20),
    ]),
    ("Pull 3", &[
        ("Lat pulldown", 4, 6, 10),
        ("Seated cable row", 3, 8, 12),
        ("Dumbbell pullover", 2, 10, 15),
        ("High cable rear delt fly", 3, 12, 20),
        ("Incline dumbbell curl", 4, 10, 15),
        ("Crunch machine", 3, 10, 15),
    ]),
    ("Legs 1", &[
        ("Leg press", 4, 8, 12),
        ("Romanian deadlift", 3, 8, 10),
        ("Seated leg curl", 3, 10, 15),
        ("Leg extension", 3, 10, 15),
        ("Standing calf raise machine", 4, 10, 15),
        ("Plank", 3, 30, 60),
    ]),
    ("Legs 2", &[
        ("Leg press", 4, 8, 12),
        ("Romanian deadlift", 3, 8, 10),
        ("Dumbbell lunge", 3, 8, 12),
        ("Lying leg curl", 3, 10, 15),
        ("Seated calf raise", 4, 12, 20),
        ("Cable crunch", 3, 10, 15),
    ]),
    ("Legs 3", &[
        ("Leg press", 4, 8, 12),
        ("Romanian deadlift", 3, 8, 10),
        ("Dumbbell step up", 3, 8, 12),
        ("Seated leg curl", 3, 10, 15),
        ("Standing calf raise machine", 4, 10, 15),
        ("Bent knee reverse crunch", 3, 12, 20),
    ]),
    ("Full body 1", &[
        ("Leg press", 3, 8, 12),
        ("Machine chest press", 3, 8, 12),
        ("Lat pulldown", 3, 8, 12),
        ("Seated leg curl", 3, 10, 15),
        ("Cable lateral raise", 3, 12, 20),
        ("Cable crunch", 3, 10, 15),
    ]),
    ("Full body 2", &[
        ("Leg press", 3, 8, 12),
        ("Machine chest press", 3, 8, 12),
        ("Seated cable row", 3, 8, 12),
        ("Smith machine hip thrust", 3, 8, 12),
        ("Cable bar curl", 3, 10, 15),
        ("Cable pushdown", 3, 10, 15),
    ]),
    ("Full body 3", &[
        ("Leg press", 3, 8, 12),
        ("Machine chest press", 3, 8, 12),
        ("One-arm dumbbell row", 3, 8, 12),
        ("Romanian deadlift", 3, 8, 12),
        ("Seated dumbbell press", 3, 8, 12),
        ("Standing calf raise machine", 3, 10, 15),
    ]),
];

/// The lifts shown first, best first.
const TOP: [&str; 10] = [
    "Leg press",
    "Machine chest press",
    "Lat pulldown",
    "Romanian deadlift",
    "Seated cable row",
    "Smith machine shoulder press",
    "Incline dumbbell press",
    "Seated leg curl",
    "Cable bar curl",
    "Cable pushdown",
];

async fn open() -> (SqlitePool, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    (pool, dir)
}

#[tokio::test]
async fn every_exercise_can_be_filtered() {
    let (pool, _dir) = open().await;
    let odd: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM exercises WHERE day NOT IN ('Push', 'Pull', 'Legs', 'Core')
         OR half NOT IN ('Upper', 'Lower', 'Core') OR level NOT IN ('main', 'small')
         OR kit NOT IN ('Machine', 'Smith machine', 'Cable', 'Dumbbell', 'Barbell',
                        'Kettlebell', 'Bodyweight', 'Other')
         OR (half = 'Lower') <> (day = 'Legs')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(odd, 0);
    let top: Vec<String> =
        sqlx::query_scalar("SELECT name FROM exercises WHERE top > 0 ORDER BY top")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(top, TOP);
}

#[tokio::test]
async fn exercises_carry_how_they_are_measured_and_a_guide() {
    let (pool, _dir) = open().await;
    let rows = sqlx::query(
        "SELECT name, measure FROM exercises
         WHERE measure <> 'weight_reps' AND id < ? ORDER BY name",
    )
    .bind(FIRST)
    .fetch_all(&pool)
    .await
    .unwrap();
    let odd: Vec<(String, String)> = rows.iter().map(|r| (r.get(0), r.get(1))).collect();
    let want = [
        ("Plank", "seconds"),
        ("Pull-up", "reps"),
        ("Single-leg calf raise", "reps"),
    ];
    assert_eq!(
        odd,
        want.map(|(n, m)| (n.to_string(), m.to_string())).to_vec()
    );
    let bad: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM exercises WHERE guide_url IS NULL
         OR guide_url NOT LIKE 'https://%' OR rest_seconds <= 0 OR weight_step <= 0
         OR (measure = 'weight_reps' AND start_weight IS NULL AND id < ?)",
    )
    .bind(FIRST)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(bad, 0);
}

#[tokio::test]
async fn the_twelve_workouts_are_seeded_in_order_with_their_rep_ranges() {
    let (pool, _dir) = open().await;
    for (name, want) in WORKOUTS {
        let rows = sqlx::query(
            "SELECT e.name, x.sets, x.reps_min, x.reps_max, e.movement,
                    e.deleted_at IS NULL, e.measure = 'weight_reps' AND e.start_weight IS NULL
             FROM template_exercises x
             JOIN workout_templates t ON t.id = x.template_id
             JOIN exercises e ON e.id = x.exercise_id
             WHERE t.name = ? AND x.deleted_at IS NULL ORDER BY x.position",
        )
        .bind(name)
        .fetch_all(&pool)
        .await
        .unwrap();
        let got: Vec<(String, i64, i64, i64)> = rows
            .iter()
            .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3)))
            .collect();
        let want: Vec<(String, i64, i64, i64)> = want
            .iter()
            .map(|&(e, sets, lo, hi)| (e.to_string(), sets, lo, hi))
            .collect();
        assert_eq!(got, want, "{name}");
        let moves: BTreeSet<String> = rows.iter().map(|r| r.get(4)).collect();
        assert_eq!(moves.len(), rows.len(), "{name} repeats a movement");
        let ready = rows
            .iter()
            .all(|r| r.get::<bool, _>(5) && !r.get::<bool, _>(6));
        assert!(ready, "{name}");
    }
}

#[tokio::test]
async fn push_pull_legs_rotates_one_of_each() {
    let (pool, _dir) = open().await;
    let names: Vec<String> = sqlx::query_scalar(
        "SELECT t.name FROM workout_templates t JOIN workout_plans p ON p.id = t.plan_id
         WHERE p.name = 'Push/pull/legs' ORDER BY t.position",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        names.join(", "),
        "Push 1, Pull 1, Legs 1, Push 2, Pull 2, Legs 2, Push 3, Pull 3, Legs 3"
    );
}

async fn call(pool: &SqlitePool, request: Request<Body>) -> Value {
    let response = block::server::router(pool.clone(), None)
        .oneshot(request)
        .await
        .unwrap();
    assert!(response.status().is_success(), "{}", response.status());
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

async fn pull(pool: &SqlitePool, since: i64) -> Value {
    let uri = format!("/api/sync?since={since}");
    call(pool, Request::get(uri).body(Body::empty()).unwrap()).await
}

#[tokio::test]
async fn a_fresh_client_pulls_the_seeds_and_a_logged_workout_round_trips() {
    let (pool, _dir) = open().await;
    let first = pull(&pool, 0).await;
    let count = |body: &Value, table: &str| body["changes"][table].as_array().map(Vec::len);
    assert_eq!(count(&first, "exercises"), Some(132));
    assert_eq!(count(&first, "workout_plans"), Some(2));
    assert_eq!(count(&first, "workout_templates"), Some(12));
    let slots: usize = WORKOUTS.iter().map(|(_, e)| e.len()).sum();
    let live = first["changes"]["template_exercises"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|x| x["deleted_at"].is_null())
        .count();
    assert_eq!(live, slots);

    let exercises = first["changes"]["exercises"].as_array().unwrap();
    let muscles = |e: &Value| e["muscles"].as_array().is_some_and(|m| !m.is_empty());
    assert!(exercises.iter().all(muscles));
    assert_eq!(first["changes"]["workout_templates"][0]["in_rotation"], 1);

    let template = first["changes"]["workout_templates"][0]["id"].clone();
    let exercise = first["changes"]["exercises"][0]["id"].clone();
    let stamps = json!({"created_at": 5, "updated_at": 5, "deleted_at": null});
    let with = |mut row: Value| {
        let extra = stamps.as_object().unwrap().clone();
        row.as_object_mut().unwrap().extend(extra);
        row
    };
    let workout = with(json!({
        "id": "w1", "task_id": "t1", "time_entry_id": "e1", "template_id": template,
        "type": "weights", "note": null, "created_task": 1,
        "variants": {"row": "x"}, "settings": {"speed": 8.5},
        "energy": 4, "tired": 2, "finished_at": 9,
        "snapshot": {"name": "Push 1", "next": 2}, "day": "2026-01-02", "minutes": 31.5,
        "distance_m": 5000.0, "kcal": 300.0, "garmin_activity_id": "g1", "source": "garmin",
    }));
    let set = with(json!({
        "id": "s1", "workout_id": "w1", "exercise_id": exercise, "position": 1, "set_no": 1,
        "weight": 42.5, "reps": 10, "seconds": null, "target": 8, "done_at": 7,
    }));
    let body = json!({"changes": {"workouts": [workout], "workout_sets": [set]}}).to_string();
    let request = Request::post("/api/sync")
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    call(&pool, request).await;

    let next = pull(&pool, first["rev"].as_i64().unwrap()).await;
    assert_eq!(
        next["changes"]["workouts"][0]["variants"],
        json!({"row": "x"})
    );
    assert_eq!(
        next["changes"]["workouts"][0]["settings"],
        json!({"speed": 8.5})
    );
    assert_eq!(next["changes"]["workout_sets"][0]["weight"], json!(42.5));
    let w = &next["changes"]["workouts"][0];
    assert_eq!(w["snapshot"], json!({"name": "Push 1", "next": 2}));
    assert_eq!(
        [&w["day"], &w["minutes"], &w["source"]],
        [&json!("2026-01-02"), &json!(31.5), &json!("garmin")]
    );
}

#[tokio::test]
async fn every_exercise_in_use_has_a_listed_drawing() {
    const LISTED: &str = include_str!("../web/src/lib/drawingFiles.json");
    let (pool, _dir) = open().await;
    let rows = sqlx::query(
        "SELECT substr(id, -2), name, image, guide_url, muscles FROM exercises
         WHERE deleted_at IS NULL",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(rows.len(), 132 - RETIRED);
    let known = [
        "abs",
        "back",
        "biceps",
        "calves",
        "chest",
        "forearms",
        "glutes",
        "hamstrings",
        "inner thigh",
        "lower back",
        "quads",
        "shoulders",
        "triceps",
    ];
    for row in rows {
        let name: String = row.get(1);
        let image: Option<String> = row.get(2);
        let file = image.as_deref().and_then(|url| url.strip_prefix(DRAWINGS));
        let file = file.unwrap_or_else(|| panic!("{name} has no drawing"));
        assert!(LISTED.contains(&format!("\"{file}\"")), "{name}");
        let guide: Option<String> = row.get(3);
        assert!(guide.is_some_and(|g| g.starts_with("https://")), "{name}");
        let muscles: Vec<String> = serde_json::from_str(row.get(4)).unwrap();
        assert!(!muscles.is_empty(), "{name}");
        assert!(
            muscles.iter().all(|m| known.contains(&m.as_str())),
            "{name}"
        );
    }
    let retired: i64 =
        sqlx::query_scalar("SELECT count(*) FROM exercises WHERE deleted_at IS NOT NULL")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(usize::try_from(retired).unwrap(), RETIRED);
}

#[tokio::test]
async fn typed_weights_and_the_recipe_extras_round_trip() {
    let (pool, _dir) = open().await;
    let rev = pull(&pool, 0).await["rev"].as_i64().unwrap();
    let body = json!({"changes": {
        "weigh_ins": [{"id": "2026-01-02", "date": "2026-01-02", "kg": 81.4,
            "created_at": 5, "updated_at": 5, "deleted_at": null}],
        "recipes": [{"id": "r1", "title": "Invented stew", "own": 1, "figures_basis": "unknown",
            "favourite": 0, "suggestable": 1, "addon": 0, "tags": ["Main"],
            "created_at": 5, "updated_at": 5, "deleted_at": null}],
    }});
    let request = Request::post("/api/sync")
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    call(&pool, request).await;
    let next = pull(&pool, rev).await;
    for table in ["weigh_ins", "recipes"] {
        let (sent, got) = (&body["changes"][table][0], &next["changes"][table][0]);
        for (key, value) in sent.as_object().unwrap() {
            assert_eq!(&got[key], value, "{table}.{key}");
        }
    }
}
