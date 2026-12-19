mod common;

use common::*;
use serde_json::json;

fn space(id: &str, name: &str, color: &str, archived: bool) -> serde_json::Value {
    json!({"id": id, "name": name, "color": color, "private": false, "archived": archived})
}

fn folder(id: &str, name: &str, parent: Option<&str>, archived: bool) -> serde_json::Value {
    json!({"id": id, "name": name, "orderindex": 0, "hidden": false, "archived": archived,
           "parent_folder": parent, "lists": []})
}

fn list(id: &str, name: &str, archived: bool) -> serde_json::Value {
    json!({"id": id, "name": name, "orderindex": 1, "archived": archived})
}

async fn container(pool: &sqlx::SqlitePool, name: &str) -> (Option<String>, String, bool, String) {
    sqlx::query_as(
        "SELECT p.name, c.source_kind, c.archived, COALESCE(c.color, '') FROM containers c \
         LEFT JOIN containers p ON p.id = c.parent_id WHERE c.name = ?",
    )
    .bind(name)
    .fetch_one(pool)
    .await
    .map(
        |(parent, kind, archived, color): (Option<String>, String, i64, String)| {
            (parent, kind, archived == 1, color)
        },
    )
    .unwrap()
}

async fn mount_hierarchy(env: &Env) {
    let team = format!("/v2/team/{TEAM}/space");
    mount_archived_pair(
        env,
        &team,
        json!({"spaces": [space("s1", "Work", "#ff0000", false),
                          space("s2", "Personal", "#00ff00", false)]}),
        json!({"spaces": [space("s3", "Work - CyCy", "#0000ff", true)]}),
    )
    .await;
    mount_archived_pair(
        env,
        "/v2/space/s1/folder",
        json!({"folders": [folder("f1", "Projects", None, false),
                           folder("f2", "Sub", Some("f1"), false)]}),
        json!({"folders": [folder("f1", "Projects", None, false)]}),
    )
    .await;
    mount_archived_pair(
        env,
        "/v2/space/s3/folder",
        json!({"folders": []}),
        json!({"folders": [folder("f3", "Old", None, true)]}),
    )
    .await;
    mount_archived_pair(
        env,
        "/v2/folder/f1/list",
        json!({"lists": [list("l1", "Alpha", false)]}),
        json!({"lists": []}),
    )
    .await;
    mount_archived_pair(
        env,
        "/v2/folder/f2/list",
        json!({"lists": [list("l2", "Beta", false)]}),
        json!({"lists": []}),
    )
    .await;
    mount_archived_pair(
        env,
        "/v2/folder/f3/list",
        json!({"lists": [list("l6", "Legacy", false)]}),
        json!({"lists": []}),
    )
    .await;
    mount_archived_pair(
        env,
        "/v2/space/s1/list",
        json!({"lists": [list("l3", "Recurring", false)]}),
        json!({"lists": []}),
    )
    .await;
    mount_archived_pair(
        env,
        "/v2/space/s2/list",
        json!({"lists": [list("l4", "Gym", false)]}),
        json!({"lists": [list("l5", "Holidays & Trips", true)]}),
    )
    .await;
}

#[tokio::test]
async fn imports_the_hierarchy_including_archived_and_subfolders() {
    let env = env().await;
    mount_hierarchy(&env).await;
    run(&env).await;

    assert_eq!(count(&env.pool, "containers").await, 12);
    assert_eq!(
        container(&env.pool, "Work").await,
        (None, "space".into(), false, "#ff0000".into())
    );
    assert!(container(&env.pool, "Work - CyCy").await.2);
    assert_eq!(
        container(&env.pool, "Projects").await.0.as_deref(),
        Some("Work")
    );
    assert_eq!(
        container(&env.pool, "Sub").await.0.as_deref(),
        Some("Projects")
    );
    assert_eq!(container(&env.pool, "Beta").await.0.as_deref(), Some("Sub"));
    assert_eq!(container(&env.pool, "Alpha").await.1, "list");
    assert_eq!(
        container(&env.pool, "Recurring").await.0.as_deref(),
        Some("Work")
    );
    let old = container(&env.pool, "Old").await;
    assert_eq!(
        (old.0.as_deref(), old.1.as_str(), old.2),
        (Some("Work - CyCy"), "folder", true)
    );
    assert_eq!(
        container(&env.pool, "Legacy").await.0.as_deref(),
        Some("Old")
    );
    let holidays = container(&env.pool, "Holidays & Trips").await;
    assert_eq!(
        (holidays.0.as_deref(), holidays.2),
        (Some("Personal"), true)
    );
}

#[tokio::test]
async fn keeps_every_hierarchy_object_verbatim_in_the_raw_layer() {
    let env = env().await;
    mount_hierarchy(&env).await;
    run(&env).await;

    let payload: String = sqlx::query_scalar(
        "SELECT payload FROM clickup_raw WHERE kind = 'space' AND clickup_id = 's1'",
    )
    .fetch_one(&env.pool)
    .await
    .unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&payload).unwrap(),
        space("s1", "Work", "#ff0000", false)
    );
    for (kind, expected) in [("space", 3), ("folder", 3), ("list", 6)] {
        let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM clickup_raw WHERE kind = ?")
            .bind(kind)
            .fetch_one(&env.pool)
            .await
            .unwrap();
        assert_eq!(rows, expected, "raw {kind}");
    }
}

#[tokio::test]
async fn several_teams_need_an_explicit_choice() {
    let env = env().await;
    mount(
        &env,
        "/v2/team",
        &[],
        json!({"teams": [{"id": "1", "name": "a"}, {"id": "2", "name": "b"}]}),
    )
    .await;
    let error = block::clickup::import::run(&client(&env), &env.pool, &options())
        .await
        .unwrap_err();
    assert!(error.to_string().contains("--team"), "{error}");

    let mut chosen = options();
    chosen.team = Some("2".into());
    mount_archived_pair(
        &env,
        "/v2/team/2/space",
        json!({"spaces": [space("s9", "Two", "#fff", false)]}),
        json!({"spaces": []}),
    )
    .await;
    block::clickup::import::run(&client(&env), &env.pool, &chosen)
        .await
        .unwrap();
    assert_eq!(count(&env.pool, "containers").await, 1);
}

const TASK_QUERY: [(&str, &str); 3] = [
    ("include_closed", "true"),
    ("subtasks", "true"),
    ("include_markdown_description", "true"),
];

fn task(id: &str, name: &str, status: &str, kind: &str) -> serde_json::Value {
    json!({
        "id": id, "name": name, "date_created": "1790812800000", "date_updated": "1790812800000",
        "status": {"status": status, "type": kind, "color": "#87909e", "orderindex": 0},
        "archived": false, "parent": null, "orderindex": "3.5",
        "start_date": null, "due_date": null, "time_estimate": null,
        "date_closed": null, "date_done": null,
    })
}

async fn mount_tasks(
    env: &Env,
    list: &str,
    archived: &str,
    page: u32,
    tasks: serde_json::Value,
    last: bool,
) {
    let page = page.to_string();
    let mut query = TASK_QUERY.to_vec();
    query.push(("archived", archived));
    query.push(("page", &page));
    mount(
        env,
        &format!("/v2/list/{list}/task"),
        &query,
        json!({"tasks": tasks, "last_page": last}),
    )
    .await;
}

#[derive(Debug, PartialEq)]
struct ItemRow {
    container: String,
    parent: Option<String>,
    status: String,
    source_status: String,
    archived: bool,
}

async fn item(pool: &sqlx::SqlitePool, name: &str) -> ItemRow {
    let row: (String, Option<String>, String, String, i64) = sqlx::query_as(
        "SELECT c.name, p.name, i.status, i.source_status, i.archived FROM items i \
         JOIN containers c ON c.id = i.container_id \
         LEFT JOIN items p ON p.id = i.parent_item_id WHERE i.name = ?",
    )
    .bind(name)
    .fetch_one(pool)
    .await
    .unwrap();
    ItemRow {
        container: row.0,
        parent: row.1,
        status: row.2,
        source_status: row.3,
        archived: row.4 == 1,
    }
}

async fn mount_task_pages(env: &Env) {
    let mut child = task("t_child", "Child", "in progress", "custom");
    child["parent"] = json!("t_parent");
    let mut grand = task("t_grand", "Grandchild", "TO DO", "open");
    grand["parent"] = json!("t_child");
    mount_tasks(env, "l1", "false", 0, json!([child, grand]), false).await;
    mount_tasks(
        env,
        "l1",
        "false",
        1,
        json!([task("t_parent", "Parent", "TO DO", "open")]),
        true,
    )
    .await;
    let mut old = task("t_old", "Old", "COMPLETE", "closed");
    old["archived"] = json!(true);
    old["date_created"] = json!("1717200000000");
    mount_tasks(
        env,
        "l1",
        "true",
        0,
        json!([old, task("t_parent", "Parent", "TO DO", "open")]),
        true,
    )
    .await;
}

#[tokio::test]
async fn imports_every_task_page_and_resolves_parents_that_arrive_later() {
    let env = env().await;
    mount_hierarchy(&env).await;
    mount_task_pages(&env).await;
    run(&env).await;

    assert_eq!(count(&env.pool, "items").await, 4);
    let parent = item(&env.pool, "Parent").await;
    assert_eq!((parent.container.as_str(), parent.parent), ("Alpha", None));
    assert_eq!(
        item(&env.pool, "Child").await.parent.as_deref(),
        Some("Parent")
    );
    assert_eq!(
        item(&env.pool, "Grandchild").await.parent.as_deref(),
        Some("Child")
    );
    assert!(item(&env.pool, "Old").await.archived);
    assert!(!parent.archived);
}

#[tokio::test]
async fn maps_statuses_and_keeps_the_source_status() {
    let env = env().await;
    mount_hierarchy(&env).await;
    mount_task_pages(&env).await;
    run(&env).await;

    let child = item(&env.pool, "Child").await;
    assert_eq!(
        (child.status.as_str(), child.source_status.as_str()),
        ("in_progress", "in progress")
    );
    let old = item(&env.pool, "Old").await;
    assert_eq!(
        (old.status.as_str(), old.source_status.as_str()),
        ("complete", "COMPLETE")
    );
    assert_eq!(item(&env.pool, "Parent").await.status, "todo");
}

#[tokio::test]
async fn parses_scalar_fields_tolerantly() {
    let env = env().await;
    mount_hierarchy(&env).await;
    let mut gym = task("t_gym", "Gym session", "COMPLETE", "closed");
    gym["start_date"] = json!("1791158400000");
    gym["due_date"] = json!(1791165600000_i64);
    gym["time_estimate"] = json!(7200000);
    gym["date_closed"] = json!("1791165700000");
    gym["date_done"] = json!("1791165800000");
    gym["text_content"] = json!("plain text");
    gym["markdown_description"] = json!("**warm up**");
    let bare = json!({"id": "t_bare", "name": null, "status": null, "due_date": "0",
                      "time_estimate": "", "date_created": null});
    mount_tasks(&env, "l4", "false", 0, json!([gym, bare]), true).await;
    run(&env).await;

    let row: (i64, i64, i64, f64, i64, i64, String, String, i64) = sqlx::query_as(
        "SELECT start_at, due_at, time_estimate_ms, position, closed_at, done_at, description, \
         description_md, created_at FROM items WHERE name = 'Gym session'",
    )
    .fetch_one(&env.pool)
    .await
    .unwrap();
    assert_eq!(
        row,
        (
            1791158400000,
            1791165600000,
            7200000,
            3.5,
            1791165700000,
            1791165800000,
            "plain text".into(),
            "**warm up**".into(),
            1790812800000
        )
    );
    let bare: (
        String,
        String,
        Option<i64>,
        Option<i64>,
        Option<String>,
        i64,
    ) = sqlx::query_as(
        "SELECT name, status, due_at, time_estimate_ms, source_status, created_at \
         FROM items WHERE clickup_id = 't_bare'",
    )
    .fetch_one(&env.pool)
    .await
    .unwrap();
    assert_eq!(
        bare,
        ("(unnamed)".into(), "todo".into(), None, None, None, NOW_MS)
    );
}

fn rich_task() -> serde_json::Value {
    let mut rich = task("t_rich", "Leg day", "TO DO", "open");
    rich["tags"] = json!([
        {"name": "deep", "tag_fg": "#ffffff", "tag_bg": "#000000"},
        {"name": "gym", "tag_fg": "#111111", "tag_bg": "#222222"}
    ]);
    rich["dependencies"] = json!([{"task_id": "t_rich", "depends_on": "t_parent", "type": 1}]);
    rich["linked_tasks"] = json!([{"task_id": "t_rich", "link_id": "t_grand"}]);
    rich["checklists"] = json!([{
        "id": "cl1", "task_id": "t_rich", "name": "Warmup", "orderindex": 0,
        "items": [
            {"id": "ci1", "name": "Stretch", "orderindex": 0, "resolved": true, "parent": null,
             "children": [{"id": "ci2", "name": "Hamstrings", "orderindex": 0,
                           "resolved": false, "parent": "ci1"}]},
            {"id": "ci3", "name": "Jog", "orderindex": 1, "resolved": false, "parent": null},
            {"id": "ci4", "name": "Slow", "orderindex": 0, "resolved": false, "parent": "ci3"}
        ]
    }]);
    rich["custom_fields"] = json!([
        {"id": "f_type", "name": "Workout Type", "type": "drop_down",
         "type_config": {"options": [{"id": "o1", "name": "Cardio", "orderindex": 0},
                                     {"id": "o2", "name": "Weights", "orderindex": 1}]},
         "value": 1},
        {"id": "f_lab", "name": "Muscles", "type": "labels",
         "type_config": {"options": [{"id": "lab1", "label": "Quads"}]}, "value": ["lab1"]},
        {"id": "f_energy", "name": "Energy", "type": "emoji",
         "type_config": {"count": 5, "code_point": "1f525"}, "value": "3"},
        {"id": "f_new", "name": "New Record", "type": "checkbox", "type_config": {},
         "value": "true"},
        {"id": "f_cal", "name": "Calories", "type": "number", "type_config": {}}
    ]);
    rich
}

#[tokio::test]
async fn imports_tags_checklists_and_custom_fields() {
    let env = env().await;
    mount_hierarchy(&env).await;
    let mut other = task("t_other", "Cardio", "TO DO", "open");
    other["tags"] = json!([{"name": "deep", "tag_fg": "#ffffff", "tag_bg": "#000000"}]);
    mount_tasks(&env, "l4", "false", 0, json!([rich_task(), other]), true).await;
    mount(
        &env,
        "/v2/list/l4/field",
        &[],
        json!({"fields": [
            {"id": "f_type", "name": "Workout Type", "type": "drop_down",
             "type_config": {"options": [{"id": "o1", "name": "Cardio", "orderindex": 0},
                                         {"id": "o2", "name": "Weights", "orderindex": 1},
                                         {"id": "o3", "name": "Class", "orderindex": 2}]}},
            {"id": "f_unused", "name": "Average Burn", "type": "formula", "type_config": {}}
        ]}),
    )
    .await;
    run(&env).await;

    assert_eq!(count(&env.pool, "tags").await, 2);
    assert_eq!(count(&env.pool, "item_tags").await, 3);
    let tag: (String, String) =
        sqlx::query_as("SELECT color_fg, color_bg FROM tags WHERE name = 'gym'")
            .fetch_one(&env.pool)
            .await
            .unwrap();
    assert_eq!(tag, ("#111111".into(), "#222222".into()));

    assert_eq!(count(&env.pool, "checklists").await, 1);
    assert_eq!(count(&env.pool, "checklist_items").await, 4);
    let nested: Vec<(String, Option<String>, i64)> = sqlx::query_as(
        "SELECT c.name, p.name, c.resolved FROM checklist_items c \
         LEFT JOIN checklist_items p ON p.id = c.parent_id ORDER BY c.name",
    )
    .fetch_all(&env.pool)
    .await
    .unwrap();
    assert_eq!(
        nested,
        vec![
            ("Hamstrings".into(), Some("Stretch".into()), 0),
            ("Jog".into(), None, 0),
            ("Slow".into(), Some("Jog".into()), 0),
            ("Stretch".into(), None, 1),
        ]
    );

    assert_eq!(count(&env.pool, "field_defs").await, 6);
    let (kind, config, container): (String, String, Option<String>) = sqlx::query_as(
        "SELECT type, config, container_id FROM field_defs WHERE clickup_id = 'f_type'",
    )
    .fetch_one(&env.pool)
    .await
    .unwrap();
    assert_eq!(kind, "drop_down");
    assert!(
        container.is_some(),
        "defined on the one list that returns it"
    );
    let config: serde_json::Value = serde_json::from_str(&config).unwrap();
    assert_eq!(
        config["options"].as_array().unwrap().len(),
        3,
        "list endpoint is the richer source"
    );

    assert_eq!(count(&env.pool, "field_values").await, 4);
    for (field, expected) in [
        ("f_type", json!(1)),
        ("f_lab", json!(["lab1"])),
        ("f_energy", json!("3")),
        ("f_new", json!("true")),
    ] {
        let value: String = sqlx::query_scalar(
            "SELECT v.value FROM field_values v JOIN field_defs d ON d.id = v.field_def_id \
             JOIN items i ON i.id = v.item_id WHERE d.clickup_id = ? AND i.name = 'Leg day'",
        )
        .bind(field)
        .fetch_one(&env.pool)
        .await
        .unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&value).unwrap(),
            expected,
            "{field}"
        );
    }
}

fn comment(id: &str, text: &str, date: &str, replies: u32) -> serde_json::Value {
    json!({"id": id, "comment": [{"text": text}], "comment_text": text,
           "user": {"id": 5, "username": "nemo"}, "resolved": false, "date": date,
           "reply_count": replies.to_string()})
}

#[tokio::test]
async fn imports_attachments_comments_cursor_pages_and_replies() {
    use wiremock::matchers::query_param_is_missing;
    let env = env().await;
    mount_hierarchy(&env).await;
    mount_tasks(
        &env,
        "l4",
        "false",
        0,
        json!([task("t_talk", "Talk", "TO DO", "open")]),
        true,
    )
    .await;
    mount(
        &env,
        "/v2/task/t_talk",
        &[],
        json!({"id": "t_talk", "attachments": [
            {"id": "a1", "title": "photo.png", "extension": "png", "mimetype": "image/png",
             "size": "1234", "url": "https://t1.clickup.test/photo.png", "date": "1790812800001"}
        ]}),
    )
    .await;
    let comments = "/v2/task/t_talk/comment";
    wiremock::Mock::given(wiremock::matchers::method("GET"))
        .and(wiremock::matchers::path(comments))
        .and(query_param_is_missing("start"))
        .respond_with(wiremock::ResponseTemplate::new(200).set_body_json(json!({"comments": [
            comment("c2", "third", "1790900000003", 1), comment("c1", "second", "1790900000002", 0)
        ]})))
        .expect(1)
        .mount(&env.server)
        .await;
    mount(
        &env,
        comments,
        &[("start", "1790900000002"), ("start_id", "c1")],
        json!({"comments": [comment("c0", "first", "1790900000001", 0)]}),
    )
    .await;
    mount(
        &env,
        comments,
        &[("start", "1790900000001"), ("start_id", "c0")],
        json!({"comments": []}),
    )
    .await;
    mount(
        &env,
        "/v2/comment/c2/reply",
        &[],
        json!({"comments": [comment("r1", "a reply", "1790900000009", 0)]}),
    )
    .await;
    run(&env).await;

    assert_eq!(count(&env.pool, "comments").await, 4);
    let reply: (String, String, i64, Option<String>, String) = sqlx::query_as(
        "SELECT r.text, p.text, r.created_at, r.author, r.rich FROM comments r \
         JOIN comments p ON p.id = r.parent_comment_id WHERE r.clickup_id = 'r1'",
    )
    .fetch_one(&env.pool)
    .await
    .unwrap();
    assert_eq!(
        (reply.0, reply.1, reply.2, reply.3),
        (
            "a reply".into(),
            "third".into(),
            1790900000009,
            Some("nemo".into())
        )
    );
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&reply.4).unwrap(),
        json!([{"text": "a reply"}])
    );
    let attachment: (String, String, i64, String, i64) =
        sqlx::query_as("SELECT title, mime, size, url, created_at FROM attachments")
            .fetch_one(&env.pool)
            .await
            .unwrap();
    assert_eq!(
        attachment,
        (
            "photo.png".into(),
            "image/png".into(),
            1234,
            "https://t1.clickup.test/photo.png".into(),
            1790812800001
        )
    );
}

const ENTRY_RANGES: [(&str, &str); 3] = [
    ("1790812800000", "1793404800000"),
    ("1793404800000", "1795996800000"),
    ("1795996800000", "1797552000000"),
];

fn entry(
    id: &str,
    task: serde_json::Value,
    start: &str,
    duration: serde_json::Value,
) -> serde_json::Value {
    json!({"id": id, "task": task, "wid": TEAM, "user": {"id": USER, "username": "nemo"},
           "billable": false, "start": start, "duration": duration, "description": "",
           "tags": [], "source": "clickup", "at": start})
}

async fn mount_entries(env: &Env, range: (&str, &str), entries: serde_json::Value) {
    let assignee = USER.to_string();
    mount(
        env,
        &format!("/v2/team/{TEAM}/time_entries"),
        &[
            ("start_date", range.0),
            ("end_date", range.1),
            ("assignee", &assignee),
        ],
        json!({"data": entries}),
    )
    .await;
}

#[tokio::test]
async fn imports_time_entries_in_30_day_chunks_with_running_and_taskless_entries() {
    let env = env().await;
    mount_hierarchy(&env).await;
    mount_tasks(
        &env,
        "l4",
        "false",
        0,
        json!([task("t_talk", "Talk", "TO DO", "open")]),
        true,
    )
    .await;
    let task_ref = json!({"id": "t_talk", "name": "Talk", "status": {"status": "to do"}});
    let mut tracked = entry("e1", task_ref.clone(), "1791158400000", json!("3600000"));
    tracked["end"] = json!("1791162000000");
    tracked["billable"] = json!(true);
    tracked["description"] = json!("deep work");
    tracked["tags"] = json!([{"name": "deep", "tag_fg": "#fff", "tag_bg": "#000"}]);
    mount_entries(&env, ENTRY_RANGES[0], json!([tracked.clone()])).await;
    let mut running = entry("e2", task_ref, "1794268800000", json!("-1794268800000"));
    running["end"] = json!(0);
    mount_entries(&env, ENTRY_RANGES[1], json!([tracked, running])).await;
    mount_entries(
        &env,
        ENTRY_RANGES[2],
        json!([
            entry("e3", json!("0"), "1796083200000", json!("1800000")),
            entry("e4", json!(null), "1796169600000", json!(1800000)),
            entry(
                "e5",
                json!({"id": "ghost"}),
                "1796256000000",
                json!("1800000")
            ),
        ]),
    )
    .await;
    let mut chosen = options();
    chosen.since = Some(1790812800000);
    block::clickup::import::run(&client(&env), &env.pool, &chosen)
        .await
        .unwrap();

    assert_eq!(count(&env.pool, "time_entries").await, 5);
    let tracked: (String, i64, i64, i64, i64, String, String) = sqlx::query_as(
        "SELECT i.name, e.start_at, e.end_at, e.duration_ms, e.billable, e.description, e.source \
         FROM time_entries e JOIN items i ON i.id = e.item_id WHERE e.clickup_id = 'e1'",
    )
    .fetch_one(&env.pool)
    .await
    .unwrap();
    assert_eq!(
        tracked,
        (
            "Talk".into(),
            1791158400000,
            1791162000000,
            3600000,
            1,
            "deep work".into(),
            "clickup".into()
        )
    );
    let running: (Option<i64>, Option<i64>, Option<String>) = sqlx::query_as(
        "SELECT end_at, duration_ms, item_id FROM time_entries WHERE clickup_id = 'e2'",
    )
    .fetch_one(&env.pool)
    .await
    .unwrap();
    assert_eq!((running.0, running.1), (None, None));
    assert!(running.2.is_some());
    let unlinked: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM time_entries WHERE item_id IS NULL")
            .fetch_one(&env.pool)
            .await
            .unwrap();
    assert_eq!(unlinked, 3);
    let derived_end: i64 =
        sqlx::query_scalar("SELECT end_at FROM time_entries WHERE clickup_id = 'e3'")
            .fetch_one(&env.pool)
            .await
            .unwrap();
    assert_eq!(derived_end, 1796083200000 + 1800000);
    assert_eq!(count(&env.pool, "time_entry_tags").await, 1);
}

async fn entry_requests(env: &Env) -> Vec<(String, String)> {
    let mut found: Vec<(String, String)> = env
        .server
        .received_requests()
        .await
        .unwrap()
        .iter()
        .filter(|request| request.url.path().ends_with("/time_entries"))
        .map(|request| {
            let pair = |key: &str| {
                request
                    .url
                    .query_pairs()
                    .find(|(k, _)| k == key)
                    .unwrap()
                    .1
                    .to_string()
            };
            (pair("start_date"), pair("end_date"))
        })
        .collect();
    found.sort_by_key(|(start, _)| start.parse::<i64>().unwrap());
    found
}

#[tokio::test]
async fn default_since_ignores_task_creation_and_starts_in_2015() {
    let env = env().await;
    mount_hierarchy(&env).await;
    mount_task_pages(&env).await;
    let mut chosen = options();
    chosen.since = None;
    block::clickup::import::run(&client(&env), &env.pool, &chosen)
        .await
        .unwrap();

    let requests = entry_requests(&env).await;
    assert_eq!(requests.len(), 146);
    assert_eq!(requests[0].0, "1420070400000");
    assert_eq!(requests[145].1, NOW_MS.to_string());
}

#[tokio::test]
async fn default_since_without_tasks_is_2015() {
    let env = env().await;
    let mut chosen = options();
    chosen.since = None;
    block::clickup::import::run(&client(&env), &env.pool, &chosen)
        .await
        .unwrap();
    assert_eq!(entry_requests(&env).await[0].0, "1420070400000");
}

async fn mount_everything(env: &Env) {
    mount_hierarchy(env).await;
    mount_task_pages(env).await;
    mount_tasks(env, "l4", "false", 0, json!([rich_task()]), true).await;
    let views = json!({"views": [{"id": "v1", "name": "Board", "type": "board"}]});
    mount(env, "/v2/list/l4/view", &[], views).await;
    mount(
        env,
        "/v2/list/l4/field",
        &[],
        json!({"fields": [{"id": "f_cal", "name": "Calories", "type": "number"}]}),
    )
    .await;
    mount(
        env,
        "/v2/task/t_rich",
        &[],
        json!({"attachments": [
            {"id": "a1", "title": "photo.png", "mimetype": "image/png", "size": 1, "url": "u",
             "date": "1790812800001"}
        ]}),
    )
    .await;
    mount(
        env,
        "/v2/task/t_rich/comment",
        &[],
        json!({"comments": [comment("c1", "hello", "1790900000001", 1)]}),
    )
    .await;
    mount(
        env,
        "/v2/comment/c1/reply",
        &[],
        json!({"comments": [comment("r1", "reply", "1790900000002", 0)]}),
    )
    .await;
    let mut tracked = entry(
        "e1",
        json!({"id": "t_rich"}),
        "1791158400000",
        json!("3600000"),
    );
    tracked["tags"] = json!([{"name": "deep", "tag_fg": "#fff", "tag_bg": "#000"}]);
    let assignee = USER.to_string();
    mount(
        env,
        &format!("/v2/team/{TEAM}/time_entries"),
        &[("assignee", &assignee)],
        json!({"data": [tracked]}),
    )
    .await;
}

async fn ids(pool: &sqlx::SqlitePool) -> Vec<(String, String)> {
    sqlx::query_as(
        "SELECT clickup_id, id FROM containers UNION ALL SELECT clickup_id, id FROM items \
         UNION ALL SELECT clickup_id, id FROM time_entries ORDER BY 1",
    )
    .fetch_all(pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn rerunning_the_import_duplicates_nothing_and_keeps_ids() {
    let env = env().await;
    mount_everything(&env).await;
    let first = run(&env).await;
    let first_ids = ids(&env.pool).await;
    assert_eq!(first.counts["items"], 5);
    assert_eq!(first.counts["time_entries"], 1);
    assert!(
        // The fixture has no budget list, so no expenses; tests/budget.rs covers those.
        first
            .counts
            .iter()
            .all(|(table, rows)| *rows > 0 || table == "expenses"),
        "{:?}",
        first.counts
    );

    let mut later = options();
    later.now_ms += 60_000;
    let second = block::clickup::import::run(&client(&env), &env.pool, &later)
        .await
        .unwrap();
    assert_eq!(first, second);
    assert_eq!(first_ids, ids(&env.pool).await);
    let fetched: i64 = sqlx::query_scalar("SELECT MIN(fetched_at) FROM clickup_raw")
        .fetch_one(&env.pool)
        .await
        .unwrap();
    assert_eq!(fetched, later.now_ms, "raw payloads are refreshed");
}

#[tokio::test]
async fn survives_a_429_in_the_middle_of_the_import() {
    use std::sync::Mutex;
    struct LimitOnce(Mutex<u32>);
    impl wiremock::Respond for LimitOnce {
        fn respond(&self, _request: &wiremock::Request) -> wiremock::ResponseTemplate {
            let mut calls = self.0.lock().unwrap();
            *calls += 1;
            if *calls == 1 {
                wiremock::ResponseTemplate::new(429)
                    .insert_header("X-RateLimit-Reset", (NOW_MS / 1000).to_string())
            } else {
                wiremock::ResponseTemplate::new(200)
                    .set_body_json(json!({"tasks": [task("t_one", "One", "TO DO", "open")],
                                          "last_page": true}))
            }
        }
    }
    let env = env().await;
    mount_hierarchy(&env).await;
    wiremock::Mock::given(wiremock::matchers::method("GET"))
        .and(wiremock::matchers::path("/v2/list/l4/task"))
        .and(wiremock::matchers::query_param("archived", "false"))
        .respond_with(LimitOnce(Mutex::new(0)))
        .expect(2)
        .mount(&env.server)
        .await;
    run(&env).await;
    assert_eq!(count(&env.pool, "items").await, 1);
}
