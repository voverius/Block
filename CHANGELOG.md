# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).


## [Unreleased]
### Added
- `web` - Lists and boards: view tabs always show, with "+ View" (List or Board) and a tab menu to
  rename, duplicate, set as default or delete; views made in Block sync like imported ones.
- `web` - Lists: row checkboxes (hover, shift-click ranges, select a whole group; Select in the
  row menu on phones) and a bulk bar for status, dates, move, archive and delete, one undo step.
- `web` - Lists: the status icon and Status column open the location's statuses; date, drop
  down, labels, number, money and text cells edit in place; Time tracked has a separate play
  button and "Add time" opens a manual entry. Columns reorder by dragging the header and resize
  from its edge.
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
- `web` - Phone: the timer is a centre button in the bottom nav (elapsed time and stop while it
  runs); the floating button stays on desktop. Phone lists show the list name and an always-visible
  "+ Task"; Today's timeline no longer scrolls inside the page and Start is the primary action.
- `web` - Calendar: the first scroll puts the working start 30 minutes below the top, or follows
  now when it is later; blocks use deeper fills of each list colour with readable dark text, and
  non-working hours are a flat darker tint. Today's timeline uses the same colours.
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
  "Calendar options" control replaces the duplicate gear. The timer button tucks away while
  scrolling down and returns on scroll up or rest; scroll areas leave room below. Today runs Now,
  Overdue, a compact timeline, Routines, Tracked this week; the timeline shows "N earlier/later"
  and the planned total names its block count.
- `web` - Calendar: the first scroll leaves room above the working start so its label is whole,
  titles stay visible on blocks that cross the top edge, and 15-minute blocks are one legible
  line. The series suggestion floats over the grid and no longer shifts it after sync.
- `web` - Settings: working hours follow the 12/24-hour setting and the rate "effective from"
  date is typed and shown in the chosen Date format (with a picker).
- `web` - Timer: the floating chip drops the "left" text; stopping under a minute discards the
  entry ("Under a minute, not saved", Undo); a typed duration such as 1h 30m ends now.
- `web` - Navigation: the rail reads Calendar, Today, Folders, Budget, Reports with Settings
  pinned at the bottom, and Calendar is the landing page (names match everywhere: Calendar,
  Today, Folders). The healthy-state sync icon is gone; a small labelled state ("Offline",
  "3 pending", "Sync failed") appears only when there is something to act on and opens Settings.
  On the phone a bottom bar carries the five destinations; Search and Settings stay in the header
  and the timer button sits above the bar and the safe area.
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
- `web` - Today: a proportional timeline card (48px hour gutter, half-hour lines, working-hour
  shading, blocks sized by duration, overlaps side by side, a now line on the same scale) windowed
  to working hours with a Full day switch, a Now button and the planned/tracked totals underneath;
  the other cards size to their content and the timeline comes first on the phone.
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
- `web`, `schema` - Budget page (wallet icon in the rail, phone drawer and header): year selector
  and category filter (All, Hardware, Software, Labour), KPI cards, labour by month (hours, rate,
  cost, source recorded/auto/adjusted, adjust action with note), an expenses ledger with
  add/edit/delete and undo, builds as expandable groups with subtotals, subscriptions with a repeat
  icon, "Next renewals" and one-tap "Mark paid / Add year", year-over-year totals by category, CSV
  export, and settings for the hourly rate (with valid-from, starts at 50 EUR) and the labour scope
  (default: the Sabbath space and everything below). Labour cost is tracked time in the scope (Europe/Madrid
  months) times the rate in force unless ClickUp recorded an amount; an adjustment overrides both.
  New synced tables `expenses` and `budget_settings` (migration 0010)
- `importer` - the ClickUp import fills `expenses` from the Budget list (idempotent, soft-deletes
  vanished rows); `import clickup --budget-only` rebuilds it offline from the stored list
- `web` - Home is the landing page (rail Home button, phone drawer Home entry and header icon): a
  cockpit with a Now card (running timer with location, elapsed time and Stop, or a task picker to
  start one, plus the next block today), Today's timed blocks tinted by space with planned and
  tracked time and a current time marker, a "planned · tracked" day summary, Overdue and due today
  (complete, move to today, "Reschedule all to today" with undo, collapse remembered), Routines
  (this week's done/total per recurring series), tracked hours this week by space (Monday first).
  Space chips (All, Work,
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
- `web` - a left-rail Spaces button opens the explorer (spaces, folders, lists); a list opens its
  view, a folder or space opens its view or expands. The panel shows in the explorer only and
  remembers open or closed (Ctrl \ toggles; on phones it is the drawer). Every page header has a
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
- `web` - Every status change (calendar stripe, Today, list, board, task view, bulk) shows a
  "Status changed" toast with Undo and goes on the Ctrl+Z stack; undo toasts show a "Ctrl Z" hint
  on desktop.
- `web` - Task view: Repeat has "Edit series" for every series (days, start, duration and when it
  recurs); time entry edits start with the duration selected (Enter saves, Escape cancels); a new
  checklist puts the cursor in its first item.
- `web` - Lists: custom field columns have Rename in their header menu; drop down and labels
  cells open with a search field (arrows, Enter, Escape); touch rows always show their "..."
  button, and the row menu names "Open in new tab".

### Changed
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
  target left of the icon, so a list inside a folder can be reached in the phone drawer
- `web` - list layout: the Name column takes the free width (at least 260px) and other columns
  widen to fit their header and footer calculation, so labels such as "Time tracked", "Sum" and
  "Earliest" show in full; on the phone subtasks indent 12px per level, capped at four levels
- `web` - Home: the Today card matches the height of the right column and the timeline fills it;
  Overdue and due today has one header (sub-labels only when both groups have tasks), overdue rows
  show how many days late, due-today rows no date; "This week" is "Tracked this week"; the active
  rail button is a tinted tile with a visible icon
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
- `web` - list view: group Move up/down and group header dragging (use Group by direction), the
  local sort, column and closed overrides (now saved in the view), and priority columns, groups
  and flags
- `web` - Favorites, the All Tasks sidebar row, the calendar Filter button and location scoping,
  the Show/Hide closed toggle and the "+ Task" button (tasks are created by selecting time)
- `web` - task view: the Task type chip, the "3m left" label, the comment composer, the
  activity side column, the maximize button and the second Start button under time entries
### Fixed
- `web` - Budget: the year select always shows the displayed year and lists every year with data;
  Plan next and Mark paid no longer jump to another year.
- `web` - Budget: a renewal's next due date follows its cycle from the due date, not the day it
  was paid; Mark paid on a subscription records the next occurrence on its due date.
- `web` - Settings: Last sync follows the date and time format settings.
- `web` - Today: completed occurrences count as done in Routines (also after-completion series);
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
- `web` - "On schedule" recurrence works like ClickUp: completing a task no longer creates or
  reopens the next occurrence at once; the series moves on a minute after the completion, or when
  the next occurrence's day arrives, completed or not (a ghost until then).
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
  entry keeps its end and moves the start; a bare number is hours ("45" is 45h, as in ClickUp);
  list cell timers also discard stops under a minute.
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
