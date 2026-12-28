use std::collections::{BTreeMap, HashMap, HashSet};

use anyhow::{Context, bail};
use serde_json::Value;
use sqlx::SqlitePool;

use super::client::{ApiError, Client};
use super::parse;
use super::store::{
    AttachmentRow, CommentRow, ContainerRow, EntryRow, Gate, ItemRow, StatusRow, Store, ViewRow,
};

#[derive(Debug, Clone)]
pub struct ImportOptions {
    /// Workspace id; required when the token sees several.
    pub team: Option<String>,
    /// Earliest time entry to fetch (ms). Defaults to 2015-01-01, before ClickUp existed for
    /// this workspace, so entries of deleted tasks are not cut off.
    pub since: Option<i64>,
    /// Only refresh views, reading the hierarchy and field definitions from the database.
    pub views_only: bool,
    /// Injected clock (ms) so runs are reproducible.
    pub now_ms: i64,
}

/// Row counts per Block table after the import.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Summary {
    pub counts: BTreeMap<String, i64>,
}

const CHUNK_MS: i64 = 30 * 86_400_000;
const DEFAULT_SINCE: &str = "2015-01-01";

const TABLES: [&str; 18] = [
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
    "statuses",
    "item_links",
    "field_locations",
    "views",
    "expenses",
    "clickup_raw",
];

pub async fn run(
    client: &Client,
    pool: &SqlitePool,
    options: &ImportOptions,
) -> anyhow::Result<Summary> {
    let mut importer = Importer::new(client, pool, options.now_ms, false);
    let team = importer.team(options).await?;
    if options.views_only {
        importer.load_hierarchy().await?;
        importer.views(&team).await?;
        return importer.summary().await;
    }
    importer.hierarchy(&team).await?;
    importer.hidden_lists(&team).await?;
    importer.field_defs(&team).await?;
    importer.views(&team).await?;
    importer.tasks().await?;
    super::budget::import(pool, options.now_ms).await?;
    importer.time_entries(&team, options).await?;
    importer.history(&team).await?;
    importer.summary().await
}

/// What an incremental sync wrote.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct SyncStats {
    pub tasks_added: usize,
    pub tasks_updated: usize,
    pub entries_added: usize,
    pub entries_updated: usize,
}

/// A day, the overlap kept below the newest task already stored.
const DAY_MS: i64 = 86_400_000;

/// Incremental "sync latest" from ClickUp, for a database the owner also edits in Block.
///
/// Newest wins per task: one Block lacks is inserted; one it has is updated, with its tags,
/// checklists, custom fields, comments and attachments, only when ClickUp's `date_updated` is
/// later than both `items.source_updated_at` and `items.updated_at` (a Block edit bumps it).
/// A task deleted in Block stays deleted. Otherwise the task and its children are not touched,
/// and no detail call is made for it. Time entries follow the same rule with ClickUp's `at`
/// against `time_entries.updated_at`, from 30 days before the newest imported entry up to
/// now; a running ClickUp timer never becomes a second running entry. Containers, statuses,
/// field definitions and tags are only inserted when missing. Views are not synced, and a task
/// deleted in ClickUp is not detected. Tasks come from one paged team query (`date_updated_gt`
/// = newest `source_updated_at` minus a day, zero for an empty database), without walking the
/// hierarchy; a list not stored yet is added with its field locations. Expenses of the
/// budget list are inserted for new tasks only, never changed or removed.
pub async fn sync_latest(
    client: &Client,
    pool: &SqlitePool,
    team: Option<String>,
    now_ms: i64,
) -> anyhow::Result<SyncStats> {
    let mut importer = Importer::new(client, pool, now_ms, true);
    let options = ImportOptions {
        team,
        since: None,
        views_only: false,
        now_ms,
    };
    let team = importer.team(&options).await?;
    importer.load_hierarchy().await?;
    let newest: Option<i64> = sqlx::query_scalar("SELECT MAX(source_updated_at) FROM items")
        .fetch_one(pool)
        .await?;
    let since = newest.map_or(0, |newest| (newest - DAY_MS).max(0));
    importer.latest_tasks(&team, since).await?;
    importer.store.unite_repeats().await?;
    let last_entry: Option<i64> =
        sqlx::query_scalar("SELECT MAX(start_at) FROM time_entries WHERE clickup_id IS NOT NULL")
            .fetch_one(pool)
            .await?;
    let window = ImportOptions {
        since: last_entry
            .map(|last| last - CHUNK_MS)
            .or_else(|| parse::parse_date(DEFAULT_SINCE)),
        ..options
    };
    importer.time_entries(&team, &window).await?;
    if !importer.new_tasks.is_empty() {
        let new: HashSet<String> = importer.new_tasks.iter().cloned().collect();
        super::budget::import_new(pool, now_ms, &new).await?;
    }
    Ok(SyncStats {
        tasks_added: importer.new_tasks.len(),
        tasks_updated: importer.tasks_updated,
        entries_added: importer.entries_added,
        entries_updated: importer.entries_updated,
    })
}

struct Importer<'a> {
    client: &'a Client,
    store: Store,
    /// Incremental sync: gate every task and entry on the newest-wins rule.
    incremental: bool,
    /// ClickUp ids of the tasks inserted by an incremental sync.
    new_tasks: Vec<String>,
    tasks_updated: usize,
    entries_added: usize,
    entries_updated: usize,
    /// (ClickUp list id, Block container id) for every imported list.
    lists: Vec<(String, String)>,
    seen_tasks: HashSet<String>,
    /// (task, parent task) ClickUp ids, linked once every task is stored.
    task_parents: Vec<(String, String)>,
    /// (task, other task, kind) ClickUp ids, stored once every task is known.
    links: Vec<(String, String, &'static str)>,
    /// ClickUp id of every container to its parent's, for the hierarchy and field locations.
    parent_of: HashMap<String, String>,
    spaces: Vec<String>,
    folders: HashSet<String>,
}

/// One object of a listing, with whether it came from the `archived=true` call.
struct Listed {
    object: Value,
    fetched_archived: bool,
}

impl<'a> Importer<'a> {
    fn new(client: &'a Client, pool: &SqlitePool, now_ms: i64, incremental: bool) -> Self {
        Self {
            client,
            store: Store {
                pool: pool.clone(),
                now_ms,
                insert_only: incremental,
            },
            incremental,
            new_tasks: Vec::new(),
            tasks_updated: 0,
            entries_added: 0,
            entries_updated: 0,
            lists: Vec::new(),
            seen_tasks: HashSet::new(),
            task_parents: Vec::new(),
            links: Vec::new(),
            parent_of: HashMap::new(),
            spaces: Vec::new(),
            folders: HashSet::new(),
        }
    }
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

    /// GET that treats "no access" and "not found" as absent, for endpoints that may not apply.
    async fn optional(&self, url: &str, query: &[(&str, String)]) -> anyhow::Result<Option<Value>> {
        match self.client.get(url, query).await {
            Ok(body) => Ok(Some(body)),
            Err(ApiError::Status {
                status: 401 | 403 | 404,
                ..
            }) => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    async fn hierarchy(&mut self, team: &str) -> anyhow::Result<()> {
        let spaces = self
            .listing(&format!("/v2/team/{team}/space"), "spaces")
            .await?;
        for (index, space) in spaces.iter().enumerate() {
            let space_id = self
                .container(space, "space", "space", Some(index as f64))
                .await?;
            self.spaces.push(space_id.clone());
            self.statuses(&space_id, space.object.get("statuses"), true)
                .await?;
            let mut folder_ids = Vec::new();
            let folders = self
                .listing(&format!("/v2/space/{space_id}/folder"), "folders")
                .await?;
            for folder in folders {
                let folder_id = self.container(&folder, "folder", "folder", None).await?;
                let parent =
                    parse::id(folder.object.get("parent_folder")).unwrap_or(space_id.clone());
                self.parent_of.insert(folder_id.clone(), parent);
                self.folders.insert(folder_id.clone());
                self.statuses(&folder_id, folder.object.get("statuses"), true)
                    .await?;
                folder_ids.push(folder_id);
            }
            for folder_id in &folder_ids {
                let lists = self
                    .listing(&format!("/v2/folder/{folder_id}/list"), "lists")
                    .await?;
                for list in lists {
                    self.list(&list, folder_id).await?;
                }
            }
            let lists = self
                .listing(&format!("/v2/space/{space_id}/list"), "lists")
                .await?;
            for list in lists {
                self.list(&list, &space_id).await?;
            }
        }
        self.link_parents().await?;
        tracing::info!(lists = self.lists.len(), "hierarchy imported");
        Ok(())
    }

    async fn link_parents(&self) -> anyhow::Result<()> {
        for (child, parent) in &self.parent_of {
            self.store.link_container_parent(child, parent).await?;
        }
        Ok(())
    }

    /// Stores a list, and the statuses it declares itself (a list with its own statuses only
    /// shows them in its detail).
    async fn list(&mut self, list: &Listed, parent: &str) -> anyhow::Result<()> {
        let list_id = self.container(list, "list", "list", None).await?;
        self.parent_of.insert(list_id.clone(), parent.to_string());
        let own = list
            .object
            .get("override_statuses")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if own && let Some(detail) = self.optional(&format!("/v2/list/{list_id}"), &[]).await? {
            self.store.raw("list_detail", &list_id, &detail).await?;
            self.statuses(&list_id, detail.get("statuses"), true)
                .await?;
        }
        Ok(())
    }

    /// Stores the status definitions of a space, folder or list.
    async fn statuses(
        &self,
        container: &str,
        statuses: Option<&Value>,
        declared: bool,
    ) -> anyhow::Result<()> {
        let Some(statuses) = statuses.and_then(Value::as_array) else {
            return Ok(());
        };
        let container_id = self.store.container_id(container).await?;
        for status in statuses {
            self.status(&container_id, status, declared).await?;
        }
        Ok(())
    }

    async fn status(
        &self,
        container_id: &str,
        status: &Value,
        declared: bool,
    ) -> anyhow::Result<()> {
        let Some(name) = status.get("status").and_then(Value::as_str) else {
            return Ok(());
        };
        let clickup_id = parse::id(status.get("id"));
        self.store
            .status(&StatusRow {
                container_id,
                name,
                color: status.get("color").and_then(Value::as_str),
                kind: status.get("type").and_then(Value::as_str),
                position: parse::float(status.get("orderindex")).unwrap_or(0.0),
                clickup_id: clickup_id.as_deref(),
                declared,
            })
            .await?;
        Ok(())
    }

    /// Lists the API's hierarchy listings hide (lists in hidden folders, mostly in archived
    /// spaces) are found through the tasks they hold: a task query per space names each list.
    async fn hidden_lists(&mut self, team: &str) -> anyhow::Result<()> {
        let mut unknown: Vec<String> = Vec::new();
        for space in self.spaces.clone() {
            for archived in [false, true] {
                let mut page = 0;
                loop {
                    let query = [
                        ("space_ids[]", space.clone()),
                        ("archived", archived.to_string()),
                        ("include_closed", "true".to_string()),
                        ("subtasks", "true".to_string()),
                        ("page", page.to_string()),
                    ];
                    let body = self
                        .client
                        .get(&format!("/v2/team/{team}/task"), &query)
                        .await?;
                    let tasks = array(&body, "tasks");
                    for task in &tasks {
                        let list = parse::id(task.get("list").and_then(|list| list.get("id")));
                        if let Some(list) = list
                            && !unknown.contains(&list)
                        {
                            unknown.push(list);
                        }
                    }
                    let last = body.get("last_page").and_then(Value::as_bool);
                    if last.unwrap_or(tasks.is_empty()) {
                        break;
                    }
                    page += 1;
                }
            }
        }
        for list in unknown {
            self.ensure_list(&list).await?;
        }
        Ok(())
    }

    /// Imports a list (and the hidden folder around it) that the hierarchy walk did not reach.
    /// Returns false when the list cannot be read.
    async fn ensure_list(&mut self, list_id: &str) -> anyhow::Result<bool> {
        if self.lists.iter().any(|(known, _)| known == list_id) {
            return Ok(true);
        }
        let Some(detail) = self.optional(&format!("/v2/list/{list_id}"), &[]).await? else {
            tracing::warn!(list_id, "list is not readable, its tasks are skipped");
            return Ok(false);
        };
        let Some(space) = parse::id(detail.get("space").and_then(|space| space.get("id")))
            .filter(|space| self.spaces.contains(space))
        else {
            tracing::warn!(list_id, "list is in an unknown space, skipped");
            return Ok(false);
        };
        let mut parent = space.clone();
        if let Some(folder) = detail.get("folder").filter(|folder| !folder.is_null())
            && let Some(folder_id) = parse::id(folder.get("id"))
        {
            if !self.folders.contains(&folder_id) {
                let full = self
                    .optional(&format!("/v2/folder/{folder_id}"), &[])
                    .await?
                    .unwrap_or_else(|| folder.clone());
                let listed = Listed {
                    object: full,
                    fetched_archived: false,
                };
                self.container(&listed, "folder", "folder", None).await?;
                self.parent_of.insert(folder_id.clone(), space.clone());
                self.folders.insert(folder_id.clone());
                self.statuses(&folder_id, listed.object.get("statuses"), true)
                    .await?;
            }
            parent = folder_id;
        }
        let listed = Listed {
            object: detail,
            fetched_archived: false,
        };
        self.list(&listed, &parent).await?;
        self.link_parents().await?;
        if self.incremental {
            self.list_fields(list_id).await?;
        }
        tracing::info!(list_id, "list outside the hierarchy listings imported");
        Ok(true)
    }

    /// Stores the raw payload and the container row, returning the ClickUp id. `position`
    /// overrides `orderindex` (spaces have none: the API's order is the workspace order).
    async fn container(
        &mut self,
        listed: &Listed,
        raw_kind: &str,
        source_kind: &str,
        position: Option<f64>,
    ) -> anyhow::Result<String> {
        let object = &listed.object;
        let clickup_id = parse::id(object.get("id")).context("object without id")?;
        self.store.raw(raw_kind, &clickup_id, object).await?;
        let archived = listed.fetched_archived
            || object
                .get("archived")
                .and_then(Value::as_bool)
                .unwrap_or(false);
        // A list's colour is the colour of its `status` label.
        let color = object.get("color").and_then(Value::as_str).or_else(|| {
            object
                .get("status")
                .and_then(|status| status.get("color"))
                .and_then(Value::as_str)
        });
        let block_id = self
            .store
            .container(&ContainerRow {
                clickup_id: &clickup_id,
                name: object
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("(unnamed)"),
                color,
                position: position
                    .or_else(|| parse::float(object.get("orderindex")))
                    .unwrap_or(0.0),
                archived,
                source_kind,
                description: object
                    .get("content")
                    .and_then(Value::as_str)
                    .filter(|text| !text.is_empty()),
                hidden: object
                    .get("hidden")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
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
        self.link_tasks().await?;
        tracing::info!(tasks = self.seen_tasks.len(), "tasks imported");
        Ok(())
    }

    /// Links the parents and the dependencies of the tasks stored in this run.
    async fn link_tasks(&mut self) -> anyhow::Result<()> {
        for (child, parent) in std::mem::take(&mut self.task_parents) {
            self.store.link_item_parent(&child, &parent).await?;
        }
        self.item_links().await
    }

    /// Incremental: the tasks updated since `since` (ms), from the workspace-wide query.
    async fn latest_tasks(&mut self, team: &str, since: i64) -> anyhow::Result<()> {
        for archived in [false, true] {
            let mut page = 0;
            loop {
                let query = [
                    ("archived", archived.to_string()),
                    ("include_closed", "true".to_string()),
                    ("subtasks", "true".to_string()),
                    ("include_markdown_description", "true".to_string()),
                    ("date_updated_gt", since.to_string()),
                    ("page", page.to_string()),
                ];
                let body = self
                    .client
                    .get(&format!("/v2/team/{team}/task"), &query)
                    .await?;
                let tasks = array(&body, "tasks");
                tracing::info!(archived, page, tasks = tasks.len(), "latest task page");
                for task in &tasks {
                    let list = parse::id(task.get("list").and_then(|list| list.get("id")));
                    let Some(list) = list else { continue };
                    if !self.ensure_list(&list).await? {
                        continue;
                    }
                    let container = self
                        .lists
                        .iter()
                        .find(|(known, _)| *known == list)
                        .map(|(_, container)| container.clone());
                    if let Some(container) = container {
                        self.task(task, &container, archived).await?;
                    }
                }
                let last = body.get("last_page").and_then(Value::as_bool);
                if last.unwrap_or(tasks.is_empty()) {
                    break;
                }
                page += 1;
            }
        }
        self.link_tasks().await
    }

    /// Incremental: the field definitions of a list stored in this run, and where they apply.
    async fn list_fields(&self, list_id: &str) -> anyhow::Result<()> {
        let url = format!("/v2/list/{list_id}/field");
        let Some(body) = self.optional(&url, &[]).await? else {
            return Ok(());
        };
        for field in array(&body, "fields") {
            if self.field_def(&field, None, false).await?.is_some()
                && let Some(id) = parse::id(field.get("id"))
            {
                self.store.add_field_location(&id, list_id).await?;
            }
        }
        Ok(())
    }

    /// Whether Block holds the task (this run's tasks, or earlier ones in incremental mode).
    async fn task_known(&self, clickup_id: &str) -> anyhow::Result<bool> {
        Ok(self.seen_tasks.contains(clickup_id)
            || (self.incremental && self.store.item_exists(clickup_id).await?))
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
        if self.incremental {
            let updated = parse::timestamp(task.get("date_updated"));
            match self.store.task_gate(&clickup_id, updated).await? {
                Gate::Skip => return Ok(()),
                Gate::Insert => self.new_tasks.push(clickup_id.clone()),
                Gate::Update => self.tasks_updated += 1,
            }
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
        let flag = |key: &str| task.get(key).and_then(Value::as_bool).unwrap_or(false);
        let name_of = |key: &str| {
            task.get(key)
                .and_then(|person| person.get("username"))
                .and_then(Value::as_str)
        };
        let assignees = parse::usernames(task.get("assignees"));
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
                priority: parse::int(task.get("priority").and_then(|p| p.get("id"))),
                start_has_time: flag("start_date_time"),
                due_has_time: flag("due_date_time"),
                points: parse::float(task.get("points")),
                url: task.get("url").and_then(Value::as_str),
                creator: name_of("creator"),
                assignees: assignees.as_deref(),
                source_updated_at: parse::timestamp(task.get("date_updated")),
                custom_item_id: parse::int(task.get("custom_item_id")),
            })
            .await?;
        self.task_statuses(task, container_id).await?;
        self.tags(task, &item_id).await?;
        self.checklists(task, &item_id).await?;
        self.field_values(task, &item_id).await?;
        self.attachments(&clickup_id, &item_id).await?;
        self.comments(&clickup_id, &item_id).await?;
        for dependency in array(task, "dependencies") {
            let from = parse::id(dependency.get("task_id"));
            let on = parse::id(dependency.get("depends_on"));
            if let (Some(from), Some(on)) = (from, on) {
                self.links.push((from, on, "depends_on"));
            }
        }
        for link in array(task, "linked_tasks") {
            let from = parse::id(link.get("task_id"));
            let to = parse::id(link.get("link_id"));
            if let (Some(from), Some(to)) = (from, to) {
                let (a, b) = if from <= to { (from, to) } else { (to, from) };
                self.links.push((a, b, "linked"));
            }
        }
        if let Some(parent) = parse::id(task.get("parent")) {
            self.task_parents.push((clickup_id, parent));
        }
        Ok(())
    }

    /// A task's own status is a fallback definition for its list, for statuses the list no
    /// longer declares.
    async fn task_statuses(&self, task: &Value, container_id: &str) -> anyhow::Result<()> {
        if let Some(status) = task.get("status") {
            self.status(container_id, status, false).await?;
        }
        Ok(())
    }

    /// Stores every link whose two tasks are imported; others stay in the raw task payloads.
    async fn item_links(&mut self) -> anyhow::Result<()> {
        let mut done = HashSet::new();
        for (from, to, kind) in std::mem::take(&mut self.links) {
            if !done.insert((from.clone(), to.clone(), kind)) {
                continue;
            }
            if !self.store.item_link(&from, &to, kind).await? {
                tracing::warn!(
                    from,
                    to,
                    kind,
                    "link to a task that is not imported, kept raw"
                );
            }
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

    /// Definitions from the `/field` endpoints are authoritative. A field is located where an
    /// endpoint returns it: the workspace, a space or folder (all below it), or lists.
    async fn field_defs(&mut self, team: &str) -> anyhow::Result<()> {
        struct Found {
            field: Value,
            workspace: bool,
            anchor: Option<String>,
            lists: Vec<String>,
        }
        let mut found: BTreeMap<String, Found> = BTreeMap::new();
        let mut sources: Vec<(String, Option<String>, bool)> =
            vec![(format!("/v2/team/{team}/field"), None, true)];
        for space in &self.spaces {
            sources.push((
                format!("/v2/space/{space}/field"),
                Some(space.clone()),
                true,
            ));
        }
        for folder in &self.folders {
            sources.push((
                format!("/v2/folder/{folder}/field"),
                Some(folder.clone()),
                true,
            ));
        }
        for (list, _) in &self.lists {
            sources.push((format!("/v2/list/{list}/field"), Some(list.clone()), false));
        }
        for (url, owner, optional) in sources {
            let body = if optional || owner.is_none() {
                self.optional(&url, &[]).await?
            } else {
                Some(self.client.get(&url, &[]).await?)
            };
            let Some(body) = body else { continue };
            let is_list = !optional && owner.is_some();
            for field in array(&body, "fields") {
                let Some(id) = parse::id(field.get("id")) else {
                    continue;
                };
                let entry = found.entry(id).or_insert_with(|| Found {
                    field: field.clone(),
                    workspace: false,
                    anchor: None,
                    lists: Vec::new(),
                });
                match (&owner, is_list) {
                    (None, _) => entry.workspace = true,
                    (Some(owner), true) => entry.lists.push(owner.clone()),
                    (Some(owner), false) => {
                        entry.anchor.get_or_insert_with(|| owner.clone());
                    }
                }
            }
        }
        for (id, field) in found {
            let container = if field.workspace {
                None
            } else {
                field
                    .anchor
                    .clone()
                    .or_else(|| self.common_ancestor(&field.lists))
            };
            self.field_def(&field.field, container.as_deref(), true)
                .await?;
            let mut places = field.lists.clone();
            places.extend(field.anchor);
            self.store.replace_field_locations(&id, &places).await?;
        }
        Ok(())
    }

    /// The lowest container that holds every one of `lists`, if they share one.
    fn common_ancestor(&self, lists: &[String]) -> Option<String> {
        let chain = |start: &String| {
            let mut chain = vec![start.clone()];
            while let Some(parent) = self.parent_of.get(chain.last()?) {
                chain.push(parent.clone());
            }
            Some(chain)
        };
        let [first, rest @ ..] = lists else {
            return None;
        };
        let rest: Vec<Vec<String>> = rest.iter().filter_map(chain).collect();
        let first = chain(first)?;
        let skip = usize::from(!rest.is_empty());
        first
            .into_iter()
            .skip(skip)
            .find(|candidate| rest.iter().all(|other| other.contains(candidate)))
            .or_else(|| (lists.len() == 1).then(|| lists[0].clone()))
    }

    async fn field_def(
        &self,
        field: &Value,
        container: Option<&str>,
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
                container,
                authoritative,
            )
            .await?;
        Ok(Some(def_id))
    }

    /// Definitions found in task payloads only fill gaps, and values are stored as returned.
    async fn field_values(&self, task: &Value, item_id: &str) -> anyhow::Result<()> {
        let mut values = Vec::new();
        for field in array(task, "custom_fields") {
            let Some(def_id) = self.field_def(&field, None, false).await? else {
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
    async fn time_entries(&mut self, team: &str, options: &ImportOptions) -> anyhow::Result<()> {
        let user = self.client.get("/v2/user", &[]).await?;
        let user_id = parse::id(user.get("user").and_then(|user| user.get("id")))
            .context("/v2/user returned no user id")?;
        let since = options
            .since
            .or_else(|| parse::parse_date(DEFAULT_SINCE))
            .context("no start date")?;
        let url = format!("/v2/team/{team}/time_entries");
        let mut seen = HashSet::new();
        // Entries whose task is not among the imported ones: task id to (name, entries).
        let mut orphans: BTreeMap<String, (Option<String>, Vec<String>)> = BTreeMap::new();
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
                    && let Some((task, name)) = self.time_entry(&entry, &clickup_id).await?
                {
                    let slot = orphans.entry(task).or_default();
                    slot.0 = slot.0.take().or(name);
                    slot.1.push(clickup_id);
                }
            }
            tracing::info!(start, end, total = seen.len(), "time entry window");
            start = end;
        }
        self.recover_tasks(orphans).await
    }

    /// Tasks that time entries point at but no list walk returned: fetch them by id. A task
    /// that is gone from ClickUp stays as the entry's `source_task_*` text.
    async fn recover_tasks(
        &mut self,
        orphans: BTreeMap<String, (Option<String>, Vec<String>)>,
    ) -> anyhow::Result<()> {
        let mut recovered = 0;
        for (task_id, (_, entries)) in &orphans {
            if !self.task_known(task_id).await? {
                let query = [("include_markdown_description", "true".to_string())];
                let Some(task) = self
                    .optional(&format!("/v2/task/{task_id}"), &query)
                    .await?
                else {
                    continue;
                };
                let list = parse::id(task.get("list").and_then(|list| list.get("id")));
                let Some(list) = list else { continue };
                if !self.ensure_list(&list).await? {
                    continue;
                }
                let Some((_, container)) = self.lists.iter().find(|(known, _)| *known == list)
                else {
                    continue;
                };
                let container = container.clone();
                self.task(&task, &container, false).await?;
                recovered += 1;
            }
            for entry in entries {
                self.store.link_entry_task(entry, task_id).await?;
            }
        }
        self.link_tasks().await?;
        tracing::info!(
            orphan_tasks = orphans.len(),
            recovered,
            "tasks of unlinked time entries"
        );
        Ok(())
    }

    /// Stores an entry; returns the task id and name when that task is not imported (yet).
    async fn time_entry(
        &mut self,
        entry: &Value,
        clickup_id: &str,
    ) -> anyhow::Result<Option<(String, Option<String>)>> {
        let Some(start_at) = parse::timestamp(entry.get("start")) else {
            tracing::warn!(clickup_id, "time entry without start, skipped");
            return Ok(None);
        };
        let duration = parse::int(entry.get("duration"));
        let running = duration.is_some_and(|millis| millis < 0);
        let (end_at, duration_ms) = if running {
            (None, None)
        } else {
            let end = parse::timestamp(entry.get("end"));
            let duration = duration.or(end.map(|end| end - start_at));
            (end.or(duration.map(|millis| start_at + millis)), duration)
        };
        if self.incremental {
            let changed = parse::timestamp(entry.get("at"));
            match self
                .store
                .entry_gate(clickup_id, changed, end_at.is_none())
                .await?
            {
                Gate::Skip => return Ok(None),
                Gate::Insert => self.entries_added += 1,
                Gate::Update => self.entries_updated += 1,
            }
        }
        self.store.raw("time_entry", clickup_id, entry).await?;
        let task = match entry.get("task") {
            Some(Value::Object(object)) => parse::id(object.get("id")),
            other => parse::id(other).filter(|id| id != "0"),
        };
        let task_name = entry
            .get("task")
            .and_then(|task| task.get("name"))
            .and_then(Value::as_str);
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
                source_task_id: task.as_deref(),
                source_task_name: task_name,
            })
            .await?;
        let tag_ids = self.tag_ids(entry).await?;
        self.store.replace_entry_tags(&entry_id, &tag_ids).await?;
        let orphan = match &task {
            Some(task) if !self.task_known(task).await? => {
                Some((task.clone(), task_name.map(str::to_string)))
            }
            _ => None,
        };
        Ok(orphan)
    }

    /// Spaces, folders and lists of an earlier import, for runs that skip the hierarchy walk.
    async fn load_hierarchy(&mut self) -> anyhow::Result<()> {
        let rows: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT source_kind, clickup_id, id FROM containers \
             WHERE source_kind IN ('space', 'folder', 'list') AND clickup_id IS NOT NULL \
             ORDER BY position, clickup_id",
        )
        .fetch_all(&self.store.pool)
        .await?;
        for (kind, clickup_id, block_id) in rows {
            match kind.as_str() {
                "space" => self.spaces.push(clickup_id),
                "folder" => {
                    self.folders.insert(clickup_id);
                }
                _ => self.lists.push((clickup_id, block_id)),
            }
        }
        Ok(())
    }

    /// Imports the views of the workspace and of every space, folder and list. Field and
    /// container ids are mapped to Block's, so this runs after the field definitions.
    async fn views(&self, team: &str) -> anyhow::Result<()> {
        let fields: HashMap<String, String> =
            sqlx::query_as("SELECT clickup_id, id FROM field_defs WHERE clickup_id IS NOT NULL")
                .fetch_all(&self.store.pool)
                .await?
                .into_iter()
                .collect();
        let containers: HashMap<String, String> =
            sqlx::query_as("SELECT clickup_id, id FROM containers WHERE clickup_id IS NOT NULL")
                .fetch_all(&self.store.pool)
                .await?
                .into_iter()
                .collect();
        let mut places: Vec<(&str, &str, Option<&String>)> = vec![("team", "team", None)];
        places.extend(self.spaces.iter().map(|id| ("space", "space", Some(id))));
        let mut folders: Vec<&String> = self.folders.iter().collect();
        folders.sort();
        places.extend(folders.into_iter().map(|id| ("folder", "folder", Some(id))));
        places.extend(self.lists.iter().map(|(id, _)| ("list", "list", Some(id))));
        let mut stored = 0;
        for (kind, raw_prefix, owner) in places {
            let (url, raw_id) = match owner {
                Some(id) => (format!("/v2/{kind}/{id}/view"), id.as_str()),
                None => (format!("/v2/team/{team}/view"), team),
            };
            let Some(body) = self.optional(&url, &[]).await? else {
                continue;
            };
            self.store
                .raw(&format!("{raw_prefix}_views"), raw_id, &body)
                .await?;
            let location = owner.and_then(|id| containers.get(id)).map(String::as_str);
            if owner.is_some() && location.is_none() {
                continue;
            }
            let found = place_views(&body);
            let mut keep = Vec::new();
            for (rank, (clickup_id, view)) in found.iter().enumerate() {
                self.store.raw("view", clickup_id, view).await?;
                let settings =
                    parse::view_settings(view, &|uuid| fields.get(uuid).cloned(), &|id| {
                        containers.get(id).cloned()
                    });
                let block_type = view
                    .get("type")
                    .and_then(Value::as_str)
                    .and_then(parse::view_type)
                    .unwrap_or("other");
                self.store
                    .view(&ViewRow {
                        clickup_id,
                        location_kind: kind,
                        location_id: location,
                        name: view.get("name").and_then(Value::as_str).unwrap_or(""),
                        kind: block_type,
                        position: rank as f64,
                        settings: &settings.to_string(),
                    })
                    .await?;
                keep.push(clickup_id.clone());
                stored += 1;
            }
            self.store
                .soft_delete_missing_views(kind, location, &keep)
                .await?;
        }
        tracing::info!(views = stored, "views imported");
        Ok(())
    }

    /// Payloads kept only as history: workspace, user, goals, custom item types,
    /// templates and docs. A failing endpoint is logged, not fatal.
    async fn history(&self, team: &str) -> anyhow::Result<()> {
        let sources: Vec<(&str, String, String)> = vec![
            ("team", team.to_string(), "/v2/team".to_string()),
            ("user", "me".to_string(), "/v2/user".to_string()),
            ("goals", team.to_string(), format!("/v2/team/{team}/goal")),
            (
                "custom_items",
                team.to_string(),
                format!("/v2/team/{team}/custom_item"),
            ),
            (
                "templates",
                team.to_string(),
                format!("/v2/team/{team}/taskTemplate"),
            ),
            (
                "docs",
                team.to_string(),
                format!("/v3/workspaces/{team}/docs"),
            ),
        ];
        for (kind, id, url) in sources {
            match self.optional(&url, &[]).await {
                Ok(Some(body)) => self.store.raw(kind, &id, &body).await?,
                Ok(None) => {}
                Err(error) => tracing::warn!(url, %error, "history endpoint failed"),
            }
        }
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

/// Views of one `/view` answer in display order: the custom views plus the built-in ones of
/// `required_views`, ranked by type group, `orderindex`, custom before built-in, API order.
fn place_views(body: &Value) -> Vec<(String, Value)> {
    let mut found: Vec<(String, Value, bool)> = Vec::new();
    let required = body
        .get("required_views")
        .and_then(Value::as_object)
        .into_iter()
        .flat_map(|views| views.values())
        .filter(|view| !view.is_null());
    let custom = array(body, "views");
    let all = custom
        .iter()
        .map(|view| (view, false))
        .chain(required.map(|view| (view, true)));
    for (view, built_in) in all {
        let Some(id) = parse::id(view.get("id")) else {
            continue;
        };
        let kind = view.get("type").and_then(Value::as_str).unwrap_or("");
        if parse::view_type(kind).is_some() && !found.iter().any(|(known, ..)| *known == id) {
            found.push((id, view.clone(), built_in));
        }
    }
    let mut keyed: Vec<(usize, (String, Value, bool))> = found.into_iter().enumerate().collect();
    keyed.sort_by(|(left_at, left), (right_at, right)| {
        let key = |(at, (_, view, built_in)): (&usize, &(String, Value, bool))| {
            let kind = view.get("type").and_then(Value::as_str);
            let group = kind.and_then(parse::view_type).unwrap_or("other");
            let order = parse::float(view.get("orderindex")).unwrap_or(f64::MAX);
            (parse::view_type_rank(group), order, *built_in, *at)
        };
        let (a, b) = (key((left_at, left)), key((right_at, right)));
        a.partial_cmp(&b).unwrap_or(std::cmp::Ordering::Equal)
    });
    keyed
        .into_iter()
        .map(|(_, (id, view, _))| (id, view))
        .collect()
}

fn array(body: &Value, key: &str) -> Vec<Value> {
    body.get(key)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}
