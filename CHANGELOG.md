# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).


## [Unreleased]
### Added
- `deploy` - Install anywhere: `cp .env.example .env` and `docker compose up -d --build` in a fresh
  clone give a working app on port 8080. Every setting is optional, and an `init` service hands the
  data and backup folders to `PUID`/`PGID`, so folders Docker created as root work.
- `deploy` - Overlays chosen with `COMPOSE_FILE`: `docker-compose.tailscale.yml`,
  `docker-compose.cloud.yml` (with Tailscale, no published port) and `docker-compose.tunnel.yml`
  (Cloudflare tunnel without Tailscale).
- `cli` - `block health` asks the running server whether it is well; the image's health check uses
  it. `block backup --keep-days` (`BLOCK_BACKUP_KEEP_DAYS`, default 30) sets the retention.
- `ci` - GitHub Actions on every pull request: secrets and file hygiene, web, Rust, dependency
  audit, Compose files, and a clean install with a smoke test and browser tests. The `ci` job sums
  them up.
- `dev` - `scripts/smoke.sh` installs a clean copy and checks sync, restarts, backup and restore;
  `--e2e` adds the Playwright tests of `web/e2e` on a desktop and a phone screen.
- `web` - Overview replaces Today as the landing page and first item of the rail: the Calendar's
  timeline for the chosen day (moved with the time navigation), a Now card, Overdue and due
  today, Routines and Tracked this week; space chips filter them when more than one space is
  in use. The address stays `#/today`, and an unknown address lands here.
- `web` - Phone Overview shows only the cards that have something in them, as compact cards
  (running timer or next block, overdue and due today, routines) and says "Nothing planned or
  due today" when all are empty; the Calendar and Reports are a tap away.
- `web` - Phone bottom bar reads Folders, Calendar, Overview (the logo, centred), Timer and
  Budget; Folders opens the full-page tree and Timer opens the Track time page, with a dot
  while a timer runs.
- `web` - Phone header: a Menu button with Reports and Routines, the search field centred and
  Settings at the right. The header slides away when scrolling down, returns when scrolling up,
  is always there at the top and stays on a page that hardly scrolls.
- `server` - `POST /api/clickup/sync`, a temporary "sync latest from ClickUp" that runs inside
  the request using `CLICKUP_TOKEN` kept on the server. It answers 503 without a token, 409 while
  another sync runs and a short 502 on a ClickUp failure that never shows the token or the URL.
- `web` - A Sync button in the desktop header calls it, then pulls, and a toast says what
  arrived ("Synced 3 tasks, 2 time entries", "Already up to date").
- `server` - The ClickUp sync is newest-wins per task and per time entry: a new one is inserted,
  an existing one (with its checklists, fields, comments and attachments) is updated only when
  ClickUp changed it after both the last import and the last edit made in Block.
- `server` - The ClickUp sync keeps what Block owns: a task deleted in Block stays deleted, a
  running ClickUp timer never becomes a second running entry, an archived list stays archived,
  and a second sync writes nothing. A task deleted in ClickUp is not detected.
- `server` - Merged repeats: when ClickUp and Block each made the same next occurrence of a
  repeating task, the two become one task (ClickUp id and newer content on Block's copy, time
  entries moved over) and the series moves on to its next open task.
- `server` - Stale-build write lock: sync pushes must carry the web build in `X-Block-Build`; an
  older, missing or unreadable build gets 426 before the body is read. The minimum is
  `BLOCK_MIN_BUILD`, else the id in the served bundle's `build.json`; reads are never refused,
  and `/api/health` reports `min_build`.
- `web` - A build knows its own number and sends it with every request. On 426 it keeps every
  queued edit, says once per run that it is out of date and asks to close and reopen Block.
- `web` - An open app keeps up with deploys: it checks for a new version on load, when the
  window gets focus and every minute, reloads once when idle, and with text being typed offers a
  "Reload" toast instead. A reload right after a reload is never repeated.
- `schema` - Routines (migration 0017, synced): `routines` (id is its recurrence series id, start
  day, pauses as JSON, archived), `routine_targets` (one weekly goal per effective Monday) and
  `routine_checkins` (one outcome per routine and day; undoing one soft-deletes it).
- `web` - Routines: a card on the Overview (and Routines in the phone Menu) with week dots, a
  summary of the week and one button: Done today completes the real task, or Record check-in
  keeps history only when no occurrence is due. Dot shapes differ as well as colour: done,
  skipped, cancelled, missed, pending, not expected.
- `web` - Routine goals: scheduled days (follow the task's repeat) or N days a week; a change
  takes effect next Monday and earlier weeks keep their goal. Details show this week,
  consistency (the last four completed weeks) and streaks, without a red zero.
- `web` - Routine history and care: skip or cancel today, record a past day (never a future
  one), pause and resume (past check-ins stay), archive and unarchive, and one undo that puts
  the task, its dates and the check-in back together.
- `web` - "Track as routine" on a recurring task's details, and Add routine on the Overview: use
  a recurring task or create the task and the routine together; one routine per series.
- `schema` - Status sets per list (migration 0016): `statuses.local_edit` marks a status you
  edited so a ClickUp re-import leaves it alone; lists used for time blocking drop the unused
  In progress status and gain a red Cancelled one, and statuses take ClickUp's own colours.
- `web` - Statuses editor ("Statuses…" in a space, folder or list menu): add, rename, reorder,
  recolour and remove, each with what it means (not started, active, done, closed). Exactly one
  not-started and one done status are required; saving an inherited set gives that list its own,
  tasks follow a renamed, re-typed or removed status, and the whole save is one undo.
- `web` - Calendar and Overview blocks open a status menu from the stripe at the pointer, listing
  the list's own statuses; active ones show only while the task is in one. Cancelled stays red.
- `schema` - Subscription series (migration 0015): an expense can carry `series_id`, `period`
  (its billing month, with a derived id so two devices write the same row), `state` (skipped,
  superseded), `paid_on` and `provenance`; a series itself is a synced `sub:` setting.
- `web` - Budget subscriptions: a series is one ledger group (`name  price/month  12 payments
  total`) that expands into its months with Paid, Planned, Overdue or Skipped, due and paid
  dates. Months after the covered year are projected; edit, pay, skip, delete or add an extra
  charge for one month; a price change applies from its month on.
- `web` - Budget: "Split into months" turns a yearly total into twelve monthly payments that add
  up exactly, honour a due day, inherit paid, and cannot run twice; it undoes cleanly. Expenses
  that already repeat monthly can be turned into one series.
- `web` - Budget: "Cancel subscription" names what will be removed, stops the series, drops
  planned payments after today, keeps past and paid ones and says the next due date; "+ Expense"
  offers Expense or Hardware build, and upcoming payments say how many days late they are.
- `web` - Reports: drag a period by its title and a card by its header; cards trade places or a
  period lands beside or above another. From 1800px wide periods can be resized in twelfths and
  their cards given a height; the arrangement is a synced setting.
- `web` - Reports sections: the current year first, then earlier years back to 2026, rolling
  over on 1 January in the Settings time zone; a year can be removed and no year shows twice.
- `web` - Tables share sortable headers (numbers and dates descending first, text ascending,
  second click reverses, empty values and the total row last) and remember the sort per table.
- `web` - Year view for lists: a "By year" tab with Month, Year and All time, totals of
  completed and cancelled sessions, workout metrics and tracked time (an entry crossing New Year
  is split). It is saved per list and device and has no rename, copy or delete.
- `web` - "Organise sessions by year": a quiet prompt while a yearly parent task exists; it shows
  the exact counts, archives the parent and makes its subtasks standalone. It is blocked while
  the parent holds time entries, runs once, needs the write lock on and a current build, and
  Undo restores the relations and keeps later edits.
- `web` - Repeat repair: once synced, the copies an earlier engine made for past days are
  removed, keeping the open task and merging its description; copies with data are listed
  instead. A stale client bringing them back is cleaned once, with an Undo toast.
- `web` - Public holidays appear as chips in the All day band of Day and Week; a click opens
  the jurisdiction and a link to the official source. A weekday holiday reddens its date, moved
  holidays say where they moved from, and years without verified data are flagged.
- `web` - Timer: a popover on desktop and the Track time page on phones. Search or pick a recent
  task, type a duration (a bare number is minutes) or a range, pick a date, Save. History lists
  days newest first with totals that match Reports; a row repeats its task, the pencil edits it.
- `web` - Time entry form like ClickUp: one field for a duration, a range or "start timer", with
  the date range and zone shown under it; a new entry ends now, an edited one keeps its start,
  a future end is refused, and a clock time skipped by daylight saving is refused.
- `web` - One time navigation on every view: `‹ | Today | ›` and a date button with a mini
  calendar, tinted at the current period; on phones `‹ date ›`, with Today only away from now.
  Time grids get a `− Fit +` zoom (Fit, 48, 64, 96).
- `web` - Calendar fold pill: "↓ 1 task below" or "↑ 3 tasks above" counts blocks outside the
  visible hours in their colour (dots when mixed) and scrolls to the nearest; shorter in narrow
  columns.
- `web` - A task with one timed date shows as a marker at that time (due or start) that drags
  and resizes on its own date; a date imported without a time stays all day.
- `web` - Fields: option ids and colours survive renames and reordering, deleting an option
  counts its users first, and a drop down can have a default for new tasks. A numeric drop down
  named Week can auto-fill the ISO week from the start (else due) date, add missing weeks up to
  53, and keeps a hand-picked week until "Use automatic week".
- `web` - Settings > Appearance: six accent colours (Blue, Violet, Teal, Rose, Orange, Graphite),
  applied at once and before the first paint.
- `server` - `BLOCK_BACKUP_KEEP_DAYS` sets how many days keep their newest backup (default 30);
  the first backup of every month is always kept.
- `web` - Settings: Time zone (default Europe/Madrid) used for every day boundary, working
  hours, recurrence and the Overview; times read `7:00`, not
  `07:00`; calendar view options moved to the Calendar's Customize popover.
- `web` - Calendar: opaque blocks in every state (past blocks a dark tint with light text),
  18px minimum height, content by height, status stripe menu, hour scale that fits working
  hours ± 1h at 40–64px an hour, labelled working boundaries, all-day row only when needed,
  `Today` scrolls to now (opening never does), phone chooser sheet for short or overlapping
  blocks.
- `web` - Calendar: completed blocks carry a check; narrow blocks keep their name and drop the
  end time rather than cutting it; overnight blocks read `14:45 → next day 9:00`; labels stay
  in view when a block starts above the visible hours; a fixed 64px gutter; the year shows
  outside the current year; a ghost opens a menu naming its occurrence; skipping one has Undo.
- `web` - Settings: a new device waits for its first sync before saving a setting, so its
  defaults never overwrite the synced values.
- `web` - Lists (round 5): the Group chip opens a field menu and its arrow reverses the group
  order at once; Fields panel (search, shown fields reordered by drag, switches, Manage custom
  fields); Filter builder with operators per type, And/Or, one nested group and relative dates;
  Sort panel with rules reordered by drag; header menu with Calculate beside it.
- `web` - Lists: footers per group with Calculate on hover and calculations by type (Sum,
  Average, Median, Min, Max, Range; Earliest, Latest; Count and Percent checked; counts and
  percentages), over the visible top-level rows; labels truncate, values never.
- `web` - Lists: default column widths by type, Name up to 480px then the table ends, columns
  never narrower than their widest value, resize handles with a guide and width readout,
  double-click to fit; widths, order and calculations sync with the view.
- `web` - Lists: centred full-width dropdown and label pills, Time tracked in 13/500 with `–`
  for none and the live value in accent, formula fields formatted as Number, Currency (Price by
  default), Duration or Percent; row menu Start timer, Move up and Move down.
- `server` - Locations have an icon and a favourite flag (migration 0012, synced).
- `web` - Folders: menu Rename, Colour & icon (swatch and icon grids beside the menu, no hex
  codes, current marked), New list/folder, Add to favourites, Archive, Delete; Favorites section.
- `web` - Folders: carets always show on rows that fold; a location opened from search or a
  breadcrumb is revealed (ancestors expanded), highlighted and scrolled into view.
- `web` - Lists: one empty mark (`–`) for every cell type; parent hints give way before task
  names and are left out when the parent has the same name; a location's default columns come
  from fields its open tasks use.
- `web` - Phone Folders is the full-page tree (44px rows and chevrons); a list opens on tap.
  Lists: footers add the values as rows show them (whole euros) and open with their labels in
  full; double-click fits pills and text too; a 10px resize zone inside each header cell; the
  row "..." offers Unschedule only on dated tasks; the inline subtask Save sits by the name.
- `web` - Deleting a space, folder or list asks in the shared confirmation (red Delete); task
  menus list Copy link, Copy ID and Open in new tab as ordinary one-line entries.
- `web` - Lists: tooltips on every tree and list icon button; phone breadcrumbs and filter chips
  44px tall; checkbox cells use the shared checkbox; a distinct "make subtask" drop highlight;
  inline add fields grow with the text so Save sits beside it; Filter offers Date updated and
  Date done; phone view tabs open their menu on a second tap; phone delete text has no Ctrl+Z.
- `web` - Search: paths in one column with › separators; no series count badge.
- `web` - Phone lists: names on up to two lines with 12px indents, a 44px subtask toggle with its
  count, row actions on a long press, a fade showing the toolbar scrolls; phone search shows the
  path on its own line and a close button. Filter and Sort sheets show their title once; empty
  dropdown cells centre their dash; a parent's money tooltip explains its roll-up.
- `web` - Phone lists: holding a row still for about half a second opens its actions (the row
  shows pressed; moving cancels; the release opens nothing); names wrap only between words;
  a stronger fade with a chevron marks that the toolbar scrolls.
- `web` - Single-key shortcuts do nothing while a sheet, dialog, popover or menu is open; Ctrl K
  and Escape work as before.
- `web` - Search: Recent without a query (a recurring series once), Tasks then Locations with
  icons, paths and dates, `No matches for "…"`; a full-screen sheet on phones that Back closes.
- `web` - Budget: the year, categories, rate link, CSV, KPI cards and stacked bar stay fixed while
  scrolling; Labour by month is one matrix (months across, Hours and Cost, Total) whose month
  popover reconciles exactly to the cells; Expenses sit left of Renewals and Year comparison.
- `web` - Budget: Add expense and each group's "+ Add expense" open the Edit dialog (shared date
  picker in the Settings date format); rows open Edit on click with Edit, Duplicate and Delete
  under the row's "..."; renewals have one Record payment button and a row popover.
- `server` - Builds are their own records (`builds`, migration 0013, synced): name, date and
  notes with no amount; parts point at them and a build's total is the sum of its parts. Existing
  build parents are converted and the ClickUp budget import writes builds.
- `web` - Lists: view tabs with "+ View" and a tab menu to rename, duplicate or delete; views
  made in Block sync like imported ones.
- `web` - Lists: row checkboxes (hover, shift-click ranges, select a whole group; Select in the
  row menu on phones) and a bulk bar for status, dates, move, archive and delete, one undo step.
- `web` - Lists: the status icon and Status column open the location's statuses; date, drop
  down, labels, number, money and text cells edit in place; Time tracked has a separate play
  button and its value opens a manual entry.
- `web` - Lists: multi-rule sort, a Customize view popover (Collapsed, Expanded or separate
  subtasks, empty statuses, closed subtasks, locations, parent names), grouping by due or start
  date, and Task name plus every custom field of the location in Fields, Sort, Filter and Group.
- `web` - Boards: group, filter, sort, search and customize like lists; lanes by status or a drop
  down field (dragging a card sets it), status picker on cards and collapsible lanes.
- `web` - Spaces and folders can add tasks, choosing the list in the add row.
- `web` - Task view dates take typed dates like ClickUp ("tomorrow 3pm", "in 3 days 5pm", "fri",
  "25 dec", "2w") with the reading shown before Enter; a typed start moves on to Due. The quick
  list gains 8 weeks and drops "This weekend" once the weekend has started.
- `web` - Task view: the status picker lists the list's own statuses in Active, Done and Closed
  groups, and every status change (picker, arrow, check, subtask circle) has an Undo toast that
  says when a recurring task comes back. "..." gains Copy link and Remind me; the move picker's
  Recents also hold the lists of recently opened tasks; a loop icon follows repeating dates;
  formula fields show grouped numbers.
- `web` - Recurrence: "Then" (reopen or create a new task) is always shown, "Include in new task"
  copies description, subtasks (dates shifted), checklists (unticked unless kept), fields,
  relationships and attachments, and undo removes the copies; monthly rules can land on the same
  weekday, the first or last (business) day, and move off weekends to Friday or Monday.
- `web` - Checklists: Tab nests the item being added under the previous one, Shift+Tab un-nests.
- `web` - Track time shows "Time on all tasks" and "Without subtasks"; subtask rows show their due
  date (set from the row), and phone subtask rows lose the empty indent.
- `web` - Calendar options: time format, weekends, week numbers and fade past tasks sit beside the
  hour lines and colour choices and stay in step with Settings; past blocks fade clearly, and the
  view and the browsed date survive a reload (today is followed).
- `web` - Search (Ctrl K): results are grouped as Lists, Folders, Spaces and Tasks with an icon and
  the location path; tasks of one name in one list (a recurring series) are a single result with
  the next date and a count; arrows, Enter and Escape work and the selection scrolls into view.
- `web` - Phone lists show the list name and an always-visible "+ Task".
- `web` - Calendar: the first scroll puts the working start 30 minutes below the top, or follows
  now when it is later; blocks use deeper fills of each list colour with readable dark text, and
  non-working hours are a flat darker tint. The Overview's timeline uses the same colours.
- `web` - List rows drag from anywhere with a mouse (phones keep long-press); Name shrinks to 200px
  and columns compact before the table scrolls sideways. Board cards show the parent task name.
- `web` - Undo toasts name the task and the change; recurrence ghosts open the series' task panel
  at a Repeat section with Edit series and Stop repeating; the series editor matches the app.
- `web` - Series: the Gym-style suggestion also counts a weekday that joined in two of the last
  three weeks (Tuesday no longer skipped); Set up opens an editor with the days, start time and
  duration, and a task's date editor can edit the days of an existing series later.
- `web` - Every place has an address (`#/calendar`, `#/today`, `#/folders/list/<id>/view/<viewId>`,
  `#/budget`, `#/reports`, `#/settings`, `/task/<id>` for the open task): reload keeps the place,
  Back closes the task panel first and then steps back through the app instead of leaving it.
- `web` - Phone: the calendar opens on Day unless another view was chosen on that device; one
  "Calendar options" control replaces the duplicate gear.
- `web` - Calendar: the first scroll leaves room above the working start so its label is whole,
  titles stay visible on blocks that cross the top edge, and 15-minute blocks are one legible
  line. The series suggestion floats over the grid and no longer shifts it after sync.
- `web` - Settings: working hours follow the 12/24-hour setting and the rate "effective from"
  date is typed and shown in the chosen Date format (with a picker).
- `web` - Timer: a typed duration such as 1h 30m ends now.
- `web` - Settings page redesigned as one column (max 720px) with Calendar and time, Labour and
  Sync sections. New synced app settings (key `app` in `budget_settings`, no migration): week
  start, 12/24-hour time, date format, working days and hours, show weekends and week numbers,
  fade past tasks; Rebuild local copy now sits in a collapsed Troubleshooting section.
- `web` - Calendar: non-working time is shaded from the working hours in Settings, the grid opens
  an hour before now (or at the working start), half-hour lines are quieter, blocks are chosen by
  height (one line with the start time, title and range, or two lines), with a 1px border, an
  ellipsis instead of a fade and no subtask, clock or priority icons. The status stripe widens on
  hover and is a button that opens the status picker; clicking the block opens the task. Future
  recurring occurrences are dashed, pale and one line, shown from today on.
- `web` - Recurrence inference: tasks with the same name in a list that keep a weekday and time
  pattern over the last 8 weeks (for example Gym, Mon-Sat 07:00-07:15) are offered as a series
  ("Gym repeats Mon-Sat 07:00-07:15, Set up", dismissible) on the calendar and through
  `SeriesSuggestionRow` for the task's date editor; Set up creates a local rule so the next
  occurrences appear as ghosts.
- `web` - Budget redesign: content up to 1120px with KPI cards (total, Labour teal, Software
  purple, Hardware blue) and a stacked category bar; compact aligned tables (renewals, labour by
  month, expenses grouped by category with colour dots and a subtotal, year comparison); amounts
  in whole euros everywhere (cents in the tooltip), labour hours as whole hours with the exact
  tracked time and rates in a month detail; "+ Add expense" as the last row of each group
  (inline, Enter saves, Escape cancels; a bottom sheet on the phone). Renewals offer "Record
  payment" (next occurrence paid today) and "Schedule" (planned on its due date) with "in N days".
- `web` - Labour settings component (hourly rate history "Effective from | Rate" with inline
  "Add rate change", and the labour scope as a Space/Folder/List tree with tri-state boxes and a
  summary) moved out of Budget for Settings; shared money and hour formatters in `lib/format`.
- `web` - ClickUp-style slash commands. Typing `/` at the start of a word opens a menu at the
  caret (flips above the soft keyboard, 40px rows on touch) with name, alias and icon, filtered
  by prefix or alias; Arrow keys, Enter or a tap choose, Esc closes, and the text is removed.
  Task commands: `/move` (`/m`), `/status` (`/s`), `/due` (`/d`), `/start` (`/sd`), `/today`,
  `/closed`, `/subtask` (`/-`), `/block` (`/b`), `/waiting` (`/o`), `/checklist`. They work in
  the quick-create name (list, board, calendar block; choices show as chips and apply on save),
  the task panel title and comments; the description also takes `/h1` `/h2` `/h3`, `/bul`,
  `/num`, `/check`, `/q`, `/co` and `/div`. The description continues lists on Enter, turns
  `[] ` into a checkbox, renders ordered lists, quotes, code blocks and rules, and `@@` links a
  task. Ctrl/Cmd+Enter creates the task; pasting several lines into an add line makes one entry
  per line
- `web`, `schema` - Budget page (wallet icon in the rail): year selector and category filter (All,
  Hardware, Software, Labour), KPI cards, labour by month (hours, rate, cost, source
  recorded/auto/adjusted, adjust action with note), an expenses ledger with add/edit/delete and
  undo, builds as expandable groups with subtotals, subscriptions with a repeat icon, "Next
  renewals" and one-tap "Mark paid / Add year", year-over-year totals by category, CSV export, and
  settings for the hourly rate (with valid-from, starts at 50 EUR) and the labour scope (default:
  the Sabbath space and everything below). Labour cost is tracked time in the scope (Europe/Madrid
  months) times the rate in force unless ClickUp recorded an amount; an adjustment overrides both.
  New synced tables `expenses` and `budget_settings` (migration 0010)
- `importer` - the ClickUp import fills `expenses` from the Budget list (idempotent, soft-deletes
  vanished rows); `import clickup --budget-only` rebuilds it offline from the stored list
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
- `web` - a left-rail Spaces button opens the explorer (spaces, folders, lists); a list opens its
  view, a folder or space opens its view or expands. The panel shows in the explorer only and
  remembers open or closed (Ctrl \ toggles). Every page header has a
  Search pill (Ctrl K hint) that opens the palette, and each breadcrumb is a button to that space,
  folder or list
- `web` - list view: a Sort control (name, dates, time tracked, custom fields; ascending,
  descending)
- `web` - list view column headers: hover shows the sort pill, a click opens Sort ascending,
  Sort descending, Clear sort, Calculate (Sum, Average, Min, Max, Range, Count; Earliest and
  Latest for dates; None), Hide column and Move to start/end; the active sort shows an arrow
- `web` - list view Group by popover on the group chip: field (None, Status, drop-down and label
  fields) and direction (Ascending/Descending; statuses follow their sequence)
- `web` - list view filter builder: Where/and rows of Field, Operator and Value for status, dates,
  time tracked and estimated, and drop-down, label, number, currency, formula, date, text and
  checkbox fields; active filters show as removable chips and as a count on the Filter button;
  text search stays separate
- `web` - list view changes (sort, filters, grouping and direction, hidden, moved and calculated
  columns, show closed) are saved in the synced views table, so phone and desktop agree; a
  location without imported views keeps them on the device. A ClickUp re-import overwrites them
- `web` - list rows: a hover "+" after the title (and Add subtask in the row menu) opens an
  inline row under the task; Enter adds the subtask and keeps the row for the next, Escape closes.
  A hover grip in the left gutter drags tasks: an accent line reorders, dropping into another
  status group changes the status, dropping onto the middle of a task makes it a subtask (never
  under its own subtask), Escape cancels; one undo step restores it. On phones the row menu has
  Add subtask, Change parent… and Move to…
- `web` - Task view redesign: a ~720px modal on desktop and a full-screen sheet with a sticky
  header on phones, one column. Header: previous/next, the Space / Folder / List breadcrumb
  (segments open the location when the host passes `onNavigate`), a Move button and a "..." menu
  (Move to…, Change parent…, Duplicate, Delete). Body: "Subtask of" link, a wrapping 22px title,
  Status, Dates on one line ("Today 10:30–11:30", "Tue 15 Dec 14:45 → Wed 16 Dec 09:00", 12-hour
  clock and week start from Settings) and one Track time control (play/stop and the total, which
  opens manual entry), then fields, description, a ClickUp-like Subtasks section (open count,
  progress bar, status circles, dates, inline Add subtask), checklists and time entries.
- `web` - Move picker as in ClickUp: Recents, then the Space > Folder > List tree with space
  avatars, folder and list icons and the current list checked; search keeps the ancestors of
  matches. "Change parent" lists the tasks of the same list (never the task or its subtasks)
  with "Remove parent". Moving a task takes its subtasks along; a moved subtask leaves its parent.
- `web` - One word-prefix matcher (`lib/match.ts`) for pickers and the Ctrl K search: "ti" finds
  "Time Blocking" but not "Functions", name-prefix matches rank first; archived and ClickUp-hidden
  locations and everything below them never appear in pickers or search.
- `web` - the date editor offers a detected series ("Gym repeats …, Set up") and "Set up repeating
  schedule" below the calendar
- `web` - Dates popover: Start and Due are two labelled rows, each with its day and one time
  field in the clock of Settings (type "07:00" or "7:15 pm"); no value is shown twice. Quick picks
  name the month ("Sat 2 Jan"), and Later shows its time in the chosen clock.
- `web` - Change parent: Recents (remembered), closed tasks hidden behind "Show closed (N)", and a
  second line on every row (parent, date, status) so repeated names like Gym can be told apart.
- `web` - Task panel: Add dates, Add description, Add subtask and Create checklist are bordered,
  full-contrast buttons with an icon and hover and press states.
- `web` - Budget on the phone: one toolbar row (year, category select, overflow menu with Export
  CSV) above a single "Rate / Settings" line; renewals are compact rows with a menu. Renewal
  actions read "Mark paid" and "Plan next", with tooltips (and menu captions) that say what each
  does.
- `web` - Every status change (calendar stripe, Overview, list, board, task view, bulk) shows a
  "Status changed" toast with Undo and goes on the Ctrl+Z stack; undo toasts show a "Ctrl Z" hint
  on desktop.
- `web` - Task view: Repeat has "Edit series" for every series (days, start, duration and when it
  recurs); time entry edits start with the duration selected (Enter saves, Escape cancels); a new
  checklist puts the cursor in its first item.
- `web` - Lists: custom field columns have Rename in their header menu; drop down and labels
  cells open with a search field (arrows, Enter, Escape); touch rows always show their "..."
  button, and the row menu names "Open in new tab".

### Changed
- `deploy` - Tailscale moved from `docker-compose.yml` to an overlay: an existing install sets
  `COMPOSE_FILE` (see the README) before its next `up`, and `TZ`, which is now UTC by default, to
  keep its backup time.
- `deploy` - The image compiles dependencies in their own layer, so a source change builds faster.
- `dev` - Pre-commit uses gitleaks 8.30.1 and accepts Compose's own YAML tags.
- `web` - Overview is the landing page; the rail reads Overview, Calendar, Folders, Budget,
  Reports with Settings at the bottom. `#/timer` is the phone's Track time page.
- `web` - Recurrence follows ClickUp: finishing a task reopens that same task on its next date
  with time, span and data kept, never one task per missed day; the next date is the first after
  now, weekly days and end counts or dates apply, and "skip to next date" has Undo.
- `web` - A rule that fires "when complete" waits in a Done-type status and moves on when the
  task enters Closed; cancelled counts as done; an on-schedule series moves on at completion.
- `web` - Stopping a timer under a minute keeps the entry (shown as "<1m") instead of discarding
  it, and a bare number typed as a duration is minutes, not hours.
- `web` - Dates read day first everywhere ("Sun 27 Dec 2026", "21 – 27 Dec 2026"); the American
  mm/dd/yyyy format is gone and a stored one reads as dd/mm/yyyy.
- `web` - Overdue: a date-only task is late from the next midnight, a timed one after its time;
  a start date alone never lists a task; cancelled blocks stay on the timeline, not in Now.
- `web` - Popovers and menus: a menu opened at the pointer puts its corner there and flips only
  when it must; selects open 4px under their control at least as wide. A wheel over a fixed
  layer closes it only when nothing inside can scroll.
- `web` - Toasts stack (at most three, each with its own timer and Undo, paused on hover), and
  Undo can take back one chosen entry.
- `web` - Tooltips stay quiet on a block that already shows its whole name and times, and while
  pressing, dragging, scrolling or typing; after a drag they wait for a real move.
- `web` - Startup shows the app, not a loading screen: pages keep their last data between
  visits, and only a new device's very first open waits for its data, then offers Retry if the
  server cannot be reached. A full resync keeps the old rows on screen until the new ones arrive.
- `web` - The list picker shows one flat, ranked list of matching lists with their path and the
  three most recent lists.
- `web` - Budget renewals: Record payment books the payment on the day it is made and keeps the
  renewal day (the next due date is the paid due date plus one cycle, migration 0014).
- `web` - Budget: labour hours are rounded up per rate segment and costed at that segment's rate;
  money reads in whole euros everywhere, CSV included (negative as `−€120`); there is no Other
  category; renewal due dates read `2027-01-01 · in 13 days`, warn-coloured within 14 days.
- `web` - Reports: durations read `25h 30m`; periods follow the Settings time zone and week
  start; cards can no longer be renamed, duplicated or regrouped one by one.
- `web` - task modal redesigned: a 760px modal (full-screen sheet on phones) with a header of
  breadcrumb, Move, "..." and close; the title; then actions (status and one primary Start,
  Stop or Switch timer naming the task it stops), properties (Dates on its own one-line row, then
  Tracked, Repeat and the list's custom fields in a two-column grid that turns to one column
  rather than cut a value) and body (description, subtasks, checklists, one "+ Subtask
  + Checklist" row)
- `web` - task modal: time entries live in the Tracked popover (edit, delete, Add time); Dates
  edits with the shared date and time inputs in the Settings formats; formulas read by their
  format (Price `€2,025`); the Move and Change parent pickers open beside their button (sheets on
  phones) and list "Recent" first
- `web` - a date picker opened inside a popover or sheet replaces its content with a back arrow
  instead of floating a second panel
- `web` - task modal: the Dates popover opens beside the row so Tracked stays visible; an empty
  time list opens at the working-day start; a typed time commits on Enter or leaving the field
  and the popover stays open; Delete shows "Deleted “name”" with Undo; the complete check is a
  filled green "Reopen task" button on done tasks; unset rating marks are rings
- `web` - popovers no longer close when a list inside them or the page behind (the calendar
  re-scrolling after an edit) scrolls; numbers in the modal, date and time inputs, the time list
  and the calendar are tabular
- `web` - drag and drop works with mouse and touch through pointer events (no HTML5 drag): list
  rows by their grip (reorder, drop into another status group, drop onto a row's middle to make a
  subtask, cross-list moves carry the subtree), board cards between and within lanes, and task
  panel subtasks; a finger long-presses (300ms) to lift without blocking scroll; the lifted task
  follows the pointer, scrollers autoscroll near their edges, Escape cancels, one undo per drop
- `web` - board: cards grow to fit their breadcrumb and title (no overlap), no priority flag;
  on the phone one lane fills the screen with snapping and a lane bar names and jumps to lanes;
  the active view tab scrolls into view
- `web` - Folders explorer: clicking a space, folder or list name opens it (its imported view,
  else a list of its tasks) and expands it; the chevron only folds, and on touch it is a visible
  target left of the icon
- `web` - list layout: the Name column takes the free width (at least 260px) and other columns
  widen to fit their header and footer calculation, so labels such as "Time tracked", "Sum" and
  "Earliest" show in full; on the phone subtasks indent 12px per level, capped at four levels
- `web` - calendar: 30 minute slots with 15 minute snapping, and week numbers follow one rule:
  week 1 is the Monday-start week containing 1 January (so 28 Dec 2026 starts week 1 of 2027)
- `web` - the task panel shows each date on one line ("Tue 15 Dec 14:45"), and no longer shows
  time estimate, time remaining, assignees, priority, tags or "Move to another list or parent"
  (the data and sync are unchanged); the Shift L tags shortcut is gone
- `web` - a location opens its imported ClickUp views (tab row only when there are several, last
  choice remembered per location) instead of the Calendar/List/Time Reporting tabs; list views
  follow the view settings (grouping, collapsed groups, columns and widths, closed and subtask
  visibility, filters, sort, footer calculations) and board views show a column per status; the
  calendar and reports open from the rail, or from the header icons on phones
- `web` - list and board are touch-friendly: sticky Name column, 40px hit areas, scrollable tabs
### Removed
- `web` - Today page and its Full day switch; the Overview replaces it.
- `web` - Phone folder drawer, its scrim and the "Open sidebar" button: Folders is a bottom bar
  page.
- `web` - Background mover for on-schedule series: a series moves on only when its task is
  finished.
- `web` - Board views: no Board tab, no board creation, imported boards are not listed. View
  tabs show only when a location has more than one view; "+ View" adds a list view.
- `web` - task modal: prev/next chevrons, the Fields heading and "No fields on this list.", the
  separate Time entries section, the subtask row play buttons and field label icons
- `web` - list view: group Move up/down and group header dragging (use Group by direction), the
  local sort, column and closed overrides (now saved in the view), and priority columns, groups
  and flags
- `web` - Favorites, the All Tasks sidebar row, the calendar Filter button and location scoping,
  the Show/Hide closed toggle and the "+ Task" button (tasks are created by selecting time)
- `web` - task view: the Task type chip, the "3m left" label, the comment composer, the
  activity side column, the maximize button and the second Start button under time entries
### Fixed
- `web` - Days and clock times follow the Settings time zone on a device set to another zone: date
  pickers and fields, Today and Tomorrow labels, date filters and groups, reminders and recurring
  previews no longer fall on the day before or after
- `timer` - A typed range such as `3pm-5pm` lands on the right day and hour on a device whose clock
  is in another time zone than Settings
- `web` - Completing a recurring task never brings back a day that the repair removed.
- `web` - A cached older build that advanced past routine rows pulls them again after the
  upgrade (the next pull starts from 0).
- `web` - A single date at 0:00 that has a time belongs to its own day, not the day before.
- `web` - A repeating task's copy created on another device is not created twice.
- `web` - phone sheets: every search field is full width and 44px high with 16px text; a menu
  row's check mark sits at the row's end
- `web` - task modal: Tracked opens a breakdown first (total, this task, subtasks, entries) with
  an explicit Add time; the manual-time form has a labelled Billable checkbox and keeps Save
  disabled until the entry lasts more than 0m; ratings use the field's own symbols with the
  value in words; on phones the status pill shows its full label and Mark complete sits in the
  status menu
- `web` - an edit made just before the tab or app closes still reaches the server: the page
  sends unsent edits with a keepalive request when it hides or unloads
- `web` - task modal: the time list opens at the field's time; on phones Move and Change parent
  show a back arrow to the task menu; subtask rows without a date show "–" instead of a stray
  icon
- `web` - checkboxes share one 16px look and get a 44px hit area on touch; numbers are tabular
  everywhere; tertiary text (#959595) reads at 4.5:1 or better on every surface
- `web` - deleting a space, folder or list writes it with its tasks in one local step, so the
  "Deleted “name”" toast with Undo appears at once even for hundreds of tasks; Undo and Ctrl+Z
  put every container and task back as it was
- `web` - Budget: the year select always shows the displayed year and lists every year with data;
  Plan next and Mark paid no longer jump to another year.
- `web` - Budget: a renewal's next due date follows its cycle from the due date, not the day it
  was paid; Mark paid on a subscription records the next occurrence on its due date.
- `web` - Settings: Last sync follows the date and time format settings.
- `web` - Overview: completed occurrences count as done in Routines (also after-completion series);
  Tracked this week total is the sum of the rows shown.
- `web` - Series: next occurrences use the series duration like the ghosts do, and the series
  summary shows that same duration.
- `web` - Checklist items reorder with the pointer drag engine (mouse from the grip, long press on
  touch) with an Undo toast and Ctrl+Z, so reordering works on phones.
- `web` - Rendered descriptions show disc and decimal markers with an indent for lists.
- `web` - Recurrence after completion keeps the task's own time instead of 00:00 and reads
  "Repeats every week after completion" (likewise for other units).
- `web` - Moving a task to another list from its panel updates the address to the new list.
- `web` - New spaces, folders and lists get the four statuses (TO DO, IN PROGRESS, CANCELLED,
  COMPLETE) even when the space imported only TO DO and COMPLETE; a duplicated list keeps its own.
- `web` - Task view on a phone: the status chip and its arrow, time entry rows, the entry form
  fields and Billable switch, the time total and empty field buttons are real 44px targets.
- `web` - The dates popover never runs past the screen: it scrolls inside, moves up when the
  repeat section opens, and keeps Save and Cancel in view.
- `web` - Calendar on a phone: a 44px zone at a block's left edge opens the status menu, and the
  "..." button is a 44px column at its right edge.
- `web` - Browser Back from a subtask returns to its parent task; Close still leaves both.
- `web` - Toolbar, header and menu popovers swallow the click that closes them everywhere (it
  could still start a row's timer).
- `web` - A fast one-move drag drops where the pointer is released, including onto Add Task.
- `web` - Copy link and Copy ID say "Copied!" or that copying failed, with a fallback on plain
  http; the phone date suggestion row is 44px and sets the date on tap.
- `web` - A new list shows its first status group with Add Task and "+ Task"; new tasks and
  inline subtasks go to the end, as in ClickUp; board drops below the last card land.
- `web` - Showing the Time tracked column no longer starts a timer: a click that closes a list
  popover stays on it, and only the play button starts timers.
- `web` - Single-key shortcuts never fire while a field has focus, and a new space, folder or
  list name field keeps the focus after its menu closes.
- `web` - Dates: a start after the due date clears the due date (and a due before the start clears
  the start) like ClickUp, instead of saving them inverted.
- `web` - Time entries: deleting one asks nothing and offers Undo; a new duration on an existing
  entry keeps its start and moves the end.
- `web` - Sync: a request that never answers times out after 20 s and retries, a run keeps going
  until edits made meanwhile are sent, and queued changes read "Waiting to sync" rather than "Up
  to date" with a pending count.
- `web` - imported ClickUp view filters: date ranges include their last day, chips read in words
  ("Due date is between 2024-01-01 and 2024-12-31", "Due date is in the next 1 year", "Status is
  closed") and the filter builder edits ranges and "next X years"; the closed status group matches
  ClickUp's closed type only (cancelled, a done status, is not closed)
- `web` - a list with no matching tasks says so with a Clear filters action (undoable), and empty
  status groups are hidden while a search or filter is active
- `web` - Budget costing: the rate in force on each time entry's day applies before the monthly
  total (a change on the 15th starts on the 15th); a month's labour is billed as the ceiled
  whole hours of its tracked time times the rate, split by each rate's exact share; recorded
  and adjusted months stay exactly as stored; stored rates must be above zero; euro totals no
  longer add other currencies (shown apart); "Add 2027" became "Record payment" and "Schedule".
- `web` - list dates read as ISO `2025-12-04` like ClickUp's (cells and the footer "Earliest")
- `web` - on phones the list's Name column is wider, location and parent labels are hidden and a
  row shows its "..." button only after it is tapped; long press (or right click) opens the menu
- `web` - list roll-ups match ClickUp: a parent row shows time tracked and its formulas (Price)
  over its whole subtree, the footer sums the top level rows once, and expanding, collapsing or
  hiding closed subtasks never changes a total (Coding: Release - Current 12,968 and 259h 22m;
  RELEASED 22,196, 65,104, 0, footer 87,300 and 1746h); other fields count every task of the
  group once. Time sums round to the nearest minute; status groups follow ClickUp's direction
- `web` - list footer: one calculation row per group, directly under its last task and apart
  from Add Task; each calculation is one line (grey label, white value) that never wraps.
  Numbers and their headers are right-aligned with tabular digits
- `web` - list status: a task whose ClickUp status no longer matches its status (completed in
  Block) is grouped, sorted and filtered by its current status; tasks added in a status group
  keep that group's ClickUp status
- `web` - phones: a search button in the header, calendar opens on a day and long-press takes 350
  ms, no week numbers in the month view, 40 px touch targets, no keyboard hints or auto-focused
  pickers on touch, task picker shows location and day, Force full resync sits apart,
  apple-touch-icon added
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
  at 02:30 Europe/Madrid, bind mounts under `/srv/docker/block/` and the prebuilt `block:beta`
  image
- `schema` - SQLite data model as an embedded sqlx migration: containers, items, time entries,
  tags, checklists, custom fields, comments, attachments and the `clickup_raw` layer
- `import` - `block import clickup`, a re-runnable ClickUp importer: hierarchy including archived
  spaces, tasks and subtasks, custom fields, tags, checklists, attachments, comments with replies
  and time entries in 30-day windows
- `client` - ClickUp client with a request throttle, 429 wait until `X-RateLimit-Reset` and
  bounded retries with backoff
- `docker-compose.dev.yml` - `dev` service that runs every cargo command in the Rust image
