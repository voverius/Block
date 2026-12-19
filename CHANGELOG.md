# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).


## [Unreleased]
### Added
- `web` - Home is the landing page (rail Home button, phone drawer Home entry and header icon): a
  cockpit with a Now card (running timer with location, elapsed time and Stop, or a task picker to
  start one, plus the next block today), Today's timed blocks tinted by space with planned and
  tracked time and a current time marker, a "planned · tracked" day summary, Overdue and due today
  (complete, move to today, "Reschedule all to today" with undo, collapse remembered), Routines
  (this week's done/total per recurring series), tracked hours this week by space (Monday first)
  and a Next 7 days strip that opens the calendar on the tapped day. Space chips (All, Work,
  Sabbath, Personal; remembered) filter every section. Two columns on desktop, one on phones
- `web` - the Reports page is a ClickUp-style Time Reporting dashboard of cards ("This Month -
  Overall" by space and "- By Project" by list, then This Week, Last Month, Last Week and the
  years 2026 to 2021), tracked time as H:MM:SS with a totals row and "No Results" when empty. Each
  card has a date chip (This week, Last week, This month, Last month, This year, Today, Yesterday,
  Last 30 days, Rolling period, Range), a group menu (Space, Folder, List or Task, then Task or
  None, and an optional Planned column with timed blocks only), chevron drill-down down to time
  entries that persists, and refresh, full screen, CSV export, rename, duplicate, delete (with
  undo), wide, drag reorder and Move up/down. The page has + Card, Auto layout and export. Cards
  stack in one column on phones with 40 px targets and a visible card menu instead of hover icons
- `schema` - migration 0009 adds the synced `report_cards` table (title, position, JSON config)
  with rev triggers; the client seeds the default card set once with stable ids
### Changed
- `web` - a location opens its imported ClickUp views (tab row only when there are several, last
  choice remembered per location) instead of the Calendar/List/Time Reporting tabs; list views
  follow the view settings (grouping, collapsed groups, columns and widths, closed and subtask
  visibility, filters, sort, footer calculations) and board views show a column per status; the
  calendar and reports open from the rail, or from the header icons on phones
- `web` - list and board are touch-friendly: sticky Name column, 40px hit areas, scrollable tabs
### Fixed
- `web` - list dates read as ISO `2025-12-04` like ClickUp's (cells and the footer "Earliest")
- `web` - on phones the list's Name column is wider, location and parent labels are hidden and a
  row shows its "..." button only after it is tapped; long press (or right click) opens the menu
- `web` - the list footer matches ClickUp: a formula column is evaluated from each row's own
  tracked time (not the stored value, which includes subtasks) and time sums round to the nearest
  minute; status groups follow ClickUp's direction (1 is ascending, -1 reverses)
- `web` - phones: a search button in the header and the drawer, Planner, Time Reporting and
  Settings in the drawer, calendar opens on a day and long-press takes 350 ms, no week numbers in
  the month view, 40 px touch targets, the drawer and scrim sit above the timer button, bottom
  padding keeps content clear of it, no keyboard hints or auto-focused pickers on touch, task
  picker shows location and day, Force full resync sits apart, apple-touch-icon added
- `serve` - `index.html`, the service worker and other unhashed files are served with
  `Cache-Control: no-cache` (hashed `/assets/` files are immutable for a year), so a deploy shows
  on the next load instead of an old bundle
- `web` - when the server rev is lower than the local one (reset or restored database) the
  client drops its mirror and pulls everything again instead of showing an empty "Synced" app
- `web` - past blocks are faded once (0.7) instead of twice, the grid hour is exactly 60 px, the
  view opens at 07:40 (or with now in view) and the calendar re-measures when a panel opens or
  closes
- `web` - the period, sort and list menus open under their buttons on every screen size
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
- `web` - subtasks can be reordered by dragging in the task view
- `web` - deleting a space, folder or list that has contents asks first and names the counts
  (folders, lists, tasks); an empty one is deleted directly
- `web` - a list's menu no longer offers "Create list" or "Create folder", a folder offers lists
  only, a space both; lists have no "+" button
- `web` - the recurrence popover closes after Save

### Added
- `web` - status colours come from the `statuses` table of the task's list, folder or space
  (nearest with rows) in the pickers, list view, task view and unscheduled panel; the built-in
  colours remain the fallback
- `web` - dependencies and links (`item_links`) are shown read-only in the task view as
  "Waiting on", "Blocking" and "Linked tasks"
- `web` - custom fields follow `field_locations` and `field_defs.container_id` (a list inherits
  those of its ancestors); definitions without a location keep the data-derived rule
- `web` - Prettier (100 columns) with `format` and `format:check` scripts; `npm run check` runs
  lint, typecheck and the format check
- `sync` - every database has a random `db_id` (migration 0007), returned by `GET` and `POST
  /api/sync`; the client stores it and wipes and fully pulls when it changes (a replaced database
  with a higher rev, or a local copy from before ids existed)
- `web` - ClickUp look: green icon rail, two-row top bar (search pill, Track Time, pinned views),
  framed workspace, location header and view tabs with icons, slim dark scrollbars, dark
  tooltips and one SVG icon set (lucide-react) instead of Unicode glyphs
- `web` - sidebar with Home and Favorites sections, spaces collapsed by default (remembered),
  folders before lists, list icons in the space colour, hover carets and guide lines; the
  archived filter moved to the header
- `web` - calendar blocks with ClickUp's pastel fills, 3 px double green frame, status stripe
  (complete #2c8c5e, cancelled #d21e24), subtask icon, 9 px time line and priority flag; mint
  drag-select, hover "+" in day headers, hover band on empty half hours, 70 px centred gutter,
  ClickUp toolbar and range titles, short day names on narrow screens
- `web` - saved calendar filters (Location/List is, Status is) applied to the grid and the Tasks
  panel, shown as a teal "N Filters" chip
- `web` - Tasks panel open by default on desktop (collapsed on phones, overlaying the grid) with
  plain rows, status icons, priority flags and a sort menu (status, priority, name, created)
- `web` - task modal near full screen: two-column properties with icons (status, dates, time
  estimate, time remaining, assignee, priority, track time, tags), inline description, every
  custom field as icon + name | value, action rows and an activity pane with a comment composer
- `web` - Track Time as a dropdown under the top bar: one form card with borderless icon rows,
  day as "Fri, Dec 18" (typed as that or YYYY-MM-DD), 24 h times, entry cards with date and
  time zone, My Timesheet and Dashboard buttons
- `web` - list view grouped by status with coloured badges, collapsible subtask trees with
  counts, custom field columns, YYYY-MM-DD dates, rolled-up tracked time and an Add Task row
- `web` - Time Reporting dashboard: This/Last Week, Month and Year cards by space or by list in
  H:MM:SS, above the existing explorer table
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
