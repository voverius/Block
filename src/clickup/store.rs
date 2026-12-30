//! SQL writes for the importer. Every entity is an upsert on `clickup_id`, so re-runs refresh
//! rows in place and keep their Block ids.

use std::collections::HashMap;

use serde_json::Value;
use sqlx::SqlitePool;
use uuid::Uuid;

pub fn new_id() -> String {
    Uuid::now_v7().to_string()
}

/// Outcome of the incremental sync's newest-wins check for one ClickUp object.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gate {
    Insert,
    Update,
    Skip,
}

pub struct ViewRow<'a> {
    pub clickup_id: &'a str,
    pub location_kind: &'a str,
    /// Block container id; `None` for the whole workspace.
    pub location_id: Option<&'a str>,
    pub name: &'a str,
    pub kind: &'a str,
    pub position: f64,
    pub settings: &'a str,
}

pub struct Store {
    pub pool: SqlitePool,
    /// The person the import belongs to: the owner of the server.
    pub person: String,
    pub now_ms: i64,
    /// Incremental sync: containers, statuses and tags are only inserted when missing; an
    /// existing row is never modified, un-archived or un-deleted.
    pub insert_only: bool,
}

pub struct ContainerRow<'a> {
    pub clickup_id: &'a str,
    pub name: &'a str,
    pub color: Option<&'a str>,
    pub position: f64,
    pub archived: bool,
    pub source_kind: &'a str,
    pub description: Option<&'a str>,
    pub hidden: bool,
}

pub struct ItemRow<'a> {
    pub clickup_id: &'a str,
    pub container_id: &'a str,
    pub name: &'a str,
    pub description: Option<&'a str>,
    pub description_md: Option<&'a str>,
    pub status: &'a str,
    pub source_status: Option<&'a str>,
    pub start_at: Option<i64>,
    pub due_at: Option<i64>,
    pub time_estimate_ms: Option<i64>,
    pub position: f64,
    pub archived: bool,
    pub closed_at: Option<i64>,
    pub done_at: Option<i64>,
    pub created_at: i64,
    pub priority: Option<i64>,
    pub start_has_time: bool,
    pub due_has_time: bool,
    pub points: Option<f64>,
    pub url: Option<&'a str>,
    pub creator: Option<&'a str>,
    /// JSON array of usernames.
    pub assignees: Option<&'a str>,
    pub source_updated_at: Option<i64>,
    pub custom_item_id: Option<i64>,
}

pub struct StatusRow<'a> {
    /// Block id of the space, folder or list the status belongs to.
    pub container_id: &'a str,
    pub name: &'a str,
    pub color: Option<&'a str>,
    pub kind: Option<&'a str>,
    pub position: f64,
    pub clickup_id: Option<&'a str>,
    /// False for a status only seen on a task: it never replaces a declared definition.
    pub declared: bool,
}

pub struct AttachmentRow<'a> {
    pub clickup_id: &'a str,
    pub item_id: &'a str,
    pub title: Option<&'a str>,
    pub mime: Option<&'a str>,
    pub size: Option<i64>,
    pub url: Option<&'a str>,
    pub created_at: i64,
}

pub struct CommentRow<'a> {
    pub clickup_id: &'a str,
    pub item_id: &'a str,
    pub parent_comment_id: Option<&'a str>,
    pub author: Option<&'a str>,
    pub text: &'a str,
    pub rich: Option<&'a Value>,
    pub resolved: bool,
    pub created_at: i64,
}

pub struct EntryRow<'a> {
    pub clickup_id: &'a str,
    /// ClickUp id of the task; unknown or absent tasks leave the entry unlinked.
    pub task_clickup_id: Option<&'a str>,
    pub start_at: i64,
    pub end_at: Option<i64>,
    pub duration_ms: Option<i64>,
    pub description: Option<&'a str>,
    pub billable: bool,
    pub source: Option<&'a str>,
    pub created_at: i64,
    pub source_task_id: Option<&'a str>,
    pub source_task_name: Option<&'a str>,
}

impl Store {
    pub async fn raw(&self, kind: &str, clickup_id: &str, payload: &Value) -> sqlx::Result<()> {
        sqlx::query(
            "INSERT INTO clickup_raw (kind, clickup_id, payload, fetched_at) VALUES (?, ?, ?, ?) \
             ON CONFLICT (kind, clickup_id) DO UPDATE SET \
             payload = excluded.payload, fetched_at = excluded.fetched_at",
        )
        .bind(kind)
        .bind(clickup_id)
        .bind(payload.to_string())
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn container(&self, row: &ContainerRow<'_>) -> sqlx::Result<String> {
        let conflict = if self.insert_only {
            "DO NOTHING"
        } else {
            "DO UPDATE SET \
             name = excluded.name, color = excluded.color, position = excluded.position, \
             archived = excluded.archived, source_kind = excluded.source_kind, \
             description = excluded.description, hidden = excluded.hidden, \
             updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE name IS NOT excluded.name OR color IS NOT excluded.color \
             OR position IS NOT excluded.position OR archived IS NOT excluded.archived \
             OR source_kind IS NOT excluded.source_kind \
             OR description IS NOT excluded.description OR hidden IS NOT excluded.hidden \
             OR deleted_at IS NOT NULL"
        };
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO containers \
             (person_id, id, name, color, position, archived, source_kind, description, hidden, \
              clickup_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (clickup_id) {conflict}"
        )))
        .bind(&self.person)
        .bind(new_id())
        .bind(row.name)
        .bind(row.color)
        .bind(row.position)
        .bind(row.archived)
        .bind(row.source_kind)
        .bind(row.description)
        .bind(row.hidden)
        .bind(row.clickup_id)
        .bind(self.now_ms)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        self.id_of("containers", row.clickup_id).await
    }

    /// Block id of the container imported from `clickup_id`.
    pub async fn container_id(&self, clickup_id: &str) -> sqlx::Result<String> {
        self.id_of("containers", clickup_id).await
    }

    /// Block id of every imported row of `table`, by ClickUp id.
    pub async fn block_ids(&self, table: &str) -> sqlx::Result<HashMap<String, String>> {
        let rows: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "SELECT clickup_id, id FROM {table} WHERE person_id = ? AND clickup_id IS NOT NULL"
        )))
        .bind(&self.person)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().collect())
    }

    /// How many rows of `table` the person has; `clickup_raw` belongs to the server.
    pub async fn count(&self, table: &str) -> sqlx::Result<i64> {
        if table == "clickup_raw" {
            return sqlx::query_scalar("SELECT COUNT(*) FROM clickup_raw")
                .fetch_one(&self.pool)
                .await;
        }
        sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT COUNT(*) FROM {table} WHERE person_id = ?"
        )))
        .bind(&self.person)
        .fetch_one(&self.pool)
        .await
    }

    /// Block id of the row imported from `clickup_id`.
    async fn id_of(&self, table: &str, clickup_id: &str) -> sqlx::Result<String> {
        sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT id FROM {table} WHERE person_id = ? AND clickup_id = ?"
        )))
        .bind(&self.person)
        .bind(clickup_id)
        .fetch_one(&self.pool)
        .await
    }

    pub async fn link_container_parent(&self, child: &str, parent: &str) -> sqlx::Result<()> {
        sqlx::query(
            "UPDATE containers SET parent_id = \
             (SELECT id FROM containers WHERE person_id = ?3 AND clickup_id = ?1) \
             WHERE person_id = ?3 AND clickup_id = ?2 AND parent_id IS NOT \
             (SELECT id FROM containers WHERE person_id = ?3 AND clickup_id = ?1)",
        )
        .bind(parent)
        .bind(child)
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn item(&self, row: &ItemRow<'_>) -> sqlx::Result<String> {
        sqlx::query(
            "INSERT INTO items \
             (person_id, id, container_id, name, description, description_md, status, \
              source_status, start_at, due_at, time_estimate_ms, position, archived, closed_at, done_at, \
              priority, start_has_time, due_has_time, points, url, creator, assignees, \
              source_updated_at, custom_item_id, clickup_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, \
              ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET \
             container_id = excluded.container_id, name = excluded.name, \
             description = excluded.description, description_md = excluded.description_md, \
             status = excluded.status, source_status = excluded.source_status, \
             start_at = excluded.start_at, due_at = excluded.due_at, \
             time_estimate_ms = excluded.time_estimate_ms, position = excluded.position, \
             archived = excluded.archived, closed_at = excluded.closed_at, \
             done_at = excluded.done_at, priority = excluded.priority, \
             start_has_time = excluded.start_has_time, due_has_time = excluded.due_has_time, \
             points = excluded.points, url = excluded.url, creator = excluded.creator, \
             assignees = excluded.assignees, source_updated_at = excluded.source_updated_at, \
             custom_item_id = excluded.custom_item_id, \
             updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE container_id IS NOT excluded.container_id OR name IS NOT excluded.name \
             OR description IS NOT excluded.description \
             OR description_md IS NOT excluded.description_md \
             OR status IS NOT excluded.status OR source_status IS NOT excluded.source_status \
             OR start_at IS NOT excluded.start_at OR due_at IS NOT excluded.due_at \
             OR time_estimate_ms IS NOT excluded.time_estimate_ms \
             OR position IS NOT excluded.position OR archived IS NOT excluded.archived \
             OR closed_at IS NOT excluded.closed_at OR done_at IS NOT excluded.done_at \
             OR priority IS NOT excluded.priority \
             OR start_has_time IS NOT excluded.start_has_time \
             OR due_has_time IS NOT excluded.due_has_time OR points IS NOT excluded.points \
             OR url IS NOT excluded.url OR creator IS NOT excluded.creator \
             OR assignees IS NOT excluded.assignees \
             OR source_updated_at IS NOT excluded.source_updated_at \
             OR custom_item_id IS NOT excluded.custom_item_id OR deleted_at IS NOT NULL",
        )
        .bind(&self.person)
        .bind(new_id())
        .bind(row.container_id)
        .bind(row.name)
        .bind(row.description)
        .bind(row.description_md)
        .bind(row.status)
        .bind(row.source_status)
        .bind(row.start_at)
        .bind(row.due_at)
        .bind(row.time_estimate_ms)
        .bind(row.position)
        .bind(row.archived)
        .bind(row.closed_at)
        .bind(row.done_at)
        .bind(row.priority)
        .bind(row.start_has_time)
        .bind(row.due_has_time)
        .bind(row.points)
        .bind(row.url)
        .bind(row.creator)
        .bind(row.assignees)
        .bind(row.source_updated_at)
        .bind(row.custom_item_id)
        .bind(row.clickup_id)
        .bind(row.created_at)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        self.id_of("items", row.clickup_id).await
    }

    pub async fn link_item_parent(&self, child: &str, parent: &str) -> sqlx::Result<()> {
        sqlx::query(
            "UPDATE items SET parent_item_id = \
             (SELECT id FROM items WHERE person_id = ?3 AND clickup_id = ?1) \
             WHERE person_id = ?3 AND clickup_id = ?2 AND parent_item_id IS NOT \
             (SELECT id FROM items WHERE person_id = ?3 AND clickup_id = ?1)",
        )
        .bind(parent)
        .bind(child)
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn tag(
        &self,
        name: &str,
        fg: Option<&str>,
        bg: Option<&str>,
    ) -> sqlx::Result<String> {
        let conflict = if self.insert_only {
            "DO NOTHING"
        } else {
            "DO UPDATE SET \
             color_fg = COALESCE(excluded.color_fg, color_fg), \
             color_bg = COALESCE(excluded.color_bg, color_bg), \
             updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE color_fg IS NOT COALESCE(excluded.color_fg, color_fg) \
             OR color_bg IS NOT COALESCE(excluded.color_bg, color_bg) \
             OR deleted_at IS NOT NULL"
        };
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO tags (person_id, id, name, color_fg, color_bg, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (person_id, name) {conflict}"
        )))
        .bind(&self.person)
        .bind(new_id())
        .bind(name)
        .bind(fg)
        .bind(bg)
        .bind(self.now_ms)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        sqlx::query_scalar("SELECT id FROM tags WHERE person_id = ? AND name = ?")
            .bind(&self.person)
            .bind(name)
            .fetch_one(&self.pool)
            .await
    }

    /// Makes the item's tags exactly `tag_ids`; removed links are soft deleted.
    pub async fn replace_item_tags(&self, item_id: &str, tag_ids: &[String]) -> sqlx::Result<()> {
        self.replace_links("item_tags", "item_id", "tag_id", item_id, tag_ids)
            .await
    }

    /// Makes the entry's tags exactly `tag_ids`; removed links are soft deleted.
    pub async fn replace_entry_tags(&self, entry_id: &str, tags: &[String]) -> sqlx::Result<()> {
        self.replace_links("time_entry_tags", "time_entry_id", "tag_id", entry_id, tags)
            .await
    }

    /// Upserts the live links of `owner` and soft deletes the others, leaving unchanged rows
    /// alone so their `rev` stays put.
    async fn replace_links(
        &self,
        table: &str,
        owner_column: &str,
        other_column: &str,
        owner: &str,
        others: &[String],
    ) -> sqlx::Result<()> {
        for other in others {
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "INSERT INTO {table} (person_id, {owner_column}, {other_column}, updated_at) \
                 VALUES (?, ?, ?, ?) \
                 ON CONFLICT (person_id, {owner_column}, {other_column}) DO UPDATE SET \
                 deleted_at = NULL, updated_at = excluded.updated_at \
                 WHERE {table}.deleted_at IS NOT NULL"
            )))
            .bind(&self.person)
            .bind(owner)
            .bind(other)
            .bind(self.now_ms)
            .execute(&self.pool)
            .await?;
        }
        self.soft_delete_missing(table, owner_column, other_column, owner, others)
            .await
    }

    /// Soft deletes the live rows of `owner` whose `key_column` is not in `keep`.
    async fn soft_delete_missing(
        &self,
        table: &str,
        owner_column: &str,
        key_column: &str,
        owner: &str,
        keep: &[String],
    ) -> sqlx::Result<()> {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "UPDATE {table} SET deleted_at = ?1, updated_at = ?1 \
             WHERE person_id = ?4 AND {owner_column} = ?2 AND deleted_at IS NULL \
             AND {key_column} NOT IN (SELECT value FROM json_each(?3))"
        )))
        .bind(self.now_ms)
        .bind(owner)
        .bind(serde_json::to_string(keep).unwrap_or_else(|_| "[]".into()))
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// `authoritative` overwrites name, type, config and container; otherwise an existing row is
    /// kept. `container_clickup_id` is where the field is defined (NULL: the whole workspace).
    pub async fn field_def(
        &self,
        clickup_id: &str,
        name: &str,
        kind: &str,
        config: Option<&Value>,
        container_clickup_id: Option<&str>,
        authoritative: bool,
    ) -> sqlx::Result<String> {
        let conflict = if authoritative {
            "DO UPDATE SET name = excluded.name, type = excluded.type, config = excluded.config, \
             container_id = excluded.container_id, \
             updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE name IS NOT excluded.name OR type IS NOT excluded.type \
             OR config IS NOT excluded.config OR container_id IS NOT excluded.container_id \
             OR deleted_at IS NOT NULL"
        } else {
            "DO NOTHING"
        };
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO field_defs \
             (person_id, id, name, type, config, container_id, clickup_id, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, \
              (SELECT id FROM containers WHERE person_id = ?1 AND clickup_id = ?6), ?7, ?8, ?8) \
             ON CONFLICT (clickup_id) {conflict}"
        )))
        .bind(&self.person)
        .bind(new_id())
        .bind(name)
        .bind(kind)
        .bind(config.map(Value::to_string))
        .bind(container_clickup_id)
        .bind(clickup_id)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        self.id_of("field_defs", clickup_id).await
    }

    /// Makes the field's locations exactly `containers` (ClickUp ids); others are soft deleted.
    pub async fn replace_field_locations(
        &self,
        field_clickup_id: &str,
        containers: &[String],
    ) -> sqlx::Result<()> {
        let field_id = self.id_of("field_defs", field_clickup_id).await?;
        let mut kept = Vec::new();
        for container in containers {
            let container_id = self.id_of("containers", container).await?;
            sqlx::query(
                "INSERT INTO field_locations \
                 (person_id, field_def_id, container_id, created_at, updated_at) \
                 VALUES (?, ?, ?, ?, ?) \
                 ON CONFLICT (person_id, field_def_id, container_id) DO UPDATE SET \
                 deleted_at = NULL, updated_at = excluded.updated_at \
                 WHERE field_locations.deleted_at IS NOT NULL",
            )
            .bind(&self.person)
            .bind(&field_id)
            .bind(&container_id)
            .bind(self.now_ms)
            .bind(self.now_ms)
            .execute(&self.pool)
            .await?;
            kept.push(container_id);
        }
        self.soft_delete_missing(
            "field_locations",
            "field_def_id",
            "container_id",
            &field_id,
            &kept,
        )
        .await
    }

    /// Upserts a status definition of a container, keyed by (container, name).
    pub async fn status(&self, row: &StatusRow<'_>) -> sqlx::Result<()> {
        let conflict = if row.declared && !self.insert_only {
            "DO UPDATE SET color = excluded.color, type = excluded.type, \
             position = excluded.position, clickup_id = excluded.clickup_id, \
             updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE local_edit = 0 AND (color IS NOT excluded.color OR type IS NOT excluded.type \
             OR position IS NOT excluded.position OR clickup_id IS NOT excluded.clickup_id \
             OR deleted_at IS NOT NULL)"
        } else {
            "DO NOTHING"
        };
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO statuses \
             (person_id, id, container_id, name, color, type, position, clickup_id, created_at, \
              updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (person_id, container_id, name) {conflict}"
        )))
        .bind(&self.person)
        .bind(new_id())
        .bind(row.container_id)
        .bind(row.name)
        .bind(row.color)
        .bind(row.kind)
        .bind(row.position)
        .bind(row.clickup_id)
        .bind(self.now_ms)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Upserts a view by ClickUp id; an unchanged view is not written.
    pub async fn view(&self, row: &ViewRow<'_>) -> sqlx::Result<()> {
        sqlx::query(
            "INSERT INTO views \
             (person_id, id, clickup_id, location_kind, location_id, name, type, position, \
              settings, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET \
             location_kind = excluded.location_kind, location_id = excluded.location_id, \
             name = excluded.name, type = excluded.type, position = excluded.position, \
             settings = excluded.settings, updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE location_kind IS NOT excluded.location_kind \
             OR location_id IS NOT excluded.location_id OR name IS NOT excluded.name \
             OR type IS NOT excluded.type OR position IS NOT excluded.position \
             OR settings IS NOT excluded.settings OR deleted_at IS NOT NULL",
        )
        .bind(&self.person)
        .bind(new_id())
        .bind(row.clickup_id)
        .bind(row.location_kind)
        .bind(row.location_id)
        .bind(row.name)
        .bind(row.kind)
        .bind(row.position)
        .bind(row.settings)
        .bind(self.now_ms)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Soft deletes the live views of a location whose ClickUp id is not in `keep`.
    pub async fn soft_delete_missing_views(
        &self,
        location_kind: &str,
        location_id: Option<&str>,
        keep: &[String],
    ) -> sqlx::Result<()> {
        sqlx::query(
            "UPDATE views SET deleted_at = ?1, updated_at = ?1 \
             WHERE person_id = ?5 AND location_kind = ?2 AND location_id IS ?3 \
             AND deleted_at IS NULL \
             AND clickup_id NOT IN (SELECT value FROM json_each(?4))",
        )
        .bind(self.now_ms)
        .bind(location_kind)
        .bind(location_id)
        .bind(serde_json::to_string(keep).unwrap_or_else(|_| "[]".into()))
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Stores a link between two imported tasks; returns false when either is unknown.
    pub async fn item_link(&self, item: &str, other: &str, kind: &str) -> sqlx::Result<bool> {
        sqlx::query(
            "INSERT INTO item_links \
             (person_id, item_id, other_item_id, kind, created_at, updated_at) \
             SELECT ?5, a.id, b.id, ?3, ?4, ?4 FROM items a, items b \
             WHERE a.person_id = ?5 AND b.person_id = ?5 \
             AND a.clickup_id = ?1 AND b.clickup_id = ?2 \
             ON CONFLICT (person_id, item_id, other_item_id, kind) DO UPDATE SET \
             deleted_at = NULL, updated_at = excluded.updated_at \
             WHERE item_links.deleted_at IS NOT NULL",
        )
        .bind(item)
        .bind(other)
        .bind(kind)
        .bind(self.now_ms)
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        let known: i64 = sqlx::query_scalar(
            "SELECT COUNT(DISTINCT id) FROM items WHERE person_id = ?3 AND clickup_id IN (?1, ?2)",
        )
        .bind(item)
        .bind(other)
        .bind(&self.person)
        .fetch_one(&self.pool)
        .await?;
        Ok(known == if item == other { 1 } else { 2 })
    }

    /// Points an entry at a task imported after the entry was stored.
    pub async fn link_entry_task(&self, entry: &str, task: &str) -> sqlx::Result<()> {
        sqlx::query(
            "UPDATE time_entries SET item_id = \
             (SELECT id FROM items WHERE person_id = ?3 AND clickup_id = ?1) \
             WHERE person_id = ?3 AND clickup_id = ?2 AND item_id IS NOT \
             (SELECT id FROM items WHERE person_id = ?3 AND clickup_id = ?1)",
        )
        .bind(task)
        .bind(entry)
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Makes the item's custom field values exactly `values` (raw JSON per field def id);
    /// removed values are soft deleted and unchanged ones are left alone.
    pub async fn replace_field_values(
        &self,
        item_id: &str,
        values: &[(String, Value)],
    ) -> sqlx::Result<()> {
        for (field_def_id, value) in values {
            sqlx::query(
                "INSERT INTO field_values \
                 (person_id, item_id, field_def_id, value, created_at, updated_at) \
                 VALUES (?, ?, ?, ?, ?, ?) \
                 ON CONFLICT (person_id, item_id, field_def_id) DO UPDATE SET \
                 value = excluded.value, updated_at = excluded.updated_at, deleted_at = NULL \
                 WHERE field_values.value IS NOT excluded.value \
                 OR field_values.deleted_at IS NOT NULL",
            )
            .bind(&self.person)
            .bind(item_id)
            .bind(field_def_id)
            .bind(value.to_string())
            .bind(self.now_ms)
            .bind(self.now_ms)
            .execute(&self.pool)
            .await?;
        }
        let keep: Vec<String> = values.iter().map(|(id, _)| id.clone()).collect();
        self.soft_delete_missing("field_values", "item_id", "field_def_id", item_id, &keep)
            .await
    }

    /// Soft deletes the item's imported checklists (and their items) not in `keep`.
    pub async fn retain_checklists(&self, item_id: &str, keep: &[String]) -> sqlx::Result<()> {
        sqlx::query(
            "UPDATE checklists SET deleted_at = ?1, updated_at = ?1 \
             WHERE person_id = ?4 AND item_id = ?2 AND deleted_at IS NULL \
             AND clickup_id IS NOT NULL \
             AND clickup_id NOT IN (SELECT value FROM json_each(?3))",
        )
        .bind(self.now_ms)
        .bind(item_id)
        .bind(serde_json::to_string(keep).unwrap_or_else(|_| "[]".into()))
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        sqlx::query(
            "UPDATE checklist_items SET deleted_at = ?1, updated_at = ?1 \
             WHERE person_id = ?3 AND deleted_at IS NULL AND clickup_id IS NOT NULL \
             AND checklist_id IN (SELECT id FROM checklists \
              WHERE person_id = ?3 AND item_id = ?2 AND deleted_at IS NOT NULL)",
        )
        .bind(self.now_ms)
        .bind(item_id)
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Soft deletes the checklist's imported items not in `keep`.
    pub async fn retain_checklist_items(
        &self,
        checklist_id: &str,
        keep: &[String],
    ) -> sqlx::Result<()> {
        sqlx::query(
            "UPDATE checklist_items SET deleted_at = ?1, updated_at = ?1 \
             WHERE person_id = ?4 AND checklist_id = ?2 AND deleted_at IS NULL \
             AND clickup_id IS NOT NULL \
             AND clickup_id NOT IN (SELECT value FROM json_each(?3))",
        )
        .bind(self.now_ms)
        .bind(checklist_id)
        .bind(serde_json::to_string(keep).unwrap_or_else(|_| "[]".into()))
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn checklist(
        &self,
        clickup_id: &str,
        item_id: &str,
        name: &str,
        position: f64,
    ) -> sqlx::Result<String> {
        sqlx::query(
            "INSERT INTO checklists \
             (person_id, id, item_id, name, position, clickup_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET item_id = excluded.item_id, \
             name = excluded.name, position = excluded.position, \
             updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE item_id IS NOT excluded.item_id OR name IS NOT excluded.name \
             OR position IS NOT excluded.position OR deleted_at IS NOT NULL",
        )
        .bind(&self.person)
        .bind(new_id())
        .bind(item_id)
        .bind(name)
        .bind(position)
        .bind(clickup_id)
        .bind(self.now_ms)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        self.id_of("checklists", clickup_id).await
    }

    pub async fn checklist_item(
        &self,
        clickup_id: &str,
        checklist_id: &str,
        name: &str,
        resolved: bool,
        position: f64,
    ) -> sqlx::Result<()> {
        sqlx::query(
            "INSERT INTO checklist_items \
             (person_id, id, checklist_id, name, resolved, position, clickup_id, created_at, \
              updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET checklist_id = excluded.checklist_id, \
             name = excluded.name, resolved = excluded.resolved, position = excluded.position, \
             updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE checklist_id IS NOT excluded.checklist_id OR name IS NOT excluded.name \
             OR resolved IS NOT excluded.resolved OR position IS NOT excluded.position \
             OR deleted_at IS NOT NULL",
        )
        .bind(&self.person)
        .bind(new_id())
        .bind(checklist_id)
        .bind(name)
        .bind(resolved)
        .bind(position)
        .bind(clickup_id)
        .bind(self.now_ms)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn link_checklist_item_parent(&self, child: &str, parent: &str) -> sqlx::Result<()> {
        sqlx::query(
            "UPDATE checklist_items SET parent_id = \
             (SELECT id FROM checklist_items WHERE person_id = ?3 AND clickup_id = ?1) \
             WHERE person_id = ?3 AND clickup_id = ?2 AND parent_id IS NOT \
             (SELECT id FROM checklist_items WHERE person_id = ?3 AND clickup_id = ?1)",
        )
        .bind(parent)
        .bind(child)
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn attachment(&self, row: &AttachmentRow<'_>) -> sqlx::Result<()> {
        sqlx::query(
            "INSERT INTO attachments \
             (person_id, id, item_id, title, mime, size, url, clickup_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET item_id = excluded.item_id, \
             title = excluded.title, mime = excluded.mime, size = excluded.size, \
             url = excluded.url, updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE item_id IS NOT excluded.item_id OR title IS NOT excluded.title \
             OR mime IS NOT excluded.mime OR size IS NOT excluded.size \
             OR url IS NOT excluded.url OR deleted_at IS NOT NULL",
        )
        .bind(&self.person)
        .bind(new_id())
        .bind(row.item_id)
        .bind(row.title)
        .bind(row.mime)
        .bind(row.size)
        .bind(row.url)
        .bind(row.clickup_id)
        .bind(row.created_at)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn comment(&self, row: &CommentRow<'_>) -> sqlx::Result<String> {
        sqlx::query(
            "INSERT INTO comments (person_id, id, item_id, parent_comment_id, author, text, rich, \
             resolved, clickup_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET item_id = excluded.item_id, \
             parent_comment_id = excluded.parent_comment_id, author = excluded.author, \
             text = excluded.text, rich = excluded.rich, resolved = excluded.resolved, \
             updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE item_id IS NOT excluded.item_id \
             OR parent_comment_id IS NOT excluded.parent_comment_id \
             OR author IS NOT excluded.author OR text IS NOT excluded.text \
             OR rich IS NOT excluded.rich OR resolved IS NOT excluded.resolved \
             OR deleted_at IS NOT NULL",
        )
        .bind(&self.person)
        .bind(new_id())
        .bind(row.item_id)
        .bind(row.parent_comment_id)
        .bind(row.author)
        .bind(row.text)
        .bind(row.rich.map(Value::to_string))
        .bind(row.resolved)
        .bind(row.clickup_id)
        .bind(row.created_at)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        self.id_of("comments", row.clickup_id).await
    }

    /// Whether an item with this ClickUp id exists, deleted or not.
    pub async fn item_exists(&self, clickup_id: &str) -> sqlx::Result<bool> {
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM items WHERE person_id = ? AND clickup_id = ?")
                .bind(&self.person)
                .bind(clickup_id)
                .fetch_one(&self.pool)
                .await?;
        Ok(count > 0)
    }

    /// Incremental sync: what to do with a ClickUp task given what Block holds. Newest wins:
    /// only a `date_updated` later than both the last import and the last Block edit counts.
    pub async fn task_gate(
        &self,
        clickup_id: &str,
        date_updated: Option<i64>,
    ) -> sqlx::Result<Gate> {
        let row: Option<(Option<i64>, i64, Option<i64>)> = sqlx::query_as(
            "SELECT deleted_at, updated_at, source_updated_at FROM items \
             WHERE person_id = ? AND clickup_id = ?",
        )
        .bind(&self.person)
        .bind(clickup_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(match (row, date_updated) {
            (None, _) => Gate::Insert,
            (Some((Some(_), _, _)), _) | (Some(_), None) => Gate::Skip,
            (Some((None, updated, source)), Some(date)) => {
                if date > updated && date > source.unwrap_or(0) {
                    Gate::Update
                } else {
                    Gate::Skip
                }
            }
        })
    }

    /// Incremental sync: the same for a time entry, comparing ClickUp's `at` with `updated_at`.
    /// A running entry is skipped when another live entry is already running in Block.
    pub async fn entry_gate(
        &self,
        clickup_id: &str,
        changed_at: Option<i64>,
        running: bool,
    ) -> sqlx::Result<Gate> {
        let row: Option<(Option<i64>, i64)> = sqlx::query_as(
            "SELECT deleted_at, updated_at FROM time_entries \
             WHERE person_id = ? AND clickup_id = ?",
        )
        .bind(&self.person)
        .bind(clickup_id)
        .fetch_optional(&self.pool)
        .await?;
        let gate = match (row, changed_at) {
            (None, _) => Gate::Insert,
            (Some((Some(_), _)), _) | (Some(_), None) => Gate::Skip,
            (Some((None, updated)), Some(at)) if at > updated => Gate::Update,
            _ => Gate::Skip,
        };
        if gate != Gate::Skip && running {
            let others: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM time_entries \
                 WHERE person_id = ? AND end_at IS NULL AND deleted_at IS NULL \
                 AND (clickup_id IS NULL OR clickup_id != ?)",
            )
            .bind(&self.person)
            .bind(clickup_id)
            .fetch_one(&self.pool)
            .await?;
            if others > 0 {
                return Ok(Gate::Skip);
            }
        }
        Ok(gate)
    }

    /// Incremental sync: ClickUp and Block each make the next task of a repeating one, so the
    /// same occurrence can arrive twice. Block's copy (its id is derived from the series, a
    /// version 5 UUID) takes over the ClickUp id, and ClickUp's content if that is newer; the
    /// other row goes. A series whose task ClickUp finished moves on to its next open task.
    pub async fn unite_repeats(&self) -> sqlx::Result<()> {
        let mut tx = self.pool.begin().await?;
        let pairs: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT s.id, c.id, c.clickup_id FROM items s JOIN items c \
             ON c.person_id = s.person_id AND c.container_id = s.container_id \
             AND c.name = s.name AND c.parent_item_id IS s.parent_item_id \
             WHERE s.person_id = ? AND s.clickup_id IS NULL \
             AND substr(s.id, 15, 1) = '5' AND s.deleted_at IS NULL \
             AND c.clickup_id IS NOT NULL AND c.deleted_at IS NULL \
             AND abs(coalesce(s.start_at, s.due_at) - coalesce(c.start_at, c.due_at)) < 43200000 \
             ORDER BY abs(coalesce(s.start_at, s.due_at) - coalesce(c.start_at, c.due_at))",
        )
        .bind(&self.person)
        .fetch_all(&mut *tx)
        .await?;
        let mut used = std::collections::HashSet::new();
        for (kept, extra, clickup_id) in pairs {
            if used.contains(&kept) || used.contains(&extra) {
                continue;
            }
            sqlx::query(
                "UPDATE items SET (status, source_status, start_at, due_at, start_has_time, \
                 due_has_time, closed_at, done_at, updated_at) = \
                 (SELECT status, source_status, start_at, due_at, start_has_time, due_has_time, \
                  closed_at, done_at, ?3 FROM items WHERE person_id = ?4 AND id = ?2) \
                 WHERE person_id = ?4 AND id = ?1 AND updated_at < \
                 (SELECT source_updated_at FROM items WHERE person_id = ?4 AND id = ?2)",
            )
            .bind(&kept)
            .bind(&extra)
            .bind(self.now_ms)
            .bind(&self.person)
            .execute(&mut *tx)
            .await?;
            for table in ["time_entries", "comments", "attachments", "checklists"] {
                sqlx::query(sqlx::AssertSqlSafe(format!(
                    "UPDATE {table} SET item_id = ?1, updated_at = ?3 \
                     WHERE person_id = ?4 AND item_id = ?2"
                )))
                .bind(&kept)
                .bind(&extra)
                .bind(self.now_ms)
                .bind(&self.person)
                .execute(&mut *tx)
                .await?;
            }
            sqlx::query(
                "UPDATE items SET clickup_id = NULL, deleted_at = ?2, updated_at = ?2 \
                 WHERE person_id = ?3 AND id = ?1",
            )
            .bind(&extra)
            .bind(self.now_ms)
            .bind(&self.person)
            .execute(&mut *tx)
            .await?;
            sqlx::query("UPDATE items SET clickup_id = ?2 WHERE person_id = ?3 AND id = ?1")
                .bind(&kept)
                .bind(&clickup_id)
                .bind(&self.person)
                .execute(&mut *tx)
                .await?;
            used.insert(kept);
            used.insert(extra);
        }
        sqlx::query(
            "UPDATE recurrences SET updated_at = ?1, item_id = \
             (SELECT n.id FROM items n JOIN items h \
              ON h.person_id = n.person_id AND h.id = recurrences.item_id \
              WHERE n.person_id = recurrences.person_id \
              AND n.container_id = h.container_id AND n.name = h.name \
              AND n.parent_item_id IS h.parent_item_id AND n.deleted_at IS NULL \
              AND n.clickup_id IS NOT NULL AND n.status NOT IN ('complete', 'cancelled') \
              AND coalesce(n.start_at, n.due_at) > coalesce(h.start_at, h.due_at) \
              ORDER BY coalesce(n.start_at, n.due_at) LIMIT 1) \
             WHERE person_id = ?2 AND deleted_at IS NULL AND EXISTS \
             (SELECT 1 FROM items n JOIN items h \
              ON h.person_id = n.person_id AND h.id = recurrences.item_id \
              WHERE n.person_id = recurrences.person_id \
              AND h.status IN ('complete', 'cancelled') AND n.container_id = h.container_id \
              AND n.name = h.name AND n.parent_item_id IS h.parent_item_id \
              AND n.deleted_at IS NULL AND n.clickup_id IS NOT NULL \
              AND n.status NOT IN ('complete', 'cancelled') \
              AND coalesce(n.start_at, n.due_at) > coalesce(h.start_at, h.due_at))",
        )
        .bind(self.now_ms)
        .bind(&self.person)
        .execute(&mut *tx)
        .await?;
        tx.commit().await
    }

    /// Adds a field location if missing; an existing or removed one is left as it is.
    pub async fn add_field_location(
        &self,
        field_clickup_id: &str,
        container_clickup_id: &str,
    ) -> sqlx::Result<()> {
        sqlx::query(
            "INSERT INTO field_locations \
             (person_id, field_def_id, container_id, created_at, updated_at) \
             SELECT ?4, f.id, c.id, ?3, ?3 FROM field_defs f, containers c \
             WHERE f.person_id = ?4 AND c.person_id = ?4 \
             AND f.clickup_id = ?1 AND c.clickup_id = ?2 ON CONFLICT DO NOTHING",
        )
        .bind(field_clickup_id)
        .bind(container_clickup_id)
        .bind(self.now_ms)
        .bind(&self.person)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn time_entry(&self, row: &EntryRow<'_>) -> sqlx::Result<String> {
        sqlx::query(
            "INSERT INTO time_entries (person_id, id, item_id, start_at, end_at, duration_ms, \
             description, billable, source, source_task_id, source_task_name, clickup_id, \
             created_at, updated_at) \
             VALUES (?1, ?2, (SELECT id FROM items WHERE person_id = ?1 AND clickup_id = ?3), \
             ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14) \
             ON CONFLICT (clickup_id) DO UPDATE SET item_id = excluded.item_id, \
             start_at = excluded.start_at, end_at = excluded.end_at, \
             duration_ms = excluded.duration_ms, description = excluded.description, \
             billable = excluded.billable, source = excluded.source, \
             source_task_id = excluded.source_task_id, \
             source_task_name = excluded.source_task_name, \
             updated_at = excluded.updated_at, deleted_at = NULL \
             WHERE item_id IS NOT excluded.item_id OR start_at IS NOT excluded.start_at \
             OR end_at IS NOT excluded.end_at OR duration_ms IS NOT excluded.duration_ms \
             OR description IS NOT excluded.description OR billable IS NOT excluded.billable \
             OR source IS NOT excluded.source \
             OR source_task_id IS NOT excluded.source_task_id \
             OR source_task_name IS NOT excluded.source_task_name OR deleted_at IS NOT NULL",
        )
        .bind(&self.person)
        .bind(new_id())
        .bind(row.task_clickup_id)
        .bind(row.start_at)
        .bind(row.end_at)
        .bind(row.duration_ms)
        .bind(row.description)
        .bind(row.billable)
        .bind(row.source)
        .bind(row.source_task_id)
        .bind(row.source_task_name)
        .bind(row.clickup_id)
        .bind(row.created_at)
        .bind(self.now_ms)
        .execute(&self.pool)
        .await?;
        self.id_of("time_entries", row.clickup_id).await
    }
}
