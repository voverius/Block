# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).


## [v0.9.0] - 2026-12-31
### Added
- `sports` - an overview with the next workout, food, calories burnt, history, weight and lifts, in
  an order you choose
- `sports` - push, pull and legs workouts that rotate, and own ones built from the exercises
- `sports` - logging one exercise at a time, with a swap for a machine that is taken
- `sports` - a list of exercises by muscle and equipment, with drawings and a link to a guide,
  shared by everyone, where deleting one hides it for you alone
- `sports` - cardio of any kind added after it is done, and a calendar of all workouts
- `sports` - a finished workout fills the Gym block of that day
- `food` - meals, drinks and big days logged with a few taps, with rings for calories, protein,
  carbs and fat
- `food` - half of what a workout burnt is added to the day's calories, with the sum shown on demand
- `food` - meals sorted by breakfast, lunch, dinner, snacks and dessert, with names of four words at
  most
- `food` - recipes are shared by everyone and say who added them, while each person's food log stays
  their own
- `food` - a goal to lose, maintain or build, own diets, and a plan for the next 14 days
- `food` - weigh-ins with the expected weight and a forecast of two weeks
- `garmin` - each person enters their own Garmin key in Settings, and Block fetches their days,
  activities and weight every hour
- `garmin` - activities stand in the workout history, and give a workout logged that day its figures
- `garmin` - `block import garmin` takes older days from another program's Garmin database
- `import` - `block import food` loads the owner's own recipes, and `block drawings` fetches the
  exercise pictures ahead

### Changed
- `navigation` - Sports stands in the phone's bottom bar, and Budget and Routines are under More

## [v0.8.0] - 2026-12-31
### Added
- `account` - your Google picture shows in Block once you link or sign in with Google, unless you
  chose or removed one yourself, and "Use Google picture" in Settings brings it back
- `sign-in` - someone else guessing at your password no longer keeps you waiting in a browser where
  you have signed in before
- `sign-in` - after twenty wrong passwords a visitor has to wait, whatever names they try
- `hosting` - `BLOCK_TUNNEL_FROM` says where the Cloudflare tunnel connects from, for that limit

### Fixed
- `sign-in` - trying thousands of made-up names no longer clears the wait of a real one

## [v0.7.0] - 2026-12-31
### Added
- `sign-in` - everyone can sign in with their name and a password, at any address of Block
- `sign-in` - a password is set and changed in Settings, and the owner's first one turns signing in
  on for everyone
- `sign-in` - a Google account is linked to your account in Settings, and either one signs you in
- `sign-in` - `block people password` gives someone a new password when theirs is forgotten
- `sign-in` - wrong passwords make the next try wait, longer every time
- `sign-in` - Sign out asks who is next to sign in, and takes the place of Switch user

### Changed
- `sign-in` - signed out, or with an expired sign-in, a device shows only the page to sign in on
- `sign-in` - that page always shows first, also when Google is the only way in
- `hosting` - the tunnel and cloud overlays start once the owner has a password, also without Google

### Fixed
- `hosting` - the copy made before an upgrade can be read only by its owner
- `sign-in` - behind Cloudflare Access, a sign-in that ran out can be renewed: the app on the device
  caught the last step of it, so it stayed signed out, on its old version and without syncing
- `sync` - when the sign-in has run out, Block asks to sign in instead of saying "Offline"
- `reminders` - devices signed out by a new password get no more reminders
- `search` - the Ctrl K hint no longer wraps in a narrow window

## [v0.6.0] - 2026-12-31
### Added
- `sign-in` - optional Google sign-in, which stays signed in while the app is used
- `sign-in` - signing in lets you pick the Google account
- `sign-in` - home addresses listed in `BLOCK_OPEN_HOSTS` never ask to sign in
- `sign-in` - a signed out device keeps its data and queued changes, and sends them after signing in
- `people` - several people can use one Block, each with separate tasks, time, budget, settings and
  reminders
- `people` - `block people` adds, renames and lists them, without a restart
- `people` - at home a device asks once who is using it, elsewhere the Google account decides
- `people` - an avatar with a menu shows who is using Block, under Settings or in the phone header
- `people` - everyone chooses their own name and colour in Settings, under Account
- `people` - tapping the avatar in Settings sets a picture, which shows wherever the avatar does
- `people` - a picture is cut and made small on the device, so where it was taken is never sent
- `people` - Budget, Reports, the Library and the Desk are the owner's, and everyone else has
  Overview, Calendar, Folders, Timer and Settings
- `navigation` - Routines stands in the phone's bottom bar for those without a Budget
- `people` - Switch user opens over the page and can be cancelled without losing anything
- `people` - switching sends unsent changes first and ends the reminders of who was there before
- `settings` - the signed in account and Sign out, or who is using this device and Switch
- `settings` - expense categories and the year view list are settings of each person
- `settings` - public holidays in the calendar can be turned on or off
- `folders` - empty spaces and a new Block show the next step: a first space, then a first list

### Changed
- `hosting` - the tunnel and cloud overlays refuse to start until Google sign-in is set up
- `hosting` - the database is copied to `data/before-<version>.db` before each upgrade
- `hosting` - `block restore` puts a backup in place and keeps the database that was there
- `desk` - with several people only the owner sees it, answers there and is notified
- `desk` - signing out takes its questions and notifications off the device
- `desk` - agents report with their token also where Block asks to sign in
- `agents` - without `BLOCK_AGENT_TOKEN`, `/api/agent` asks to sign in wherever Block does
- `sync` - only the owner's devices sync with a server that does not know several people
- `sync` - unsent changes survive when the server's database is replaced
- `settings` - a new person starts with the time zone of their browser and no holidays or rates
- `reports` - the years go back to the first tracked time
- `calendar` - suggestions to repeat a task stay dismissed on every device

### Fixed
- `reminders` - one unreachable device no longer holds up the reminders of the others
- `sync` - the same new tag or status on two devices no longer stops a device from syncing
- `settings` - two devices that change different settings both keep their change
- `settings` - a slow first sync on a new device no longer resets the settings

## [v0.5.0] - 2026-12-30
### Added
- `library` - a page for books, movies and shows: what to read next, your queue, what to get,
  what is new, what you read and watched, and every number of the ranking
- `library` - Read and Watched list what you finished, with your rating, the date and an overview by
  year that shows what you read most, liked most and rated best; books also say their price, how
  long they took and what your rating changed in your taste
- `library` - filter books by your own genres or by the ones from Goodreads, also from the search
  field and with a tap on a genre of an opened card
- `library` - switch off what one book's rating changed for its author or a genre, when you disliked
  the book but not its subject
- `library` - with the address of your Jellyseerr set, movies and shows link to it
- `agents` - `/api/agent` lets a daily run send its files, see what is missing and look up titles,
  and explains itself at that address
- `agents` - `BLOCK_AGENT_TOKEN` closes that address to anyone without the token
- `import` - `block import reading` takes over the Recommendations page with its marks and settings

### Changed
- `design` - what is selected has a clearer shade, always mixed from your accent, on every page

## [v0.4.0] - 2026-12-30
### Added
- `desk` - a page with what your coding agents do and which of their questions wait for you: open a
  question to approve it, pick an answer or write one
- `desk` - every agent stands under the thread and project it works for, with counts of what is for
  you and who is busy
- `desk` - threads of a Claude project report themselves, and Open chat leads to them
- `desk` - a phone or computer that you allow gets a notification for each new question, which goes
  away once it is answered
- `desk` - your own name and logo on the page
- `hosting` - `BLOCK_DESK` turns the Desk on, `BLOCK_AGENT_TOKEN` keeps the agents' side closed, and
  without them nothing of it shows

### Changed
- `design` - a page that grows past the window no longer moves sideways when its scroll bar appears

## [v0.3.1] - 2026-12-30
### Fixed
- `calendar` - the calendar opens on 6:00 to 20:00 whatever the working hours
- `settings` - working hours are 7:00 to 18:00 by default again, and only shade the calendar


## [v0.3.0] - 2026-12-30
### Added
- `calendar` - blocks that come from ClickUp carry a small ClickUp mark in the top right corner
- `navigation` - the phone menu lists every page, in the order of the desktop sidebar

### Changed
- `lists` - completing a task also completes its open subtasks, and one Undo brings all back
- `calendar` - zoom moves in steps of 10%
- `calendar` - the day runs from 6:00 to 20:00 unless set otherwise
- `calendar` - on phones the week number stands left of the arrows
- `overview` - zoom and display options line up with the right edge of the calendar
- `lists` - group headings take less height
- `lists` - on phones the row of view options leaves while scrolling down

### Fixed
- `budget` - the frozen totals keep their distance from the toolbar while scrolling

## [v0.2.0] - 2026-12-30
### Added
- `settings` - choose what Home is: Overview, Calendar, Budget, Reports or any space, folder or
  list, opened by the logo and when the app starts
- `calendar` - zoom out until the whole day fits the screen
- `lists` - adjust the width of the Name column

### Changed
- `lists` - click a column heading to sort by it and again to reverse, with the column menu on
  right click, long press or the arrow
- `lists` - Add Task and the totals share one highlighted row
- `lists` - completed subtasks show whenever completed tasks do
- `calendar` - one unbroken line marks the current time, without the time beside it
- `budget` - expenses, parts and monthly payments are indented under their group
- `budget` - shorter card titles

### Fixed
- `calendar` - the period, zoom and scroll position stay as left when changing pages
- `calendar` - the day name of a public holiday is red like its date
- `calendar` - Month colours weekends and public holidays like Week does
- `lists` - on phones the subtask count opens the subtasks, not the status menu
- `lists` - resizing a column with quick arrow key presses no longer loses steps
- `lists` - quick changes in a new list no longer leave several List views
- `lists` - a second click on a column arrow closes its menu
- `calendar` - a calendar or overview left open overnight moves on to the new day
- `navigation` - long folder paths shorten in narrow windows instead of overlapping
- `navigation` - on phones the top bar no longer hides when the calendar opens

### Removed
- `folders` - task counts in the sidebar

## [v0.1.0] - 2026-12-29
### Added
- `overview` - home page with a day timeline on desktop, the current or next task, overdue and
  due today, routines and time tracked this week by space
- `calendar` - day, 4 day, week and month views with zoom and foldable hours, with blocks created,
  moved and resized by dragging or long press
- `calendar` - previews of future recurring tasks that open the real task
- `calendar` - options for weekends, week numbers, fading past tasks and block colour by space,
  list or status
- `calendar` - bundled public holidays of one Spanish municipality for 2026 and 2027, linked to the
  official source
- `timer` - start and stop from the header, a phone page or a task, with the running time in the
  tab title
- `timer` - add and edit time entries with notes, tags and a billable switch, and browse history
- `tasks` - task panel with dates, markdown description, subtasks, checklists and custom fields
- `tasks` - waiting and blocking relations by slash command, plus imported links and attachments
- `tasks` - rename, move, duplicate, archive or delete, and paste several lines as subtasks or
  checklist items
- `recurring tasks` - repeat every number of days, weeks, months, quarters or years, or days after,
  with weekday, month day and weekend rules and an optional end
- `recurring tasks` - reopen the task or create the next one when it is completed or done, skip a
  date or stop repeating
- `routines` - habits with weekly goals, check-ins, skips, consistency, runs and an archive
- `lists` - table view with grouping, multiple sort rules and filters that match all or any rules
- `lists` - show, hide and move columns, edit cells in place and show column calculations
- `lists` - select many rows to move, set dates, archive or delete, and reorder by drag and drop
- `lists` - several saved views per list, each renamed, duplicated or deleted from its tab
- `custom fields` - dropdown, labels, text, date, number, money, checkbox, rating, website, email
  and phone fields
- `statuses` - editable status sets with names, colours and meanings
- `folders` - spaces, folders and lists with colours, icons, favourites and archiving
- `budget` - yearly labour, software and hardware spending, paid or planned, with CSV export
- `budget` - monthly and yearly subscriptions with price changes, skipped payments, cancelling and
  splitting a yearly charge into monthly payments
- `budget` - hardware builds made of parts
- `budget` - labour cost from tracked time and a euro hourly rate history, adjustable by month
- `reports` - tracked time per period, overall by space and by project, with drill down
- `reports` - add, move, resize and remove periods, and export CSV on desktop
- `search` - find tasks and places and jump to pages with Ctrl K
- `shortcuts` - keyboard shortcuts for creating tasks, views and dates, listed with the ? key
- `slash commands` - type / in text fields to set status, dates or list, add blocks and formatting,
  and type @@ in a description to mention a task
- `undo` - undo recent changes from a notice or with Ctrl Z
- `phone` - bottom bar layout with a menu for reports, routines, search and settings
- `notifications` - reminders at a chosen time or before the start or due date, delivered by web
  push when the app is closed
- `settings` - accent colour, week start, clock and date format, time zone, working days and hours,
  labour, sync and the app version
- `offline` - installable app over HTTPS that keeps a local copy, works without a connection and
  syncs changes later, with a button to rebuild the copy
- `updates` - the app reloads into a new version when idle or offers a reload, and the server
  refuses writes from builds older than it accepts
- `clickup import` - command line import of spaces, lists, tasks, custom fields, tags, checklists,
  attachments, comments, time entries, views and the budget list
- `clickup sync` - temporary desktop button that pulls changes from ClickUp, newest change wins
- `clickup sync` - needs `CLICKUP_TOKEN`, and tasks deleted in ClickUp are not detected
- `api` - health, incremental sync, ClickUp sync and web push endpoints over a SQLite database
- `docker` - one command Docker Compose setup on port 8080 with a health check and no login, so
  keep it on a trusted network
- `tailscale` - compose overlay that serves the app over HTTPS inside your tailnet
- `cloudflare` - compose overlays for a Cloudflare tunnel with no published port
- `backup` - nightly database backups kept for 30 days plus the first of each month, and a script
  and timer to pull copies to another machine
- `ci` - GitHub Actions checks for secrets, web and server code, dependency audits and compose
  files, install and browser tests, and a version check with a tagged release for each version
