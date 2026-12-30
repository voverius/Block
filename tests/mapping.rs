mod common;

use common::*;
use serde_json::{Value, json};
use sqlx::SqlitePool;

const TASK_QUERY: [(&str, &str); 3] = [
    ("include_closed", "true"),
    ("subtasks", "true"),
    ("include_markdown_description", "true"),
];

async fn mount_tasks(env: &Env, list: &str, tasks: Value) {
    for archived in ["false", "true"] {
        let mut query = TASK_QUERY.to_vec();
        query.push(("archived", archived));
        query.push(("page", "0"));
        let tasks = if archived == "false" {
            &tasks
        } else {
            &json!([])
        };
        mount(
            env,
            &format!("/v2/list/{list}/task"),
            &query,
            json!({"tasks": tasks, "last_page": true}),
        )
        .await;
    }
}

/// Space `s1` (statuses, no order index) with folder `f1` holding list `l1`.
async fn mount_hierarchy(env: &Env) {
    mount_archived_pair(
        env,
        &format!("/v2/team/{TEAM}/space"),
        json!({"spaces": [{"id": "s0", "name": "First", "archived": false},
            {"id": "s1", "name": "Second", "color": "#123456", "archived": false,
             "statuses": [{"id": "p1", "status": "to do", "type": "open", "orderindex": 0,
                           "color": "#87909e"},
                          {"id": "p2", "status": "complete", "type": "closed", "orderindex": 1,
                           "color": "#6bc950"}]}]}),
        json!({"spaces": []}),
    )
    .await;
    mount_archived_pair(
        env,
        "/v2/space/s1/folder",
        json!({"folders": [{"id": "f1", "name": "Projects", "orderindex": 0, "hidden": false,
                            "archived": false, "parent_folder": null}]}),
        json!({"folders": []}),
    )
    .await;
    mount_archived_pair(
        env,
        "/v2/folder/f1/list",
        json!({"lists": [{"id": "l1", "name": "Gym", "orderindex": 1, "archived": false,
                          "content": "Weekly plan", "override_statuses": true,
                          "status": {"status": "life", "color": "#f9d900"}}]}),
        json!({"lists": []}),
    )
    .await;
    mount(
        env,
        "/v2/list/l1",
        &[],
        json!({"id": "l1", "name": "Gym", "content": "Weekly plan", "override_statuses": true,
               "statuses": [{"id": "sc1", "status": "to do", "orderindex": 0,
                             "color": "#87909e", "type": "open"},
                            {"id": "sc2", "status": "done", "orderindex": 1,
                             "color": "#008844", "type": "closed"}]}),
    )
    .await;
}

fn task(id: &str) -> Value {
    json!({
        "id": id, "name": id, "date_created": "1790812800000", "date_updated": "1790899200000",
        "status": {"status": "to do", "type": "open", "color": "#87909e", "orderindex": 0},
        "archived": false, "parent": null, "orderindex": "1",
        "start_date": "1790816400000", "due_date": "1790820000000", "time_estimate": null,
        "date_closed": null, "date_done": null,
        "priority": {"id": "2", "priority": "high", "color": "#ffcc00", "orderindex": "2"},
        "start_date_time": true, "due_date_time": false, "points": 3.5,
        "url": format!("https://app.clickup.com/t/{id}"),
        "creator": {"id": 1, "username": "nemo"},
        "assignees": [{"id": 1, "username": "nemo"}, {"id": 2, "username": "other"}],
        "custom_item_id": 1, "dependencies": [], "linked_tasks": [],
    })
}

async fn one<T>(pool: &SqlitePool, sql: &str) -> T
where
    T: for<'r> sqlx::FromRow<'r, sqlx::sqlite::SqliteRow> + Send + Unpin,
{
    sqlx::query_as(sqlx::AssertSqlSafe(sql.to_string()))
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn task_scalars_land_in_columns() {
    let env = env().await;
    mount_hierarchy(&env).await;
    mount_tasks(&env, "l1", json!([task("t1")])).await;
    run(&env).await;
    let row: (i64, i64, i64, f64, String, String, String, i64, i64) = one(
        &env.pool,
        "SELECT priority, start_has_time, due_has_time, points, url, creator, assignees, \
         source_updated_at, custom_item_id FROM items WHERE clickup_id = 't1'",
    )
    .await;
    assert_eq!(
        row,
        (
            2,
            1,
            0,
            3.5,
            "https://app.clickup.com/t/t1".into(),
            "nemo".into(),
            r#"["nemo","other"]"#.into(),
            1_790_899_200_000,
            1
        )
    );
}

#[tokio::test]
async fn missing_priority_and_points_stay_null() {
    let env = env().await;
    mount_hierarchy(&env).await;
    let mut bare = task("t1");
    bare["priority"] = Value::Null;
    bare["points"] = Value::Null;
    bare["assignees"] = json!([]);
    mount_tasks(&env, "l1", json!([bare])).await;
    run(&env).await;
    let row: (Option<i64>, Option<f64>, Option<String>) = one(
        &env.pool,
        "SELECT priority, points, assignees FROM items WHERE clickup_id = 't1'",
    )
    .await;
    assert_eq!(row, (None, None, None));
}

#[tokio::test]
async fn dependencies_and_links_become_item_links() {
    let env = env().await;
    mount_hierarchy(&env).await;
    let dependency = json!({"task_id": "t1", "depends_on": "t2", "type": 1});
    let mut first = task("t1");
    first["dependencies"] = json!([dependency.clone()]);
    first["linked_tasks"] = json!([{"task_id": "t1", "link_id": "t2"}]);
    let mut second = task("t2");
    second["dependencies"] = json!([dependency]);
    second["linked_tasks"] = json!([{"task_id": "t2", "link_id": "t1"}]);
    first["dependencies"]
        .as_array_mut()
        .unwrap()
        .push(json!({"task_id": "t1", "depends_on": "t_gone", "type": 1}));
    mount_tasks(&env, "l1", json!([first, second])).await;
    run(&env).await;
    let links: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT a.clickup_id, b.clickup_id, l.kind FROM item_links l \
         JOIN items a ON a.id = l.item_id JOIN items b ON b.id = l.other_item_id ORDER BY 3",
    )
    .fetch_all(&env.pool)
    .await
    .unwrap();
    assert_eq!(
        links,
        vec![
            ("t1".into(), "t2".into(), "depends_on".into()),
            ("t1".into(), "t2".into(), "linked".into()),
        ]
    );
}

#[tokio::test]
async fn statuses_keep_colour_type_and_order_per_container() {
    let env = env().await;
    mount_hierarchy(&env).await;
    let mut odd = task("t1");
    odd["status"] = json!({"status": "retired", "type": "closed", "color": "#000000"});
    mount_tasks(&env, "l1", json!([odd])).await;
    run(&env).await;
    let rows: Vec<(String, String, String, String, f64)> = sqlx::query_as(
        "SELECT c.name, s.name, s.color, s.type, s.position FROM statuses s \
         JOIN containers c ON c.id = s.container_id ORDER BY 1, 5, 2",
    )
    .fetch_all(&env.pool)
    .await
    .unwrap();
    let row = |c: &str, n: &str, col: &str, t: &str, p: f64| {
        (
            c.to_string(),
            n.to_string(),
            col.to_string(),
            t.to_string(),
            p,
        )
    };
    assert_eq!(
        rows,
        vec![
            row("Gym", "retired", "#000000", "closed", 0.0),
            row("Gym", "to do", "#87909e", "open", 0.0),
            row("Gym", "done", "#008844", "closed", 1.0),
            row("Second", "to do", "#87909e", "open", 0.0),
            row("Second", "complete", "#6bc950", "closed", 1.0),
        ]
    );
}

#[tokio::test]
async fn containers_keep_description_list_colour_and_space_order() {
    let env = env().await;
    mount_hierarchy(&env).await;
    run(&env).await;
    let list: (Option<String>, Option<String>, i64) = one(
        &env.pool,
        "SELECT description, color, hidden FROM containers WHERE name = 'Gym'",
    )
    .await;
    assert_eq!(
        list,
        (Some("Weekly plan".into()), Some("#f9d900".into()), 0)
    );
    let spaces: Vec<(String, f64)> = sqlx::query_as(
        "SELECT name, position FROM containers WHERE source_kind = 'space' ORDER BY 2",
    )
    .fetch_all(&env.pool)
    .await
    .unwrap();
    assert_eq!(spaces, vec![("First".into(), 0.0), ("Second".into(), 1.0)]);
}

#[tokio::test]
async fn field_definitions_know_where_they_are_defined() {
    let env = env().await;
    mount_hierarchy(&env).await;
    mount(
        &env,
        "/v2/list/l1/field",
        &[],
        json!({"fields": [{"id": "f_a", "name": "A", "type": "number"},
                          {"id": "f_b", "name": "B", "type": "number"}]}),
    )
    .await;
    mount(
        &env,
        "/v2/space/s1/field",
        &[],
        json!({"fields": [{"id": "f_b", "name": "B", "type": "number"}]}),
    )
    .await;
    run(&env).await;
    let rows: Vec<(String, Option<String>, String)> = sqlx::query_as(
        "SELECT d.name, c.name, l.name FROM field_defs d \
         LEFT JOIN containers c ON c.id = d.container_id \
         JOIN field_locations f ON f.field_def_id = d.id \
         JOIN containers l ON l.id = f.container_id ORDER BY 1, 3",
    )
    .fetch_all(&env.pool)
    .await
    .unwrap();
    assert_eq!(
        rows,
        vec![
            ("A".into(), Some("Gym".into()), "Gym".into()),
            ("B".into(), Some("Second".into()), "Gym".into()),
            ("B".into(), Some("Second".into()), "Second".into()),
        ]
    );
}

async fn mount_hidden_list(env: &Env) {
    let mut hidden = task("t_hidden");
    hidden["list"] = json!({"id": "l9"});
    for archived in ["false", "true"] {
        let tasks = if archived == "false" {
            json!([hidden])
        } else {
            json!([])
        };
        mount(
            env,
            &format!("/v2/team/{TEAM}/task"),
            &[("space_ids[]", "s1"), ("archived", archived), ("page", "0")],
            json!({"tasks": tasks, "last_page": true}),
        )
        .await;
    }
    mount(
        env,
        "/v2/list/l9",
        &[],
        json!({"id": "l9", "name": "Secret", "folder": {"id": "f9", "hidden": true},
               "space": {"id": "s1"}, "override_statuses": false}),
    )
    .await;
    mount(
        env,
        "/v2/folder/f9",
        &[],
        json!({"id": "f9", "name": "Vault", "hidden": true, "archived": false}),
    )
    .await;
    mount_tasks(env, "l9", json!([task("t_hidden")])).await;
}

#[tokio::test]
async fn lists_in_hidden_folders_are_found_through_their_tasks() {
    let env = env().await;
    mount_hierarchy(&env).await;
    mount_hidden_list(&env).await;
    run(&env).await;
    let row: (String, String, i64) = one(
        &env.pool,
        "SELECT p.name, pp.name, p.hidden FROM containers c \
         JOIN containers p ON p.id = c.parent_id JOIN containers pp ON pp.id = p.parent_id \
         WHERE c.name = 'Secret'",
    )
    .await;
    assert_eq!(row, ("Vault".into(), "Second".into(), 1));
    let tasks: i64 = one::<(i64,)>(
        &env.pool,
        "SELECT COUNT(*) FROM items i JOIN containers c ON c.id = i.container_id \
         WHERE c.name = 'Secret'",
    )
    .await
    .0;
    assert_eq!(tasks, 1);
}

fn orphan_entry(id: &str, task: &str, name: &str) -> Value {
    json!({"id": id, "task": {"id": task, "name": name}, "wid": TEAM,
           "user": {"id": USER, "username": "nemo"}, "billable": false,
           "start": "1791158400000", "duration": "3600000", "description": "", "tags": [],
           "source": "clickup", "at": "1791158400000"})
}

#[tokio::test]
async fn entries_of_deleted_tasks_keep_the_task_id_and_name() {
    let env = env().await;
    mount_hierarchy(&env).await;
    let assignee = USER.to_string();
    mount(
        &env,
        &format!("/v2/team/{TEAM}/time_entries"),
        &[("assignee", &assignee)],
        json!({"data": [orphan_entry("e1", "t_gone", "Old chore")]}),
    )
    .await;
    wiremock::Mock::given(wiremock::matchers::path("/v2/task/t_gone"))
        .respond_with(wiremock::ResponseTemplate::new(404))
        .mount(&env.server)
        .await;
    run(&env).await;
    let row: (Option<String>, String, String) = one(
        &env.pool,
        "SELECT item_id, source_task_id, source_task_name FROM time_entries",
    )
    .await;
    assert_eq!(row, (None, "t_gone".into(), "Old chore".into()));
}

#[tokio::test]
async fn entries_of_unlisted_tasks_are_recovered_by_id() {
    let env = env().await;
    mount_hierarchy(&env).await;
    let assignee = USER.to_string();
    mount(
        &env,
        &format!("/v2/team/{TEAM}/time_entries"),
        &[("assignee", &assignee)],
        json!({"data": [orphan_entry("e1", "t_lost", "Lost")]}),
    )
    .await;
    let mut lost = task("t_lost");
    lost["list"] = json!({"id": "l1"});
    mount(&env, "/v2/task/t_lost", &[], lost).await;
    run(&env).await;
    let row: (String, String) = one(
        &env.pool,
        "SELECT i.clickup_id, c.name FROM time_entries e JOIN items i ON i.id = e.item_id \
         JOIN containers c ON c.id = i.container_id",
    )
    .await;
    assert_eq!(row, ("t_lost".into(), "Gym".into()));
}

#[tokio::test]
async fn new_tables_are_synced() {
    for table in [
        "statuses",
        "item_links",
        "field_locations",
        "views",
        "report_cards",
        "expenses",
        "budget_settings",
        "settings",
        "builds",
        "routines",
        "routine_targets",
        "routine_checkins",
    ] {
        assert!(
            block::sync::TABLES.iter().any(|known| known.name == table),
            "{table}"
        );
    }
}
