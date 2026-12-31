//! The jobs that run for one person leave everyone else's rows alone. The second person holds a
//! copy of all of the owner's rows, ids and names included, which is as easy to confuse as two
//! people can get. The synced tables themselves are in tests/people.rs.

mod common;

use std::sync::Mutex;

use block::clickup::import;
use block::library;
use block::people::People;
use block::push::{self, SendError, Sender, Subscription};
use block::sync::{self, TABLES};
use common::*;
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, SqlitePool};

const DAY: i64 = 86_400_000;
const SEED: i64 = NOW_MS - 10 * DAY;
/// A version 5 id: an occurrence Block made of a repeating task.
const OCCURRENCE: &str = "22222222-2222-5222-8222-222222222222";

fn task(id: &str, name: &str, updated: i64) -> Value {
    json!({
        "id": id, "name": name, "date_created": SEED.to_string(),
        "date_updated": updated.to_string(), "archived": false, "orderindex": "1",
        "status": {"status": "to do", "type": "open"}, "parent": null,
        "list": {"id": "l1"}, "tags": [], "custom_fields": [], "checklists": []
    })
}

fn entry(id: &str, start: i64, duration: i64) -> Value {
    json!({"id": id, "task": {"id": "t1"}, "start": start.to_string(), "tags": [],
           "duration": duration.to_string(), "at": start.to_string()})
}

/// A ClickUp with one list, for a full import and for an incremental one.
async fn clickup(tasks: Vec<Value>, entries: Vec<Value>) -> Env {
    let env = env().await;
    let none = |key: &str| json!({key: []});
    let space = json!({"spaces": [{"id": "s1", "name": "Work"}]});
    let url = format!("/v2/team/{TEAM}/space");
    mount_archived_pair(&env, &url, space, none("spaces")).await;
    let list = json!({"lists": [{"id": "l1", "name": "Tasks"}]});
    mount_archived_pair(&env, "/v2/space/s1/list", list, none("lists")).await;
    let tasks = json!({"tasks": tasks, "last_page": true});
    for url in ["/v2/list/l1/task", &format!("/v2/team/{TEAM}/task")] {
        mount(&env, url, &[("archived", "false")], tasks.clone()).await;
    }
    let url = format!("/v2/team/{TEAM}/time_entries");
    mount(&env, &url, &[], json!({ "data": entries })).await;
    env
}

async fn full_import(pool: &SqlitePool, from: &Env, now_ms: i64) {
    let mut options = options();
    options.now_ms = now_ms;
    options.since = Some(SEED - 40 * DAY);
    import::run(&client(from), pool, &options).await.unwrap();
}

async fn exec(pool: &SqlitePool, sql: &str) {
    sqlx::query(AssertSqlSafe(sql.to_string()))
        .execute(pool)
        .await
        .unwrap();
}

async fn number(pool: &SqlitePool, sql: &str) -> i64 {
    sqlx::query_scalar(AssertSqlSafe(sql.to_string()))
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn columns(pool: &SqlitePool, table: &str) -> Vec<String> {
    sqlx::query_scalar("SELECT name FROM pragma_table_info(?)")
        .bind(table)
        .fetch_all(pool)
        .await
        .unwrap()
}

/// Gives sam a copy of every row of the owner. Only the ClickUp ids differ, as they must.
async fn copy_to_sam(pool: &SqlitePool) {
    // Sam was given the shipped catalogue when added: it makes way for the copy.
    for table in TABLES.iter().rev().filter(|table| !table.common) {
        let name = table.name;
        exec(pool, &format!("DELETE FROM {name} WHERE person_id = 'sam'")).await;
    }
    for table in TABLES.iter().filter(|table| !table.common) {
        let columns = columns(pool, table.name).await;
        let values: Vec<String> = columns
            .iter()
            .map(|column| match column.as_str() {
                "person_id" => "'sam'".into(),
                "clickup_id" => "'sam-' || clickup_id".into(),
                other => other.to_string(),
            })
            .collect();
        exec(
            pool,
            &format!(
                "INSERT INTO {0} ({1}) SELECT {2} FROM {0} WHERE person_id != 'sam'",
                table.name,
                columns.join(", "),
                values.join(", ")
            ),
        )
        .await;
    }
}

/// Every row of sam, whole, as (table, row).
async fn of_sam(pool: &SqlitePool) -> Vec<(String, Value)> {
    let mut all = Vec::new();
    for table in TABLES.iter().filter(|table| !table.common) {
        let pairs: Vec<String> = columns(pool, table.name)
            .await
            .iter()
            .map(|column| format!("'{column}', {column}"))
            .collect();
        let rows: Vec<String> = sqlx::query_scalar(AssertSqlSafe(format!(
            "SELECT json_object({}) AS row FROM {} WHERE person_id = 'sam' ORDER BY row",
            pairs.join(", "),
            table.name
        )))
        .fetch_all(pool)
        .await
        .unwrap();
        all.extend(
            rows.iter()
                .map(|row| (table.name.to_string(), serde_json::from_str(row).unwrap())),
        );
    }
    all
}

#[derive(Default)]
struct Phones(Mutex<Vec<(String, String)>>);

impl Sender for Phones {
    async fn send(&self, to: &Subscription, payload: &str) -> Result<(), SendError> {
        let payload: Value = serde_json::from_str(payload).unwrap();
        let title = payload["title"].as_str().unwrap().to_string();
        self.0.lock().unwrap().push((to.endpoint.clone(), title));
        Ok(())
    }
}

#[tokio::test]
async fn import_clean_up_and_reminders_leave_the_other_persons_rows_alone() {
    // The owner's rows, with something of everything the import later takes away.
    let mut full = task("t1", "Task", SEED - DAY);
    full["tags"] = json!([{"name": "deep", "tag_fg": "#ffffff", "tag_bg": "#000000"}]);
    full["checklists"] = json!([{"id": "cl1", "name": "Steps", "orderindex": 0,
        "items": [{"id": "ci1", "name": "One", "resolved": false, "orderindex": 0}]}]);
    full["custom_fields"] = json!([{"id": "f1", "name": "Hours", "type": "number",
        "type_config": {}, "value": "2"}]);
    let mut tagged = entry("e1", SEED - DAY, 60_000);
    tagged["tags"] = json!([{"name": "deep"}]);
    // ClickUp's copy of a task Block repeats, with an entry, and a series with its next task.
    let start = NOW_MS + DAY;
    let mut extra = task("r1", "Run", SEED - DAY);
    extra["start_date"] = json!(start.to_string());
    let mut on_extra = entry("e2", SEED - 2 * DAY, 60_000);
    on_extra["task"] = json!({"id": "r1"});
    let mut walk = task("w2", "Walk", SEED - DAY);
    walk["start_date"] = json!(start.to_string());
    let first = clickup(vec![full, extra, walk], vec![tagged, on_extra.clone()]).await;
    let pool = first.pool.clone();
    full_import(&pool, &first, SEED).await;
    let owner = owner(&pool).await;
    for sql in [
        format!(
            "INSERT INTO items (person_id, id, container_id, name, status, start_at, created_at, \
             updated_at) SELECT person_id, 'w1', id, 'Walk', 'complete', {start} - 1, 1, 1 \
             FROM containers WHERE clickup_id = 'l1'"
        ),
        format!(
            "INSERT INTO items (person_id, id, container_id, name, start_at, created_at, \
             updated_at) SELECT person_id, '{OCCURRENCE}', id, 'Run', {start}, 1, 1 \
             FROM containers WHERE clickup_id = 'l1'"
        ),
        format!(
            "INSERT INTO recurrences (person_id, id, item_id, rule, anchor_at, created_at, \
             updated_at) VALUES ('{owner}', 'r', '{OCCURRENCE}', '{{}}', 1, 1, 1), \
             ('{owner}', 'w', 'w1', '{{}}', 1, 1, 1)"
        ),
        format!(
            "INSERT INTO reminders (person_id, id, title, kind, at_ms, offset_ms, created_at, \
             updated_at) VALUES ('{owner}', 'due', 'of the owner', 'at', {NOW_MS} - 1, 0, 1, 1)"
        ),
        format!(
            "INSERT INTO builds (person_id, id, clickup_id, name, date, created_at, updated_at) \
             VALUES ('{owner}', 'b', 'gone', 'PC', '2026-12-01', 1, 1)"
        ),
        format!(
            "INSERT INTO expenses (person_id, id, clickup_id, date, amount, category, name, \
             build_id, created_at, updated_at) \
             VALUES ('{owner}', 'x', 'gone', '2026-12-01', 5, 'Hardware', 'Case', 'b', 1, 1)"
        ),
    ] {
        exec(&pool, &sql).await;
    }
    let people = People::new(pool.clone(), None);
    people.change(&owner, Some("alex"), None).await.unwrap();
    people.add("sam", None, Some("sam")).await.unwrap();
    copy_to_sam(&pool).await;
    for sql in [
        "UPDATE reminders SET title = 'of sam' WHERE person_id = 'sam'",
        "INSERT INTO time_entries (person_id, id, start_at, created_at, updated_at) \
         VALUES ('sam', 'running', 5, 1, 1)",
    ] {
        exec(&pool, sql).await;
    }
    let before = of_sam(&pool).await;
    for (table, rows) in [
        ("items", 5),
        ("item_tags", 1),
        ("time_entry_tags", 1),
        ("field_values", 1),
    ] {
        let found = before.iter().filter(|(name, _)| name == table).count();
        assert_eq!(found, rows, "{table}");
    }

    // A full import of a ClickUp that lost everything the task had.
    let bare = task("t1", "Renamed", SEED);
    let entries = vec![entry("e1", SEED - DAY, 70_000), on_extra];
    let second = clickup(vec![bare], entries).await;
    full_import(&pool, &second, SEED + DAY).await;
    // Then a sync that brings the repeating task from the other side, and a running timer.
    let mut done = task("r1", "Run", NOW_MS - 5000);
    done["start_date"] = json!(start.to_string());
    done["status"] = json!({"status": "complete", "type": "closed"});
    let mut next = task("r2", "Run", NOW_MS - 5000);
    next["start_date"] = json!((start + DAY).to_string());
    let third = clickup(vec![done, next], vec![entry("e9", NOW_MS - 5000, -1)]).await;
    import::sync_latest(&client(&third), &pool, None, NOW_MS)
        .await
        .unwrap();

    // It did all of its work on the owner's rows.
    for table in [
        "item_tags",
        "time_entry_tags",
        "field_values",
        "checklists",
        "checklist_items",
        "builds",
        "expenses",
    ] {
        let sql = format!(
            "SELECT COUNT(*) FROM {table} WHERE person_id = '{owner}' AND deleted_at IS NULL"
        );
        assert_eq!(number(&pool, &sql).await, 0, "{table}");
    }
    let moved = format!(
        "SELECT COUNT(*) FROM recurrences r JOIN items i \
         ON i.person_id = r.person_id AND i.id = r.item_id \
         WHERE r.person_id = '{owner}' AND i.clickup_id IN ('r2', 'w2')"
    );
    assert_eq!(number(&pool, &moved).await, 2);
    let entry = format!(
        "SELECT COUNT(*) FROM time_entries \
         WHERE clickup_id = 'e2' AND item_id = '{OCCURRENCE}'"
    );
    assert_eq!(number(&pool, &entry).await, 1);
    // Sam's running timer does not count as the owner's.
    let running = "SELECT COUNT(*) FROM time_entries WHERE clickup_id = 'e9' AND end_at IS NULL";
    assert_eq!(number(&pool, running).await, 1);
    assert_eq!(of_sam(&pool).await, before);

    // One reminder with the same id is due for both. Each goes to its own person's browser.
    let phones = Phones::default();
    for person in [owner.as_str(), "sam"] {
        let browser = Subscription {
            endpoint: format!("https://push/{person}"),
            p256dh: "key".into(),
            auth: "auth".into(),
        };
        push::save_subscription(&pool, person, &browser, NOW_MS)
            .await
            .unwrap();
    }
    push::tick(&pool, &phones, &owner, NOW_MS).await.unwrap();
    assert_eq!(
        *phones.0.lock().unwrap(),
        [(format!("https://push/{owner}"), "of the owner".to_string())]
    );
    assert_eq!(of_sam(&pool).await, before);

    phones.0.lock().unwrap().clear();
    push::tick(&pool, &phones, "sam", NOW_MS).await.unwrap();
    assert_eq!(
        *phones.0.lock().unwrap(),
        [("https://push/sam".to_string(), "of sam".to_string())]
    );
    let after = of_sam(&pool).await;
    let changed: Vec<&(String, Value)> = after.iter().filter(|r| !before.contains(r)).collect();
    assert_eq!(after.len(), before.len());
    assert_eq!(changed.len(), 1);
    assert_eq!(changed[0].0, "reminders");
    assert_eq!(changed[0].1["fired_at"], NOW_MS);
}

/// The id of the second person, added beside the owner.
async fn owner_and_sam(pool: &SqlitePool) -> (String, String) {
    let people = People::new(pool.clone(), None);
    let owner = owner(pool).await;
    people.change(&owner, Some("alex"), None).await.unwrap();
    let sam = people.add("sam", None, Some("sam")).await.unwrap();
    (owner, sam)
}

/// Takes in a books file with these ids for one person.
async fn put_books(pool: &SqlitePool, person: &str, ids: std::ops::Range<usize>, shrink: bool) {
    let book = |n: usize| json!({"id": n.to_string(), "t": format!("Book {n}"), "st": "owned"});
    let books: Vec<Value> = ids.map(book).collect();
    let file = json!({"catalogue": {"a": {"books": books}}});
    let options = library::Options {
        allow_shrink: shrink,
        ..Default::default()
    };
    let file = serde_json::from_value(file).unwrap();
    library::put_books(pool, person, file, options, NOW_MS)
        .await
        .unwrap();
}

/// Everything one person's library holds.
async fn library_of(pool: &SqlitePool, person: &str) -> Vec<Vec<Value>> {
    let mut all = Vec::new();
    for table in ["titles", "title_marks", "library_state"] {
        all.push(sync::table_rows(pool, person, table).await.unwrap());
    }
    all
}

#[tokio::test]
async fn a_library_run_of_one_person_sees_and_changes_only_their_rows() {
    let env = env().await;
    let pool = &env.pool;
    let (owner, sam) = owner_and_sam(pool).await;
    // The same ids for both, and many more for Sam than the shrink check would forgive.
    put_books(pool, &owner, 0..3, false).await;
    put_books(pool, &sam, 0..30, false).await;
    for (person, rating) in [(&owner, 4.5), (&sam, 1.0)] {
        let mark = json!([{"title_id": "1", "my_rating": rating, "queue_pos": rating,
                           "updated_at": NOW_MS}]);
        let changes = [("title_marks".to_string(), mark)].into();
        sync::push(pool, person, None, changes).await.unwrap();
    }
    let theirs = library_of(pool, &sam).await;
    assert_eq!(theirs[1][0]["my_rating"], 1.0);

    put_books(pool, &owner, 0..3, false).await;
    put_books(pool, &owner, 0..1, true).await;
    let facts = serde_json::from_value(json!({"id": "0", "about": "Ours."})).unwrap();
    library::put_facts(pool, &owner, vec![facts], NOW_MS)
        .await
        .unwrap();
    library::put_alert(pool, &owner, "broke".into(), NOW_MS)
        .await
        .unwrap();
    assert_eq!(library_of(pool, &sam).await, theirs);

    let overview = library::overview(pool, &owner).await.unwrap();
    assert_eq!(overview["titles"]["book"]["owned"], 1);
    assert_eq!(overview["run"]["alert"], "broke");
    let their_run = library::run(pool, &sam).await.unwrap();
    assert_eq!(their_run.alert, None);
    let found = library::search(pool, &sam, Default::default());
    assert_eq!(found.await.unwrap()["total"], 30);
    let mine = library_of(pool, &owner).await;
    assert_eq!(mine[1][0]["my_rating"], 4.5);
}
