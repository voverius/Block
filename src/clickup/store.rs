//! SQL writes for the importer. Every entity is an upsert on `clickup_id`, so re-runs refresh
//! rows in place and keep their Block ids.

use serde_json::Value;
use sqlx::SqlitePool;
use uuid::Uuid;

pub fn new_id() -> String {
    Uuid::now_v7().to_string()
}

pub struct Store {
    pub pool: SqlitePool,
    pub now_ms: i64,
}

pub struct ContainerRow<'a> {
    pub clickup_id: &'a str,
    pub name: &'a str,
    pub color: Option<&'a str>,
    pub position: f64,
    pub archived: bool,
    pub source_kind: &'a str,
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
        sqlx::query_scalar(
            "INSERT INTO containers \
             (id, name, color, position, archived, source_kind, clickup_id, created_at, \
              updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET \
             name = excluded.name, color = excluded.color, position = excluded.position, \
             archived = excluded.archived, source_kind = excluded.source_kind, \
             updated_at = excluded.updated_at, deleted_at = NULL \
             RETURNING id",
        )
        .bind(new_id())
        .bind(row.name)
        .bind(row.color)
        .bind(row.position)
        .bind(row.archived)
        .bind(row.source_kind)
        .bind(row.clickup_id)
        .bind(self.now_ms)
        .bind(self.now_ms)
        .fetch_one(&self.pool)
        .await
    }

    pub async fn link_container_parent(&self, child: &str, parent: &str) -> sqlx::Result<()> {
        sqlx::query(
            "UPDATE containers SET parent_id = (SELECT id FROM containers WHERE clickup_id = ?) \
             WHERE clickup_id = ?",
        )
        .bind(parent)
        .bind(child)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn item(&self, row: &ItemRow<'_>) -> sqlx::Result<String> {
        sqlx::query_scalar(
            "INSERT INTO items \
             (id, container_id, name, description, description_md, status, source_status, \
              start_at, due_at, time_estimate_ms, position, archived, closed_at, done_at, \
              clickup_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET \
             container_id = excluded.container_id, name = excluded.name, \
             description = excluded.description, description_md = excluded.description_md, \
             status = excluded.status, source_status = excluded.source_status, \
             start_at = excluded.start_at, due_at = excluded.due_at, \
             time_estimate_ms = excluded.time_estimate_ms, position = excluded.position, \
             archived = excluded.archived, closed_at = excluded.closed_at, \
             done_at = excluded.done_at, updated_at = excluded.updated_at, deleted_at = NULL \
             RETURNING id",
        )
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
        .bind(row.clickup_id)
        .bind(row.created_at)
        .bind(self.now_ms)
        .fetch_one(&self.pool)
        .await
    }

    pub async fn link_item_parent(&self, child: &str, parent: &str) -> sqlx::Result<()> {
        sqlx::query(
            "UPDATE items SET parent_item_id = (SELECT id FROM items WHERE clickup_id = ?) \
             WHERE clickup_id = ?",
        )
        .bind(parent)
        .bind(child)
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
        sqlx::query_scalar(
            "INSERT INTO tags (id, name, color_fg, color_bg, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?) \
             ON CONFLICT (name) DO UPDATE SET color_fg = excluded.color_fg, \
             color_bg = excluded.color_bg, updated_at = excluded.updated_at, deleted_at = NULL \
             RETURNING id",
        )
        .bind(new_id())
        .bind(name)
        .bind(fg)
        .bind(bg)
        .bind(self.now_ms)
        .bind(self.now_ms)
        .fetch_one(&self.pool)
        .await
    }

    /// Makes the item's tags exactly `tag_ids`.
    pub async fn replace_item_tags(&self, item_id: &str, tag_ids: &[String]) -> sqlx::Result<()> {
        sqlx::query("DELETE FROM item_tags WHERE item_id = ?")
            .bind(item_id)
            .execute(&self.pool)
            .await?;
        for tag_id in tag_ids {
            sqlx::query("INSERT OR IGNORE INTO item_tags (item_id, tag_id) VALUES (?, ?)")
                .bind(item_id)
                .bind(tag_id)
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }

    /// Makes the entry's tags exactly `tag_ids`.
    pub async fn replace_entry_tags(&self, entry_id: &str, tags: &[String]) -> sqlx::Result<()> {
        sqlx::query("DELETE FROM time_entry_tags WHERE time_entry_id = ?")
            .bind(entry_id)
            .execute(&self.pool)
            .await?;
        for tag_id in tags {
            sqlx::query(
                "INSERT OR IGNORE INTO time_entry_tags (time_entry_id, tag_id) VALUES (?, ?)",
            )
            .bind(entry_id)
            .bind(tag_id)
            .execute(&self.pool)
            .await?;
        }
        Ok(())
    }

    /// `authoritative` overwrites name, type and config; otherwise an existing row is kept.
    pub async fn field_def(
        &self,
        clickup_id: &str,
        name: &str,
        kind: &str,
        config: Option<&Value>,
        authoritative: bool,
    ) -> sqlx::Result<String> {
        let conflict = if authoritative {
            "DO UPDATE SET name = excluded.name, type = excluded.type, config = excluded.config, \
             updated_at = excluded.updated_at, deleted_at = NULL"
        } else {
            "DO UPDATE SET clickup_id = clickup_id"
        };
        sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "INSERT INTO field_defs (id, name, type, config, clickup_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (clickup_id) {conflict} RETURNING id"
        )))
        .bind(new_id())
        .bind(name)
        .bind(kind)
        .bind(config.map(Value::to_string))
        .bind(clickup_id)
        .bind(self.now_ms)
        .bind(self.now_ms)
        .fetch_one(&self.pool)
        .await
    }

    /// Makes the item's custom field values exactly `values` (raw JSON per field def id).
    pub async fn replace_field_values(
        &self,
        item_id: &str,
        values: &[(String, Value)],
    ) -> sqlx::Result<()> {
        sqlx::query("DELETE FROM field_values WHERE item_id = ?")
            .bind(item_id)
            .execute(&self.pool)
            .await?;
        for (field_def_id, value) in values {
            sqlx::query(
                "INSERT INTO field_values (item_id, field_def_id, value, created_at, updated_at) \
                 VALUES (?, ?, ?, ?, ?)",
            )
            .bind(item_id)
            .bind(field_def_id)
            .bind(value.to_string())
            .bind(self.now_ms)
            .bind(self.now_ms)
            .execute(&self.pool)
            .await?;
        }
        Ok(())
    }

    pub async fn checklist(
        &self,
        clickup_id: &str,
        item_id: &str,
        name: &str,
        position: f64,
    ) -> sqlx::Result<String> {
        sqlx::query_scalar(
            "INSERT INTO checklists \
             (id, item_id, name, position, clickup_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET item_id = excluded.item_id, \
             name = excluded.name, position = excluded.position, \
             updated_at = excluded.updated_at, deleted_at = NULL RETURNING id",
        )
        .bind(new_id())
        .bind(item_id)
        .bind(name)
        .bind(position)
        .bind(clickup_id)
        .bind(self.now_ms)
        .bind(self.now_ms)
        .fetch_one(&self.pool)
        .await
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
             (id, checklist_id, name, resolved, position, clickup_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET checklist_id = excluded.checklist_id, \
             name = excluded.name, resolved = excluded.resolved, position = excluded.position, \
             updated_at = excluded.updated_at, deleted_at = NULL",
        )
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
             (SELECT id FROM checklist_items WHERE clickup_id = ?) WHERE clickup_id = ?",
        )
        .bind(parent)
        .bind(child)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn attachment(&self, row: &AttachmentRow<'_>) -> sqlx::Result<()> {
        sqlx::query(
            "INSERT INTO attachments \
             (id, item_id, title, mime, size, url, clickup_id, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET item_id = excluded.item_id, \
             title = excluded.title, mime = excluded.mime, size = excluded.size, \
             url = excluded.url, updated_at = excluded.updated_at, deleted_at = NULL",
        )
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
        sqlx::query_scalar(
            "INSERT INTO comments (id, item_id, parent_comment_id, author, text, rich, resolved, \
             clickup_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET item_id = excluded.item_id, \
             parent_comment_id = excluded.parent_comment_id, author = excluded.author, \
             text = excluded.text, rich = excluded.rich, resolved = excluded.resolved, \
             updated_at = excluded.updated_at, deleted_at = NULL RETURNING id",
        )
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
        .fetch_one(&self.pool)
        .await
    }

    pub async fn time_entry(&self, row: &EntryRow<'_>) -> sqlx::Result<String> {
        sqlx::query_scalar(
            "INSERT INTO time_entries (id, item_id, start_at, end_at, duration_ms, description, \
             billable, source, clickup_id, created_at, updated_at) \
             VALUES (?, (SELECT id FROM items WHERE clickup_id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (clickup_id) DO UPDATE SET item_id = excluded.item_id, \
             start_at = excluded.start_at, end_at = excluded.end_at, \
             duration_ms = excluded.duration_ms, description = excluded.description, \
             billable = excluded.billable, source = excluded.source, \
             updated_at = excluded.updated_at, deleted_at = NULL RETURNING id",
        )
        .bind(new_id())
        .bind(row.task_clickup_id)
        .bind(row.start_at)
        .bind(row.end_at)
        .bind(row.duration_ms)
        .bind(row.description)
        .bind(row.billable)
        .bind(row.source)
        .bind(row.clickup_id)
        .bind(row.created_at)
        .bind(self.now_ms)
        .fetch_one(&self.pool)
        .await
    }
}
