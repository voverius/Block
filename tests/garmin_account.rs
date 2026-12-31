//! A person's own Garmin account: the key they enter and what is fetched with it. Garmin is played
//! by wiremock, and every key and figure is invented.

use std::time::Duration;

use axum::Extension;
use axum::body::Body;
use axum::http::{Method, Request};
use base64ct::{Base64UrlUnpadded, Encoding};
use block::garmin::account::Garmin;
use block::people::People;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower::ServiceExt;
use wiremock::matchers::{header, method, path, path_regex, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

const TOKEN: &str = "/personalapitoken-service/personal-api/personal-api-key/token";
const DAYS: &str = "/usersummary-service/v2/dailysummaries";
const WEIGHT: &str = "^/weight-service/weight/all/";
const ACTIVITIES: &str = "/activitylist-service/activities/search/activities";
const KEY: &str = "invented-key-1";

struct Env {
    pool: SqlitePool,
    garmin: Garmin,
    server: MockServer,
    _dir: tempfile::TempDir,
}

/// Two people, alex and sam, and a Garmin that knows nothing yet.
async fn env() -> Env {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    sqlx::query("UPDATE people SET name = 'alex'")
        .execute(&pool)
        .await
        .unwrap();
    let people = People::new(pool.clone(), None);
    people.add("sam", None, Some("sam")).await.unwrap();
    let server = MockServer::start().await;
    let garmin = Garmin::new(&server.uri()).unwrap();
    Env {
        pool,
        garmin,
        server,
        _dir: dir,
    }
}

fn today() -> String {
    let now = std::time::SystemTime::now();
    let since = now.duration_since(std::time::UNIX_EPOCH).unwrap();
    let date = time::Date::from_julian_day(2_440_588 + (since.as_secs() / 86_400) as i32).unwrap();
    let month = u8::from(date.month());
    format!("{}-{month:02}-{:02}", date.year(), date.day())
}

/// A token that names its owner and ends in a day.
fn token(name: &str) -> String {
    let claims = json!({"exp": 4_000_000_000_i64, "sub": name}).to_string();
    format!(
        "e30.{}.x",
        Base64UrlUnpadded::encode_string(claims.as_bytes())
    )
}

impl Env {
    async fn owner(&self) -> String {
        block::people::owner_id(&self.pool).await.unwrap()
    }

    /// Garmin takes this key and answers its token with one day, one weight and one activity.
    async fn account(&self, key: &str, steps: i64) {
        let bearer = format!("Bearer {}", token(key));
        Mock::given(method("POST"))
            .and(path(TOKEN))
            .and(header("authorization", format!("ApiKey {key}")))
            .respond_with(ResponseTemplate::new(200).set_body_string(token(key)))
            .mount(&self.server)
            .await;
        let day = today();
        let answer = |body: Value| ResponseTemplate::new(200).set_body_json(body);
        Mock::given(path(DAYS))
            .and(header("authorization", bearer.as_str()))
            .respond_with(answer(json!({"data": [{"calendarDate": day,
                "movement": {"steps": {"value": steps, "goal": 9000}},
                "calories": {"burnedResting": 1800, "burnedActive": 500, "burnedTotal": 2300}}]})))
            .mount(&self.server)
            .await;
        // The newest one of a day counts, wherever it stands.
        Mock::given(path_regex(WEIGHT))
            .and(header("authorization", bearer.as_str()))
            .respond_with(answer(json!([
                {"calendarDate": day, "weight": 70500.0, "timestampGMT": 20},
                {"calendarDate": day, "weight": 71000.0, "timestampGMT": 10}])))
            .mount(&self.server)
            .await;
        Mock::given(path(ACTIVITIES))
            .and(header("authorization", bearer.as_str()))
            .and(query_param("endDate", day.as_str()))
            .respond_with(answer(json!([{"activityId": 7, "startTimeLocal":
                format!("{day} 18:00:00"), "activityType": {"typeKey": "running"},
                "duration": 1800.0, "calories": 300.0, "bmrCalories": 40.0,
                "startLatitude": 1.5, "ownerFullName": "Nobody"}])))
            .mount(&self.server)
            .await;
        Mock::given(path(ACTIVITIES))
            .and(header("authorization", bearer.as_str()))
            .respond_with(answer(json!([])))
            .mount(&self.server)
            .await;
    }

    async fn send(&self, person: &str, method: Method, uri: &str, body: &str) -> (u16, Value) {
        let app =
            block::server::router(self.pool.clone(), None).layer(Extension(self.garmin.clone()));
        let request = Request::builder()
            .method(method)
            .uri(uri)
            .header("x-block-person", person)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let response = app.oneshot(request).await.unwrap();
        let status = response.status().as_u16();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        assert!(
            !String::from_utf8_lossy(&bytes).contains("invented-key"),
            "an answer holds a key"
        );
        (status, serde_json::from_slice(&bytes).unwrap_or_default())
    }

    async fn connect(&self, person: &str, key: &str) -> (u16, Value) {
        let body = json!({ "key": key }).to_string();
        self.send(person, Method::PUT, "/api/me/garmin", &body)
            .await
    }

    /// The state once nothing is being fetched any more.
    async fn settled(&self, person: &str) -> Value {
        for _ in 0..200 {
            let (_, state) = self.send(person, Method::GET, "/api/me/garmin", "").await;
            if state["syncing"] != true {
                return state;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("still fetching");
    }

    async fn changes(&self, person: &str) -> Value {
        let (_, body) = self
            .send(person, Method::GET, "/api/sync?since=0", "")
            .await;
        body["changes"].clone()
    }

    async fn asked(&self, at: &str) -> Vec<String> {
        let requests = self.server.received_requests().await.unwrap();
        requests
            .iter()
            .filter(|request| request.url.path() == at)
            .map(|request| request.url.query().unwrap_or_default().to_string())
            .collect()
    }
}

#[tokio::test]
async fn each_persons_key_brings_their_own_figures() {
    let env = env().await;
    let owner = env.owner().await;
    env.account(KEY, 8000).await;
    env.account("invented-key-2", 5000).await;
    let (_, none) = env.send(&owner, Method::GET, "/api/me/garmin", "").await;
    assert_eq!(none, json!({"connected": false}));

    let (status, state) = env.connect(&owner, &format!("  {KEY}\n")).await;
    assert_eq!(
        (status, &state["connected"]),
        (200, &json!(true)),
        "{state}"
    );
    assert_eq!(env.settled(&owner).await["error"], json!(null));
    assert_eq!(env.changes("sam").await["garmin_days"], json!(null));
    assert_eq!(env.connect("sam", "invented-key-2").await.0, 200);
    let state = env.settled("sam").await;
    assert!(state["synced_at"].is_i64(), "{state}");

    for (person, steps) in [(owner.as_str(), 8000), ("sam", 5000)] {
        let changes = env.changes(person).await;
        let days = changes["garmin_days"].as_array().unwrap();
        assert_eq!(days.len(), 1);
        assert_eq!(days[0]["id"], json!(today()));
        assert_eq!(days[0]["steps"], json!(steps));
        assert_eq!(days[0]["resting_kcal"], json!(1800.0));
        assert_eq!(days[0]["active_kcal"], json!(500.0));
        assert_eq!(days[0]["total_kcal"], json!(2300.0));
        assert_eq!(days[0]["weight_kg"], json!(70.5));
        let activity = &changes["garmin_activities"][0];
        assert_eq!(activity["id"], "7");
        assert_eq!(activity["type"], "running");
        assert_eq!(activity["bmr_kcal"], json!(40.0));
        // Neither the place nor the key goes anywhere.
        let all = changes.to_string();
        assert!(!all.contains("startLatitude") && !all.contains("Nobody"));
    }
}

#[tokio::test]
async fn a_new_key_brings_a_year_and_later_runs_only_the_last_week() {
    let env = env().await;
    env.account(KEY, 8000).await;
    env.connect("sam", KEY).await;
    env.settled("sam").await;
    let first = env.asked(DAYS).await;
    assert_eq!(first.len(), 3, "a year in windows of 180 days: {first:?}");
    let (_, state) = env
        .send("sam", Method::POST, "/api/me/garmin/sync", "")
        .await;
    assert_eq!(state["connected"], true);
    env.settled("sam").await;
    let days = env.asked(DAYS).await;
    assert_eq!(days.len(), 4, "{days:?}");
    assert!(
        days[3].ends_with(&format!("endDate={}", today())),
        "{days:?}"
    );
    assert_ne!(days[3], first[2]);
    assert_eq!(env.asked(TOKEN).await.len(), 1, "one token serves the day");
}

#[tokio::test]
async fn a_key_garmin_refuses_is_not_kept_and_a_working_one_stays() {
    let env = env().await;
    env.account(KEY, 8000).await;
    Mock::given(path(TOKEN))
        .respond_with(ResponseTemplate::new(401).set_body_string("no"))
        .with_priority(9)
        .mount(&env.server)
        .await;
    for key in ["invented-key-bad", "", "two words"] {
        let (status, body) = env.connect("sam", key).await;
        assert_eq!((status, body), (400, json!({"error": "refused"})), "{key}");
    }
    let (_, state) = env.send("sam", Method::GET, "/api/me/garmin", "").await;
    assert_eq!(state, json!({"connected": false}));

    env.connect("sam", KEY).await;
    env.settled("sam").await;
    assert_eq!(env.connect("sam", "invented-key-bad").await.0, 400);
    let state = env.settled("sam").await;
    assert_eq!(
        (&state["connected"], &state["error"]),
        (&json!(true), &json!(null))
    );
}

#[tokio::test]
async fn an_expired_key_says_so_and_keeps_the_figures() {
    let env = env().await;
    let once = Mock::given(path(TOKEN))
        .respond_with(ResponseTemplate::new(200).set_body_string(token(KEY)))
        .up_to_n_times(1);
    once.mount(&env.server).await;
    Mock::given(path(TOKEN))
        .respond_with(ResponseTemplate::new(403))
        .with_priority(9)
        .mount(&env.server)
        .await;
    Mock::given(path(DAYS))
        .respond_with(ResponseTemplate::new(401))
        .mount(&env.server)
        .await;
    assert_eq!(env.connect("sam", KEY).await.0, 200);
    let state = env.settled("sam").await;
    assert_eq!(state["error"], "refused");
    assert_eq!(state["synced_at"], json!(null));
}

#[tokio::test]
async fn trouble_at_garmin_is_told_apart_from_a_wrong_key() {
    let env = env().await;
    Mock::given(path(TOKEN))
        .respond_with(ResponseTemplate::new(503))
        .up_to_n_times(1)
        .mount(&env.server)
        .await;
    let (status, body) = env.connect("sam", KEY).await;
    assert_eq!((status, body), (502, json!({"error": "unreachable"})));

    Mock::given(path(DAYS))
        .respond_with(ResponseTemplate::new(429))
        .mount(&env.server)
        .await;
    env.account(KEY, 8000).await;
    env.connect("sam", KEY).await;
    assert_eq!(env.settled("sam").await["error"], "busy");
}

#[tokio::test]
async fn removing_the_key_stops_the_fetching_and_leaves_the_other_person_connected() {
    let env = env().await;
    let owner = env.owner().await;
    env.account(KEY, 8000).await;
    env.account("invented-key-2", 5000).await;
    env.connect(&owner, KEY).await;
    env.connect("sam", "invented-key-2").await;
    env.settled(&owner).await;
    env.settled("sam").await;
    let (_, state) = env.send("sam", Method::DELETE, "/api/me/garmin", "").await;
    assert_eq!(state, json!({"connected": false}));
    let before = env.asked(DAYS).await.len();
    env.send("sam", Method::POST, "/api/me/garmin/sync", "")
        .await;
    env.settled("sam").await;
    assert_eq!(env.asked(DAYS).await.len(), before);
    assert!(env.changes("sam").await["garmin_days"].is_array());
    assert_eq!(env.settled(&owner).await["connected"], true);
}

#[tokio::test]
async fn one_refused_question_does_not_make_a_working_key_an_expired_one() {
    let env = env().await;
    Mock::given(path_regex(WEIGHT))
        .respond_with(ResponseTemplate::new(403))
        .with_priority(1)
        .mount(&env.server)
        .await;
    env.account(KEY, 8000).await;
    env.connect("sam", KEY).await;
    assert_eq!(env.settled("sam").await["error"], json!(null));
    let day = &env.changes("sam").await["garmin_days"][0];
    assert_eq!(
        (&day["steps"], &day["weight_kg"]),
        (&json!(8000), &json!(null))
    );
}
