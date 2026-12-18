# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).


## [Unreleased]
### Fixed
- `import` - lists in hidden folders (the archived space "Work - CyCy" has three, 707 tasks, 341
  time entries) were missed because ClickUp's listings omit them; they are now found through the
  workspace task query per space and fetched by id. Time entries are fetched from 2015-01-01,
  and entries of tasks that no longer exist keep `source_task_id` and `source_task_name`
- `schema` - migration 0003 maps items imported as `complete` with a `cancelled`/`canceled`
  `source_status` to status `cancelled` (rev bumped, so synced clients pull the change)
- `web` - reports list time entries without a task under a "No task" root, so totals match
  ClickUp, and planned time counts timed blocks only instead of every wall hour of a multi-day item
- `web` - creating a task no longer narrows the calendar to the new task's list
- `web` - right-clicking a calendar block opens its context menu again
- `web` - the calendar settings (gear) menu opens under the gear instead of off screen
- `web` - the task panel no longer lists a task's tags twice
- `web` - Shift+. (task timer) and Alt+Shift+. / Alt+Shift+, match the typed character as well as
  the key position, so they work on other keyboard layouts; the `?` help lists all task and timer
  shortcuts

### Added
- `import` - every ClickUp field now has a column or table instead of living only in
  `clickup_raw`: task `priority`, `start_has_time`, `due_has_time`, `points`, `url`, `creator`,
  `assignees`, `source_updated_at`, `custom_item_id`; container `description` and `hidden`;
  `statuses` (colour, type, order per space, folder and list), `item_links` (dependencies and
  linked tasks) and `field_locations` (where a custom field is defined). Migration 0006; the
  three tables sync. Views, goals, templates, docs and the user stay as raw history
- `serve` - gzip and brotli response compression (tower-http `CompressionLayer`); the full sync
  payload of the imported workspace drops from 6.4 MB to 0.73 MB (gzip) or 0.63 MB (br)
- `push` - Web Push reminders: migration 0005 (server-only VAPID key and subscriptions),
  `GET /api/push/key`, `POST /api/push/subscribe` and `/unsubscribe`, and a 30 s scheduler
  (`BLOCK_PUSH_INTERVAL`, `BLOCK_PUSH_SUBJECT`) that pushes due rows of the synced `reminders`
  table and marks them fired; the service worker shows the notification and opens the task
- `web` - offline-first PWA: dark ClickUp-style week and day calendar with drag to create, move
  and resize time blocks, space tree sidebar, task panel (checklists, tags, custom field values,
  subtasks, time entries), single-running timer pill, unscheduled strip, list view, drill-down
  reports with CSV export, and a Dexie mirror with outbox that syncs over `/api/sync`
- `sync` - migration 0002: a global `rev` on every synced table, bumped by triggers on each insert
  and update (importer writes included), and `updated_at`/`deleted_at` on the tag junction tables
- `serve` - `block serve`: Axum server with `GET /api/health`, `GET`/`POST /api/sync` (last
  writer wins on `updated_at`, soft deletes, whitelisted tables and columns) and SPA static files
- `backup` - `block backup --dir`: `VACUUM INTO` snapshots, newest 30 days plus the first of each
  month kept
- `deploy` - `Dockerfile`, `docker-compose.yml` with Tailscale serve, the app and a nightly backup
  at 02:30 Europe/Madrid, bind mounts under `/srv/docker/block/` and the prebuilt `block:beta` image
- `schema` - SQLite data model as an embedded sqlx migration: containers, items, time entries,
  tags, checklists, custom fields, comments, attachments and the `clickup_raw` layer
- `import` - `block import clickup`, a re-runnable ClickUp importer: hierarchy including archived
  spaces, tasks and subtasks, custom fields, tags, checklists, attachments, comments with replies
  and time entries in 30-day windows
- `client` - ClickUp client with a request throttle, 429 wait until `X-RateLimit-Reset` and
  bounded retries with backoff
- `docker-compose.dev.yml` - `dev` service that runs every cargo command in the Rust image
