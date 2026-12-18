use std::collections::{BTreeMap, HashSet};

use anyhow::{Context, bail};
use serde_json::Value;
use sqlx::SqlitePool;

use super::client::Client;
use super::parse;
use super::store::{AttachmentRow, CommentRow, ContainerRow, EntryRow, ItemRow, Store};

#[derive(Debug, Clone)]
pub struct ImportOptions {
    /// Workspace id; required when the token sees several.
    pub team: Option<String>,
    /// Earliest time entry to fetch (ms). Defaults to the earliest task creation, else 2018-01-01.
    pub since: Option<i64>,
    /// Injected clock (ms) so runs are reproducible.
    pub now_ms: i64,
}

/// Row counts per Block table after the import.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Summary {
    pub counts: BTreeMap<String, i64>,
}

const CHUNK_MS: i64 = 30 * 86_400_000;
const DEFAULT_SINCE: &str = "2018-01-01";

const TABLES: [&str; 13] = [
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
];

pub async fn run(
    client: &Client,
    pool: &SqlitePool,
    options: &ImportOptions,
) -> anyhow::Result<Summary> {
    let store = Store {
        pool: pool.clone(),
        now_ms: options.now_ms,
    };
    let mut importer = Importer {
        client,
        store,
        lists: Vec::new(),
        seen_tasks: HashSet::new(),
        task_parents: Vec::new(),
        earliest_created: None,
    };
    let team = importer.team(options).await?;
    importer.hierarchy(&team).await?;
    importer.field_defs().await?;
    importer.tasks().await?;
    importer.time_entries(&team, options).await?;
    importer.summary().await
}

struct Importer<'a> {
    client: &'a Client,
    store: Store,
    /// (ClickUp list id, Block container id) for every imported list.
    lists: Vec<(String, String)>,
    seen_tasks: HashSet<String>,
    /// (task, parent task) ClickUp ids, linked once every task is stored.
    task_parents: Vec<(String, String)>,
    earliest_created: Option<i64>,
}

/// One object of a listing, with whether it came from the `archived=true` call.
struct Listed {
    object: Value,
    fetched_archived: bool,
}

impl Importer<'_> {
    async fn team(&self, options: &ImportOptions) -> anyhow::Result<String> {
        let body = self.client.get("/v2/team", &[]).await?;
        let teams = array(&body, "teams");
        match (&options.team, teams.as_slice()) {
            (Some(wanted), _) => {
                if !teams
                    .iter()
                    .any(|team| parse::id(team.get("id")).as_deref() == Some(wanted))
                {
                    bail!("workspace {wanted} is not visible to this token");
                }
                Ok(wanted.clone())
            }
            (None, [only]) => parse::id(only.get("id")).context("workspace without id"),
            (None, []) => bail!("the token sees no workspace"),
            (None, many) => bail!(
                "the token sees {} workspaces, choose one with --team",
                many.len()
            ),
        }
    }

    /// Lists an endpoint with `archived=false` and `archived=true`, deduplicated by id.
    async fn listing(&self, url: &str, key: &str) -> anyhow::Result<Vec<Listed>> {
        let mut seen = HashSet::new();
        let mut found = Vec::new();
        for archived in [false, true] {
            let body = self
                .client
                .get(url, &[("archived", archived.to_string())])
                .await?;
            for object in array(&body, key) {
                let Some(id) = parse::id(object.get("id")) else {
                    continue;
                };
                if seen.insert(id) {
                    found.push(Listed {
                        object,
                        fetched_archived: archived,
                    });
                }
            }
        }
        Ok(found)
    }

    async fn hierarchy(&mut self, team: &str) -> anyhow::Result<()> {
        let mut parents: Vec<(String, String)> = Vec::new();
        for space in self
            .listing(&format!("/v2/team/{team}/space"), "spaces")
            .await?
        {
            let space_id = self.container(&space, "space", "space").await?;
            let mut folder_ids = Vec::new();
            let folders = self
                .listing(&format!("/v2/space/{space_id}/folder"), "folders")
                .await?;
            for folder in folders {
                let folder_id = self.container(&folder, "folder", "folder").await?;
                let parent =
                    parse::id(folder.object.get("parent_folder")).unwrap_or(space_id.clone());
                parents.push((folder_id.clone(), parent));
                folder_ids.push(folder_id);
            }
            for folder_id in &folder_ids {
                let lists = self
                    .listing(&format!("/v2/folder/{folder_id}/list"), "lists")
                    .await?;
                for list in lists {
                    let list_id = self.container(&list, "list", "list").await?;
                    parents.push((list_id, folder_id.clone()));
                }
            }
            let lists = self
                .listing(&format!("/v2/space/{space_id}/list"), "lists")
                .await?;
            for list in lists {
                let list_id = self.container(&list, "list", "list").await?;
                parents.push((list_id, space_id.clone()));
            }
        }
        for (child, parent) in parents {
            self.store.link_container_parent(&child, &parent).await?;
        }
        tracing::info!(lists = self.lists.len(), "hierarchy imported");
        Ok(())
    }

    /// Stores the raw payload and the container row, returning the ClickUp id.
    async fn container(
        &mut self,
        listed: &Listed,
        raw_kind: &str,
        source_kind: &str,
    ) -> anyhow::Result<String> {
        let object = &listed.object;
        let clickup_id = parse::id(object.get("id")).context("object without id")?;
        self.store.raw(raw_kind, &clickup_id, object).await?;
        let archived = listed.fetched_archived
            || object
                .get("archived")
                .and_then(Value::as_bool)
                .unwrap_or(false);
        let block_id = self
            .store
            .container(&ContainerRow {
                clickup_id: &clickup_id,
                name: object
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("(unnamed)"),
                color: object.get("color").and_then(Value::as_str),
                position: parse::float(object.get("orderindex")).unwrap_or(0.0),
                archived,
                source_kind,
            })
            .await?;
        if source_kind == "list" {
            self.lists.push((clickup_id.clone(), block_id));
        }
        Ok(clickup_id)
    }

    async fn tasks(&mut self) -> anyhow::Result<()> {
        for (list, container_id) in self.lists.clone() {
            for archived in [false, true] {
                let mut page = 0;
                loop {
                    let query = [
                        ("archived", archived.to_string()),
                        ("include_closed", "true".to_string()),
                        ("subtasks", "true".to_string()),
                        ("include_markdown_description", "true".to_string()),
                        ("page", page.to_string()),
                    ];
                    let body = self
                        .client
                        .get(&format!("/v2/list/{list}/task"), &query)
                        .await?;
                    let tasks = array(&body, "tasks");
                    tracing::info!(list, archived, page, tasks = tasks.len(), "task page");
                    for task in &tasks {
                        self.task(task, &container_id, archived).await?;
                    }
                    let last = body.get("last_page").and_then(Value::as_bool);
                    if last.unwrap_or(tasks.is_empty()) {
                        break;
                    }
                    page += 1;
                }
            }
        }
        for (child, parent) in std::mem::take(&mut self.task_parents) {
            self.store.link_item_parent(&child, &parent).await?;
        }
        tracing::info!(tasks = self.seen_tasks.len(), "tasks imported");
        Ok(())
    }

    async fn task(
        &mut self,
        task: &Value,
        container_id: &str,
        fetched_archived: bool,
    ) -> anyhow::Result<()> {
        let Some(clickup_id) = parse::id(task.get("id")) else {
            return Ok(());
        };
        if !self.seen_tasks.insert(clickup_id.clone()) {
            return Ok(());
        }
        self.store.raw("task", &clickup_id, task).await?;
        let status = task.get("status");
        let status_name = status
            .and_then(|value| value.get("status"))
            .and_then(Value::as_str);
        let status_type = status
            .and_then(|value| value.get("type"))
            .and_then(Value::as_str);
        let created = parse::timestamp(task.get("date_created"));
        if let Some(created) = created {
            self.earliest_created = Some(
                self.earliest_created
                    .map_or(created, |old| old.min(created)),
            );
        }
        let item_id = self
            .store
            .item(&ItemRow {
                clickup_id: &clickup_id,
                container_id,
                name: task
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("(unnamed)"),
                description: task
                    .get("text_content")
                    .or_else(|| task.get("description"))
                    .and_then(Value::as_str),
                description_md: task.get("markdown_description").and_then(Value::as_str),
                status: parse::map_status(status_name.unwrap_or(""), status_type.unwrap_or("")),
                source_status: status_name,
                start_at: parse::timestamp(task.get("start_date")),
                due_at: parse::timestamp(task.get("due_date")),
                time_estimate_ms: parse::int(task.get("time_estimate")),
                position: parse::float(task.get("orderindex")).unwrap_or(0.0),
                archived: fetched_archived
                    || task
                        .get("archived")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                closed_at: parse::timestamp(task.get("date_closed")),
                done_at: parse::timestamp(task.get("date_done")),
                created_at: created.unwrap_or(self.store.now_ms),
            })
            .await?;
        self.tags(task, &item_id).await?;
        self.checklists(task, &item_id).await?;
        self.field_values(task, &item_id).await?;
        self.attachments(&clickup_id, &item_id).await?;
        self.comments(&clickup_id, &item_id).await?;
        if let Some(parent) = parse::id(task.get("parent")) {
            self.task_parents.push((clickup_id, parent));
        }
        Ok(())
    }

    async fn attachments(&self, task_id: &str, item_id: &str) -> anyhow::Result<()> {
        let detail = self.client.get(&format!("/v2/task/{task_id}"), &[]).await?;
        self.store.raw("task_detail", task_id, &detail).await?;
        for attachment in array(&detail, "attachments") {
            let Some(clickup_id) = parse::id(attachment.get("id")) else {
                continue;
            };
            self.store
                .raw("attachment", &clickup_id, &attachment)
                .await?;
            let text = |key: &str| attachment.get(key).and_then(Value::as_str);
            self.store
                .attachment(&AttachmentRow {
                    clickup_id: &clickup_id,
                    item_id,
                    title: text("title"),
                    mime: text("mimetype").or(text("mime")).or(text("extension")),
                    size: parse::int(attachment.get("size")),
                    url: text("url"),
                    created_at: parse::timestamp(attachment.get("date"))
                        .unwrap_or(self.store.now_ms),
                })
                .await?;
        }
        Ok(())
    }

    /// Pages through the task's comments (newest first, cursor from the last comment seen).
    async fn comments(&self, task_id: &str, item_id: &str) -> anyhow::Result<()> {
        let url = format!("/v2/task/{task_id}/comment");
        let mut seen = HashSet::new();
        let mut query: Vec<(&str, String)> = Vec::new();
        loop {
            let body = self.client.get(&url, &query).await?;
            let page = array(&body, "comments");
            let mut fresh = false;
            for comment in &page {
                let Some(clickup_id) = parse::id(comment.get("id")) else {
                    continue;
                };
                fresh |= seen.insert(clickup_id.clone());
                let comment_id = self.comment(comment, &clickup_id, item_id, None).await?;
                if parse::int(comment.get("reply_count")).unwrap_or(0) > 0 {
                    let replies = self
                        .client
                        .get(&format!("/v2/comment/{clickup_id}/reply"), &[])
                        .await?;
                    for reply in array(&replies, "comments") {
                        let Some(reply_id) = parse::id(reply.get("id")) else {
                            continue;
                        };
                        self.comment(&reply, &reply_id, item_id, Some(&comment_id))
                            .await?;
                    }
                }
            }
            let Some(last) = page.last().filter(|_| fresh) else {
                return Ok(());
            };
            let (Some(date), Some(id)) = (parse::int(last.get("date")), parse::id(last.get("id")))
            else {
                return Ok(());
            };
            query = vec![("start", date.to_string()), ("start_id", id)];
        }
    }

    async fn comment(
        &self,
        comment: &Value,
        clickup_id: &str,
        item_id: &str,
        parent: Option<&str>,
    ) -> anyhow::Result<String> {
        self.store.raw("comment", clickup_id, comment).await?;
        let author = comment
            .get("user")
            .and_then(|user| user.get("username"))
            .and_then(Value::as_str);
        Ok(self
            .store
            .comment(&CommentRow {
                clickup_id,
                item_id,
                parent_comment_id: parent,
                author,
                text: comment
                    .get("comment_text")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
                rich: comment.get("comment").filter(|rich| !rich.is_null()),
                resolved: comment
                    .get("resolved")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                created_at: parse::timestamp(comment.get("date")).unwrap_or(self.store.now_ms),
            })
            .await?)
    }

    async fn tags(&self, task: &Value, item_id: &str) -> anyhow::Result<()> {
        let tag_ids = self.tag_ids(task).await?;
        self.store.replace_item_tags(item_id, &tag_ids).await?;
        Ok(())
    }

    /// Upserts the `tags` array of a task or time entry and returns the Block tag ids.
    async fn tag_ids(&self, owner: &Value) -> anyhow::Result<Vec<String>> {
        let mut tag_ids = Vec::new();
        for tag in array(owner, "tags") {
            if let Some(name) = tag.get("name").and_then(Value::as_str) {
                let foreground = tag.get("tag_fg").and_then(Value::as_str);
                let background = tag.get("tag_bg").and_then(Value::as_str);
                tag_ids.push(self.store.tag(name, foreground, background).await?);
            }
        }
        Ok(tag_ids)
    }

    async fn checklists(&self, task: &Value, item_id: &str) -> anyhow::Result<()> {
        let mut kept = Vec::new();
        for checklist in array(task, "checklists") {
            let Some(clickup_id) = parse::id(checklist.get("id")) else {
                continue;
            };
            let checklist_id = self
                .store
                .checklist(
                    &clickup_id,
                    item_id,
                    checklist.get("name").and_then(Value::as_str).unwrap_or(""),
                    parse::float(checklist.get("orderindex")).unwrap_or(0.0),
                )
                .await?;
            let mut flat = Vec::new();
            flatten_checklist_items(&array(&checklist, "items"), None, &mut flat);
            for entry in &flat {
                self.store
                    .checklist_item(
                        &entry.clickup_id,
                        &checklist_id,
                        &entry.name,
                        entry.resolved,
                        entry.position,
                    )
                    .await?;
            }
            for entry in &flat {
                if let Some(parent) = &entry.parent {
                    self.store
                        .link_checklist_item_parent(&entry.clickup_id, parent)
                        .await?;
                }
            }
            let item_ids: Vec<String> = flat.iter().map(|entry| entry.clickup_id.clone()).collect();
            self.store
                .retain_checklist_items(&checklist_id, &item_ids)
                .await?;
            kept.push(clickup_id);
        }
        if task.get("checklists").is_some_and(Value::is_array) {
            self.store.retain_checklists(item_id, &kept).await?;
        }
        Ok(())
    }

    /// Definitions from `/v2/list/{id}/field` are authoritative.
    async fn field_defs(&self) -> anyhow::Result<()> {
        for (list, _) in &self.lists {
            let body = self
                .client
                .get(&format!("/v2/list/{list}/field"), &[])
                .await?;
            for field in array(&body, "fields") {
                self.field_def(&field, true).await?;
            }
        }
        Ok(())
    }

    async fn field_def(
        &self,
        field: &Value,
        authoritative: bool,
    ) -> anyhow::Result<Option<String>> {
        let Some(clickup_id) = parse::id(field.get("id")) else {
            return Ok(None);
        };
        self.store.raw("field", &clickup_id, field).await?;
        let def_id = self
            .store
            .field_def(
                &clickup_id,
                field.get("name").and_then(Value::as_str).unwrap_or(""),
                field
                    .get("type")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown"),
                field.get("type_config").filter(|config| !config.is_null()),
                authoritative,
            )
            .await?;
        Ok(Some(def_id))
    }

    /// Definitions found in task payloads only fill gaps, and values are stored as returned.
    async fn field_values(&self, task: &Value, item_id: &str) -> anyhow::Result<()> {
        let mut values = Vec::new();
        for field in array(task, "custom_fields") {
            let Some(def_id) = self.field_def(&field, false).await? else {
                continue;
            };
            if let Some(value) = field.get("value").filter(|value| !value.is_null()) {
                values.push((def_id, value.clone()));
            }
        }
        self.store.replace_field_values(item_id, &values).await?;
        Ok(())
    }

    /// The authenticated user's entries, in 30-day windows from `since` up to now.
    async fn time_entries(&self, team: &str, options: &ImportOptions) -> anyhow::Result<()> {
        let user = self.client.get("/v2/user", &[]).await?;
        let user_id = parse::id(user.get("user").and_then(|user| user.get("id")))
            .context("/v2/user returned no user id")?;
        let since = options
            .since
            .or(self.earliest_created)
            .or_else(|| parse::parse_date(DEFAULT_SINCE))
            .context("no start date")?;
        let url = format!("/v2/team/{team}/time_entries");
        let mut seen = HashSet::new();
        let mut start = since;
        while start < options.now_ms {
            let end = (start + CHUNK_MS).min(options.now_ms);
            let query = [
                ("start_date", start.to_string()),
                ("end_date", end.to_string()),
                ("assignee", user_id.clone()),
            ];
            let body = self.client.get(&url, &query).await?;
            for entry in array(&body, "data") {
                if let Some(clickup_id) = parse::id(entry.get("id"))
                    && seen.insert(clickup_id.clone())
                {
                    self.time_entry(&entry, &clickup_id).await?;
                }
            }
            tracing::info!(start, end, total = seen.len(), "time entry window");
            start = end;
        }
        Ok(())
    }

    async fn time_entry(&self, entry: &Value, clickup_id: &str) -> anyhow::Result<()> {
        let Some(start_at) = parse::timestamp(entry.get("start")) else {
            tracing::warn!(clickup_id, "time entry without start, skipped");
            return Ok(());
        };
        self.store.raw("time_entry", clickup_id, entry).await?;
        let duration = parse::int(entry.get("duration"));
        let running = duration.is_some_and(|millis| millis < 0);
        let (end_at, duration_ms) = if running {
            (None, None)
        } else {
            let end = parse::timestamp(entry.get("end"));
            let duration = duration.or(end.map(|end| end - start_at));
            (end.or(duration.map(|millis| start_at + millis)), duration)
        };
        let task = match entry.get("task") {
            Some(Value::Object(object)) => parse::id(object.get("id")),
            other => parse::id(other).filter(|id| id != "0"),
        };
        let text = |key: &str| entry.get(key).and_then(Value::as_str);
        let entry_id = self
            .store
            .time_entry(&EntryRow {
                clickup_id,
                task_clickup_id: task.as_deref(),
                start_at,
                end_at,
                duration_ms,
                description: text("description"),
                billable: entry
                    .get("billable")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                source: text("source"),
                created_at: parse::timestamp(entry.get("at")).unwrap_or(self.store.now_ms),
            })
            .await?;
        let tag_ids = self.tag_ids(entry).await?;
        self.store.replace_entry_tags(&entry_id, &tag_ids).await?;
        Ok(())
    }

    async fn summary(&self) -> anyhow::Result<Summary> {
        let mut counts = BTreeMap::new();
        for table in TABLES {
            let count: i64 =
                sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}")))
                    .fetch_one(&self.store.pool)
                    .await?;
            counts.insert(table.to_string(), count);
        }
        for (table, count) in &counts {
            tracing::info!(table, count, "imported");
        }
        Ok(Summary { counts })
    }
}

struct ChecklistEntry {
    clickup_id: String,
    name: String,
    resolved: bool,
    position: f64,
    parent: Option<String>,
}

/// Checklist items arrive flat with a `parent` id and/or nested in `children`; both are walked.
fn flatten_checklist_items(items: &[Value], parent: Option<&str>, out: &mut Vec<ChecklistEntry>) {
    for item in items {
        let Some(clickup_id) = parse::id(item.get("id")) else {
            continue;
        };
        if !out.iter().any(|entry| entry.clickup_id == clickup_id) {
            out.push(ChecklistEntry {
                clickup_id: clickup_id.clone(),
                name: item
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                resolved: item
                    .get("resolved")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                position: parse::float(item.get("orderindex")).unwrap_or(0.0),
                parent: parse::id(item.get("parent")).or(parent.map(str::to_string)),
            });
        }
        flatten_checklist_items(&array(item, "children"), Some(&clickup_id), out);
    }
}

fn array(body: &Value, key: &str) -> Vec<Value> {
    body.get(key)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}
