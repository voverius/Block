use sqlx::Row;

async fn open_temp() -> (tempfile::TempDir, sqlx::SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("nested").join("block.db"))
        .await
        .unwrap();
    (dir, pool)
}

#[tokio::test]
async fn open_creates_the_file_and_runs_migrations() {
    let (_dir, pool) = open_temp().await;
    let names: Vec<String> = sqlx::query("SELECT name FROM sqlite_master WHERE type = 'table'")
        .fetch_all(&pool)
        .await
        .unwrap()
        .iter()
        .map(|row| row.get("name"))
        .collect();
    for table in [
        "containers",
        "items",
        "time_entries",
        "tags",
        "item_tags",
        "time_entry_tags",
        "checklists",
        "checklist_items",
        "field_defs",
        "field_values",
        "comments",
        "attachments",
        "clickup_raw",
    ] {
        assert!(names.contains(&table.to_string()), "missing table {table}");
    }
}

/// Tables whose rows belong to the server and not to a person. A new table goes here only for
/// a reason. Everything else is somebody's, and has to say whose.
const SERVER_ONLY: [&str; 10] = [
    "_sqlx_migrations",
    "clickup_raw",
    "db_meta",
    "desk_threads",
    "desk_told",
    "known_devices",
    "login_sessions",
    "people",
    "push_vapid",
    "rev_counter",
];

/// Tables whose rows are everyone's, which only a deliberate choice makes them.
const COMMON: [&str; 4] = ["exercises", "foods", "recipes", "recipe_ingredients"];

#[tokio::test]
async fn a_common_table_has_no_person_and_is_marked_so_for_the_sync() {
    let (_dir, pool) = open_temp().await;
    let marked: Vec<&str> = block::sync::TABLES
        .iter()
        .filter(|table| table.common)
        .map(|table| table.name)
        .collect();
    assert_eq!(marked, COMMON);
    for table in COMMON {
        let whose: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pragma_table_info(?) WHERE name = 'person_id'",
        )
        .bind(table)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(whose, 0, "{table}");
    }
}

/// The key of a personal table starts with the person, and a row can only point at rows of the
/// same person. So the database itself refuses what a forgotten condition would mix up.
#[tokio::test]
async fn every_table_is_a_persons_or_on_the_list_of_the_servers() {
    let (_dir, pool) = open_temp().await;
    let names = |sql: &'static str| sqlx::query_scalar::<_, String>(sql);
    let tables = names(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' \
         ORDER BY name",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    let personal: Vec<&str> = tables
        .iter()
        .map(String::as_str)
        .filter(|table| !SERVER_ONLY.contains(table) && !COMMON.contains(table))
        .collect();
    assert_eq!(
        personal.len() + SERVER_ONLY.len() + COMMON.len(),
        tables.len()
    );
    let mut synced: Vec<&str> = block::sync::TABLES
        .iter()
        .filter(|table| !table.common)
        .map(|table| table.name)
        .collect();
    // Only the server reads these: nothing of them travels to a device.
    synced.push("garmin_accounts");
    synced.push("push_subscriptions");
    synced.push("food_requests");
    synced.sort();
    assert_eq!(
        personal, synced,
        "a table that is neither synced nor the server's"
    );

    for table in personal {
        let person: (i64, Option<String>) = sqlx::query_as(
            "SELECT \"notnull\", dflt_value FROM pragma_table_info(?) WHERE name = 'person_id'",
        )
        .bind(table)
        .fetch_optional(&pool)
        .await
        .unwrap()
        .unwrap_or_else(|| panic!("{table} has no person_id"));
        assert_eq!(person, (1, None), "{table}: NOT NULL and without a default");
        let key = names("SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk")
            .bind(table)
            .fetch_all(&pool)
            .await
            .unwrap();
        if table == "push_subscriptions" {
            // One browser rings for one person at a time.
            assert_eq!(key, ["endpoint"]);
        } else if table == "garmin_accounts" {
            // One account each.
            assert_eq!(key, ["person_id"]);
        } else {
            assert_eq!(key[0], "person_id", "{table}");
            assert!(key.len() > 1, "{table}");
        }
        let links: Vec<(i64, String, String, String)> = sqlx::query_as(
            "SELECT id, \"table\", \"from\", \"to\" FROM pragma_foreign_key_list(?)",
        )
        .bind(table)
        .fetch_all(&pool)
        .await
        .unwrap();
        let same = |from: &str, to: &str, link: i64| {
            links
                .iter()
                .any(|(id, _, f, t)| *id == link && f == from && t == to)
        };
        assert!(
            links
                .iter()
                .any(|(id, to, ..)| to == "people" && same("person_id", "id", *id)),
            "{table} does not point at people"
        );
        for (id, to, ..) in links
            .iter()
            .filter(|(_, to, ..)| to != "people" && !COMMON.contains(&to.as_str()))
        {
            assert!(
                same("person_id", "person_id", *id),
                "{table} points at {to} without the person"
            );
        }
    }
}

#[tokio::test]
async fn open_twice_is_a_noop() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("block.db");
    block::db::open(&path).await.unwrap();
    block::db::open(&path).await.unwrap();
}

#[tokio::test]
async fn item_status_is_limited_to_four_values() {
    let (_dir, pool) = open_temp().await;
    sqlx::query(
        "INSERT INTO containers (person_id, id, name, created_at, updated_at) \
         VALUES ((SELECT id FROM people), 'c', 'n', 0, 0)",
    )
    .execute(&pool)
    .await
    .unwrap();
    let insert = |status: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query(
                "INSERT INTO items (person_id, id, container_id, name, status, created_at, \
                 updated_at) \
                 VALUES ((SELECT id FROM people), ?, 'c', 'n', ?, 0, 0)",
            )
            .bind(status)
            .bind(status)
            .execute(&pool)
            .await
        }
    };
    assert!(insert("in_progress").await.is_ok());
    assert!(insert("cancelled").await.is_ok());
    assert!(insert("blocked").await.is_err());
}

#[tokio::test]
async fn clickup_id_is_unique_but_native_rows_may_omit_it() {
    let (_dir, pool) = open_temp().await;
    let insert = |id: &'static str, clickup_id: Option<&'static str>| {
        let pool = pool.clone();
        async move {
            sqlx::query(
                "INSERT INTO containers (person_id, id, name, clickup_id, created_at, updated_at) \
                 VALUES ((SELECT id FROM people), ?, 'n', ?, 0, 0)",
            )
            .bind(id)
            .bind(clickup_id)
            .execute(&pool)
            .await
        }
    };
    assert!(insert("a", None).await.is_ok());
    assert!(insert("b", None).await.is_ok());
    assert!(insert("c", Some("x")).await.is_ok());
    assert!(insert("d", Some("x")).await.is_err());
}

#[tokio::test]
async fn migration_0003_keeps_items_children_indexes_and_rev_triggers() {
    let dir = tempfile::tempdir().unwrap();
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(dir.path().join("old.db"))
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    let mut old = sqlx::migrate!("./migrations");
    old.migrations = old
        .migrations
        .iter()
        .filter(|m| m.version <= 2)
        .cloned()
        .collect();
    old.run(&pool).await.unwrap();
    for sql in [
        "INSERT INTO containers (id, name, created_at, updated_at) VALUES ('c', 'n', 1, 1)",
        "INSERT INTO items (id, container_id, name, status, clickup_id, created_at, updated_at) \
         VALUES ('p', 'c', 'parent', 'complete', 'cu1', 1, 1)",
        "INSERT INTO items (id, container_id, parent_item_id, name, created_at, updated_at) \
         VALUES ('k', 'c', 'p', 'kid', 2, 2)",
        "INSERT INTO time_entries (id, item_id, start_at, created_at, updated_at) \
         VALUES ('t', 'p', 1, 1, 1)",
        "INSERT INTO checklists (id, item_id, name, created_at, updated_at) \
         VALUES ('cl', 'k', 'x', 1, 1)",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    let before: Vec<(String, i64)> = sqlx::query_as("SELECT id, rev FROM items ORDER BY id")
        .fetch_all(&pool)
        .await
        .unwrap();
    sqlx::migrate!("./migrations").run(&pool).await.unwrap();

    let after: Vec<(String, i64)> = sqlx::query_as("SELECT id, rev FROM items ORDER BY id")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(before, after);
    let broken = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert!(broken.is_empty());
    let kids: i64 = sqlx::query_scalar("SELECT count(*) FROM items WHERE parent_item_id = 'p'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(kids, 1);
    let objects: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE tbl_name = 'items' AND name LIKE 'items_%' \
         ORDER BY name",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    for name in [
        "items_container",
        "items_parent",
        "items_rev",
        "items_rev_ins",
        "items_rev_upd",
        "items_start",
    ] {
        assert!(objects.contains(&name.to_string()), "missing {name}");
    }
    let counter: i64 = sqlx::query_scalar("SELECT value FROM rev_counter")
        .fetch_one(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE items SET name = 'renamed' WHERE id = 'k'")
        .execute(&pool)
        .await
        .unwrap();
    let rev: i64 = sqlx::query_scalar("SELECT rev FROM items WHERE id = 'k'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rev, counter + 1);
    let dup = sqlx::query(
        "INSERT INTO items (person_id, id, container_id, name, clickup_id, created_at, \
         updated_at) VALUES ((SELECT id FROM people), 'd', 'c', 'dup', 'cu1', 1, 1)",
    )
    .execute(&pool)
    .await;
    assert!(dup.is_err());
}

#[tokio::test]
async fn migration_0003_maps_cancelled_source_statuses_and_leaves_others() {
    let dir = tempfile::tempdir().unwrap();
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(dir.path().join("old.db"))
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    let mut old = sqlx::migrate!("./migrations");
    old.migrations = old
        .migrations
        .iter()
        .filter(|m| m.version <= 2)
        .cloned()
        .collect();
    old.run(&pool).await.unwrap();
    sqlx::query(
        "INSERT INTO containers (id, name, created_at, updated_at) VALUES ('c', 'n', 1, 1)",
    )
    .execute(&pool)
    .await
    .unwrap();
    for (id, source) in [
        ("a", Some("cancelled")),
        ("b", Some("Canceled")),
        ("c2", Some("CANCELLED")),
        ("d", Some("complete")),
        ("e", None),
    ] {
        sqlx::query(
            "INSERT INTO items (id, container_id, name, status, source_status, created_at, \
             updated_at) VALUES (?, 'c', 'x', 'complete', ?, 1, 1)",
        )
        .bind(id)
        .bind(source)
        .execute(&pool)
        .await
        .unwrap();
    }
    let counter: i64 = sqlx::query_scalar("SELECT value FROM rev_counter")
        .fetch_one(&pool)
        .await
        .unwrap();
    sqlx::migrate!("./migrations").run(&pool).await.unwrap();

    let rows: Vec<(String, String, i64)> =
        sqlx::query_as("SELECT id, status, rev FROM items ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    let status = |id: &str| rows.iter().find(|r| r.0 == id).unwrap().1.clone();
    assert_eq!(status("a"), "cancelled");
    assert_eq!(status("b"), "cancelled");
    assert_eq!(status("c2"), "cancelled");
    assert_eq!(status("d"), "complete");
    assert_eq!(status("e"), "complete");
    let rev = |id: &str| rows.iter().find(|r| r.0 == id).unwrap().2;
    assert!(rev("a") > counter && rev("b") > counter && rev("c2") > counter);
    assert!(rev("d") <= counter && rev("e") <= counter);
}

#[tokio::test]
async fn migration_0016_sets_time_blocking_statuses_and_protects_local_edits() {
    let dir = tempfile::tempdir().unwrap();
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(dir.path().join("old.db"))
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    let mut old = sqlx::migrate!("./migrations");
    old.migrations = old
        .migrations
        .iter()
        .filter(|m| m.version <= 15)
        .cloned()
        .collect();
    old.run(&pool).await.unwrap();
    for sql in [
        "INSERT INTO containers (id, name, created_at, updated_at) VALUES ('a', 'Time Blocking', 1, 1)",
        "INSERT INTO containers (id, name, created_at, updated_at) VALUES ('b', 'Time Blocking', 1, 1)",
        "INSERT INTO items (id, container_id, name, status, created_at, updated_at) \
         VALUES ('i', 'b', 'x', 'in_progress', 1, 1)",
    ] {
        sqlx::query(sql).execute(&pool).await.unwrap();
    }
    for (position, (id, container, name, kind)) in [
        ("s1", "a", "to do", "open"),
        ("s2", "a", "in progress", "custom"),
        ("s3", "a", "complete", "closed"),
        ("s4", "b", "to do", "open"),
        ("s5", "b", "in progress", "custom"),
        ("s6", "b", "complete", "closed"),
    ]
    .iter()
    .enumerate()
    .map(|(n, r)| (n % 3, *r))
    {
        sqlx::query(
            "INSERT INTO statuses (id, container_id, name, color, type, position, created_at, \
             updated_at) VALUES (?, ?, ?, '#87909e', ?, ?, 1, 1)",
        )
        .bind(id)
        .bind(container)
        .bind(name)
        .bind(kind)
        .bind(position as i64)
        .execute(&pool)
        .await
        .unwrap();
    }
    sqlx::migrate!("./migrations").run(&pool).await.unwrap();

    let live = |container: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, String>(
                "SELECT name FROM statuses WHERE container_id = ? AND deleted_at IS NULL \
                 ORDER BY position, name",
            )
            .bind(container)
            .fetch_all(&pool)
            .await
            .unwrap()
        }
    };
    assert_eq!(live("a").await, ["to do", "cancelled", "complete"]);
    // A task still sits in In progress there: the status stays until the owner maps it.
    assert_eq!(
        live("b").await,
        ["to do", "in progress", "cancelled", "complete"]
    );
    let red: String = sqlx::query_scalar(
        "SELECT color FROM statuses WHERE container_id = 'a' AND name = 'cancelled'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(red, "#D21E24");
    let edited: i64 = sqlx::query_scalar("SELECT local_edit FROM statuses WHERE id = 's2'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(edited, 1);
}
