# Architecture
Block is one Rust server with one SQLite database and a web app that keeps its own full copy of the
data.
This page explains how the parts fit together and why, for whoever changes them.

## Parts
The server only stores and syncs rows. Everything the user sees is computed in the browser, which is
why the app works without a connection.

| Part | Where | What it does |
| --- | --- | --- |
| Server | `src/server.rs`, `src/sync.rs` | JSON API, sync and the static web app (Axum) |
| Database | `src/db.rs`, `migrations/` | opens the SQLite file and brings its schema up to date |
| Sign-in | `src/login.rs` | Google sign-in, sessions, the guard over `/api` and whose request |
| People | `src/people.rs`, `src/picture.rs` | who this install is for, and how they show |
| Reminders | `src/push.rs` | sends due reminders to subscribed browsers through Web Push |
| Backup | `src/backup.rs` | consistent copy with `VACUUM INTO`, which copies to keep, and restore |
| ClickUp | `src/clickup/`, `src/clickup_sync.rs` | the importer and the Sync button |
| Library | `src/library/` | what agents write and read, and the import of the old page |
| Food | `src/food.rs`, `src/diet.rs` | meals an agent logs, the diet of a day and the food import |
| Garmin | `src/garmin/` | fetches the Garmin data of each person, and imports older days |
| Drawings | `src/drawings.rs` | exercise pictures, fetched once, recoloured and kept |
| Desk | `src/desk/`, `deploy/desk-sender.py` | what the owner's coding agents do and ask |
| Commands | `src/cli.rs` | `block serve`, `backup`, `restore`, `people` and both imports |
| Web data | `web/src/data/` | the browser's database (Dexie), local writes and the sync client |
| Web logic | `web/src/lib/` | pure functions with their unit tests: dates, recurrence, reports |
| Web screens | `web/src/ui/` | React components |

`src/clickup/` splits into `client` (HTTP, throttle, retries), `parse` (tolerant ClickUp values and
status mapping), `store` (upserts), `budget` (expenses from the budget list) and `import`, which
orchestrates them.

## Data
Ids are UUIDv7 text and timestamps are milliseconds since the epoch in UTC. Every table that syncs
has `created_at`, `updated_at` and `deleted_at`, and a delete only sets the last one, so it reaches
the other devices like any edit.

Imported rows carry a `clickup_id`, which is NULL for rows made in Block, and every fetched object
is kept verbatim in `clickup_raw`. That table never leaves the server.

The schema lives in `migrations/` and is applied when a command opens the database. An applied file
is never edited: a change is a new file. When a database that is in use needs one, `db::open` first
copies it to `before-<version>.db` beside it, and stops when that fails.

A new synced table needs a `person_id`, a `rev` column with the triggers of migration 0030 and an
entry in `sync::TABLES`. A table that everyone shares has no `person_id` and is entered there as
`common`. `tests/schema.rs` fails for a table that is neither somebody's, nor on its short list of
common ones, nor on its list of the server's own.

### Pages
`web/src/lib/pages.ts` lists every page and says which are the owner's alone: Budget, Reports, the
Library and the Desk. The navigation, the search palette, Settings, the choice of home and every
link read that list, so a new page is one line there. Anyone else's link or stored home that leads
to such a page opens Overview, and nothing they stored is deleted. What belongs to one elsewhere
asks `mayOpen`, such as the Labour settings, Billable on a time entry and the Money type of a new
field.

Hiding Budget, Reports and the Library protects nothing, as each person has rows of their own. The
Desk is different: the server refuses it.

### Settings
What a person chose in the app is a row of the synced table `settings` for each choice, so two
devices can change different ones without undoing each other. The id is the name of a field of
`Settings` in `web/src/lib/settings.ts`; a later part of Block puts its own name before it, as in
`food.kcal`. Values that only make sense together, such as the two ends of the working day, share a
row.

Only a changed setting is written. A default never is, so a missing row means the default of
the version that reads it, and a row that a version does not know or cannot read is left as it is.
The one value a device adds by itself is the time zone of its browser, once it has everything the
server holds and no zone is among it.

Until a device has pulled everything once with this version, it does not know what the server
holds, so Settings and Budget wait and nothing of them can be changed (`web/src/data/pulled.ts`).
An open tab of an older version shares the browser database: how far the pull has come is kept under
keys that it does not move, and what it still changes in its own settings row is taken over.

Defaults suit anyone. A value that is right for one person only belongs in their rows, never in the
code. Labour rates and scope, expense categories, subscriptions and lists organised by year are
data of their own in `budget_settings`. Zoom, open panels and sorting stay on the device.

## People
Everyone who uses an install is a row of `people`, one of them the owner. The row is there from the
start, without a name, so an install for one person has the same shape as one for ten. The server
reads the table on every request. `block people` ([Hosting](hosting.md#several-people)) adds people
and is the only way to change an email: where nobody signs in, changing it in the app could let
someone in from outside. Everyone changes their own name and colour in the app, with
`PATCH /api/me`. Colours are the six of `COLORS` in `src/people.rs`, which are also the accents.

A picture takes the place of the letter on that colour. The browser cuts out the middle, makes it
256 pixels wide and encodes it anew (`web/src/lib/picture.ts`), so what a camera adds, above all the
place, never leaves the device. Every answer with a person has its hash, which is also in its
address, so a picture can be kept for good and shows without a connection.
`people.picture_from` tells one that follows the Google account, renewed at each sign-in with it
(`login/google_picture.rs`), from one the person chose or removed. The server fetches it itself, and
only from `googleusercontent.com`.

At home the table is told without a sign-in, so it holds only what identifies someone. Anything
else about them, such as measurements or units, is a setting.

Every synced table is keyed by `(person_id, <its key>)`, and its foreign keys include the person, so
a row cannot point at someone else's. Two people may therefore hold the same id. `person_id` has no
default and never travels: a push is stamped with the person of the request, and a pull gives only
their rows. **Every statement on such a table names the person**, updates and lookups by id
included.

The rest belongs to the server: `people`, `login_sessions`, `known_devices`, `push_vapid`,
`rev_counter`, `db_meta`, `clickup_raw`, `desk_threads` and `desk_told`. All people share one
revision counter and one `db_id`.

The guard of `src/login.rs` picks the person of every data route:

- With a session, it is the person of the signed-in email. An email that is nobody's any more ends
  the session at its next request
- At a home address or with login off, it is the one in the `X-Block-Person: <id>` header
- With several people the header is required everywhere, session or not. A missing or unknown id,
  or one other than the session's, answers 409 `{"error": "person"}` with nothing read or written.
  With one person it may be left out
- An `<img>` cannot send that header, so for a picture alone the address names the person. A session
  still opens only its own
- The drawings under `/api/drawings` load the same way and are nobody's, so they need the sign-in
  and no person. The address names their colour; the server only makes those of the owner's accent
  ahead of time

So a session can never read or write another person, while at a home address the header is only a
choice, not a protection.

On a device each person has a browser database of their own, `block` for the owner and `block-<id>`
for anyone else. A page belongs to one person until it reloads (`web/src/lib/person.ts`), while
their name and colour follow the server, asked when the page is shown and every few minutes. When
the person a device knew is gone, it asks who is
using it and opens nobody's data by itself.

Switch user asks the same over the running app, which goes on syncing until someone else is chosen.
Then unsent changes are sent and the browser gives up its reminders, for 3 seconds at most, before
the page loads again as the other person. What could not be sent stays in the copy of who made it.

A server from before people ignores the header and would mix the owner's data with anyone else's.
So a page of someone who is not the owner asks `/api/auth/session` before every sync, and pushes,
pulls and registers for reminders only while the answer names them (`isServed` in
`web/src/lib/person.ts`). Without that answer it works like offline, and goes on by itself later.

ClickUp is imported for the owner (403 for others). The reminder push runs for each person on its
own, with a 10 second limit on each request, and joins their reminders with their own
subscriptions only. A browser has one row, which goes to whoever subscribed last, and a tick checks
before each send that it is still there.

### Library
Books, movies and shows sync like everything else, in three tables with one writer each:

| Table | Written by | Holds |
| --- | --- | --- |
| `titles` | the agent's daily run | facts: name, rating, state, genres, about |
| `title_marks` | the app | the person's queue and answers to recommendations |
| `library_state` | both, a row each | `settings` of the person, `run` of the agent |

Every row belongs to a person. The page is the owner's alone, and agents and `block import reading`
read and write the owner's rows.

So a run can never undo a choice, and a choice never waits for a run. A run sends its whole file;
the server writes only the rows that differ, so a device pulls only those. Ranking is computed in
the browser (`web/src/lib/library/`), which is why a changed setting shows at once and offline.

### Sports and food
The exercises, foods and recipes with their ingredients are common: one row each, which everyone
sees and may change. What a person hides is a row of theirs in `exercise_marks` or `recipe_marks`,
so deleting one takes it from their lists alone. Every other sports and food table is keyed by
person, what was eaten first of all.

`recipes.created_by` is whoever sent the recipe first. The server sets it and ignores what a row
claims. The app names them on a home-made meal of someone else, and the session answer carries
`names` for that, as someone signed in is told of no other person in `people`.

The workout plans and templates that ship with Block (`src/catalogue.sql`) are rows of each person,
with the same ids for everybody. `db::open` adds the missing ones for everyone and `People::add` for
a newcomer. A row that is there is left alone, a deleted one included, so a later change to the file
reaches only rows that are new.

Food that comes from outside is the owner's: the agent's food routes, and the recipes of `block
import food`, which are shared and say so.

### Garmin
Each person enters the key of their own Garmin account in Settings. It lies in `garmin_accounts`,
which never syncs, and no answer contains it.

- A new key brings the last 365 days, in windows of 180. After that the server fetches the last 7
  days every hour, one person at a time
- Garmin refusing the key stops the fetching until a new one is entered, and Settings and Sports say
  so. Any other failure is tried again the next hour
- The browser makes workouts of the activities (`web/src/data/garminMatch.ts`), walks aside. One of
  the last 14 days joins a workout logged that day or fills the day's Gym task. An older one only
  fills the history
- Disconnecting deletes the key and keeps what was fetched
- `block import garmin [--person <id>] <file>` takes older days from another program's database, for
  the owner unless told otherwise

### Desk
The Desk shows agents that run on the owner's computer, which Block cannot reach. So the sender on
that computer makes every call: it sends the state, and waits in a long request for presses.

- It is the owner's alone. `/api/desk` and `/api/desk/press` answer anyone else 403
  `{"error": "owner"}`, notifications go to the owner's browsers, and other people's pages never ask
- An agent is no person and has no session. The routes under `/api/agent/desk` therefore stand
  beside the login guard and not behind it, closed by `BLOCK_AGENT_TOKEN`, which opens nothing but
  `/api/agent` and `/api/food`
- The state lives in the server's memory only. It is never in the database, a backup or `/api/sync`,
  and the sender fills it again within seconds of a restart
- A press waits for the computer's own answer before the page calls it saved. One that nobody took
  in time is dropped, never delivered late
- Someone looking at the page makes the sender report every 2 seconds instead of every 30. The
  server calls a state old after 10 and 45 seconds, and the page then says from when it is
- The browser inside the Claude desktop app drops links into the app. There a chat's link is a press
  too, and the sender opens it. It accepts only addresses of chats and project threads
- Every 10 seconds the server compares the open questions with those it sent a notification for
  (`src/desk/notify.rs`). Each message also names all questions that still wait, so the service
  worker takes the others back
- Threads of Claude projects run in the cloud and report themselves (`src/desk/threads.rs`). They
  speak only when something changes, so these reports are kept in the database until they are done

## Look
Every page uses the tokens at the top of `web/src/styles.css`, and these rules:

- **One accent:** the owner picks it in Settings. `--accent` fills the main button, and what is
  selected gets `--accent-tint` with `--accent-text`. The tint is mixed from the accent, so no page
  sets a colour of its own for a choice. Green, red and orange are left for states such as done.
- **Phone sheets:** a menu or picker slides in from the bottom, wherever its button is. `Popover`,
  `Menu` and `Select` do this by themselves.

## Sync
Each device writes to its own database first and queues the row in an outbox. The sync then runs in
two steps:

1. **Push:** queued rows go up in one transaction. Per row the newer `updated_at` wins.
2. **Pull:** the server returns every row whose `rev` is above the last one the device saw. The
   database raises `rev` on each write, so a change made by the importer travels the same way.

### Same name from two devices
Tag names, and status names within a list, are unique, yet two devices can each make the same one
before they sync. The row the server already has keeps the name, and a live newcomer is applied to
it as an ordinary write: the newer one wins and its empty values are ignored. The newcomer's id is
stored as a deleted row under a reserved name (`sync::RETIRED`), and links to that tag id, then or
later, go to the one that stayed. The pull brings the device in line. A push refused with any 409
but `person` still pulls.

### Outdated clients
A tab left open for days could overwrite new data with an old idea of it. Each web build therefore
carries the time it was built, sends it as `X-Block-Build`, and the server refuses writes from a
build older than the one it serves (426). The app then keeps its queued edits, loads the new build
and sends them again. `BLOCK_MIN_BUILD` overrides that minimum.

This number is not the version: two builds of one version differ in it.

## Login
Login is off until the values of [Hosting](hosting.md#signing-in) are set or the owner has a
password, which is read for every request, and until then nothing asks to sign in. An email in the
table `people` can stand in for `BLOCK_LOGIN_EMAIL`. With login on, a guard denies the whole `/api`
router by default: only
`/api/health` and `/api/auth/*` are open, so a new route is covered without doing anything. Only the
[agents' routes](#api) are not behind it when they have a token instead. The
static app stays open, as it holds no data. A state-changing request whose `Origin` is neither
`BLOCK_PUBLIC_URL` nor the very address it is sent to is refused (403), because sibling subdomains
count as the same site for cookies.

`people.password_hash` holds an Argon2id hash. Wrong passwords are counted in memory and
before they are checked (`src/password.rs`). A stranger's count for the name, whoever sends them, and
for their address, over all names. In a browser where the person has signed in before they have a
count of its own instead, so strangers cannot keep someone out: `known_devices` holds the SHA-256 of
a mark the session answer sets as a cookie, which opens nothing and outlives signing out. The
address is that of the connection. Through a proxy it is `CF-Connecting-IP`, but only when
`BLOCK_TUNNEL_FROM` lists the connection's address, because anyone else can write that header; else
there is none and only the name counts (`src/login/visitor.rs`). Hashing runs two at a time
at most. `/api/auth/login` is a page of the server (`src/login/signIn.html`) with a plain form and
no script, so it works for every build of the app. It offers the form once someone has a password,
Google once an account is linked, and leads who is signed in already to Block.

`BLOCK_OPEN_HOSTS` lists [home addresses](hosting.md#home-addresses) that need no session. A
request is open only if its one `Host` header (or HTTP/2 authority) equals an entry, port included,
and it has none of `CF-Connecting-IP`, `CF-Ray`, `CF-Visitor`, `CDN-Loop`, `Forwarded`,
`X-Forwarded-For`, `X-Forwarded-Host` and `X-Real-IP`. Only `localhost` and loopback or private IPs
can be listed, and matching that list, never "any host but the public one", is what stops DNS
rebinding. An open request still gets the 426 check, its writes must have no `Origin` or
`http://<that host>`, and `/api/auth/session` answers as with login off.

Sign-in is the OAuth code flow with state, nonce and PKCE. The redirect address is built from
`BLOCK_PUBLIC_URL`, never from request headers. A session is 32 random bytes in a `__Host-` cookie.
Browsers take that only over https, so straight at an http address the cookie is
`block_session_<port>`, which is ignored on any request that came through a proxy.
`login_sessions` keeps only the SHA-256 and either the Google account or the person it began with,
is not synced, and expires 400 days after last use. The server never holds its single database
connection while it waits for Google.

The routes are under `/api/` because the service worker answers
every other navigation with the app.

### 401 and 426
An outdated client gets 426 before the guard can answer 401, so it updates first.

A page asks `/api/auth/session` before it shows anything. When nobody is signed in it goes to the
`login_url` of the answer, and so does a running page after a 401 (`sessionEnded`, which asks
first) or after signing out. Block is then locked on the device (`lib/lock.ts`): every tab leaves,
and without a connection only a screen that says to sign in shows, until an answer names who is
signed in. The local copies and their outboxes stay, each opened only by the person it belongs to.
A server out of reach is no reason to lock: a device that knows its person opens its copy, after
3 seconds at most.

A sign-in page in front of the server, such as Cloudflare Access, shows as a redirect that `fetch`
is told not to follow. It locks the same way, and the page goes to `/api/open?at=<hash>`, which
only the server answers and which leads back to where it was. The service worker leaves
`/cdn-cgi/`, where such a sign-in ends, to the server.

## API
The web app and the owner's agents are the only clients, so the API is small.

- `GET /api/auth/login` is the page to sign in on and its form is posted to the same address,
  `/api/auth/google` and `/api/auth/callback` run Google's, `GET /api/auth/session` says
  whether login is on (never at a home address), who is signed in or else the `login_url`, and `POST /api/auth/logout`
  ends the session. The session answer also has `person` (`{id, name, owner, color, picture}` or
  null, `picture` being a hash or null) and
  `people`:
  everyone where no sign-in is needed, else only the signed-in person, none when signed out. While
  the owner has no name they are null and empty
- `PUT /api/me/password` takes `{"password", "current"}`, the latter from who has one.
  `POST /api/me/google` gives the `url` at Google that links an account, `DELETE` takes it off. Both
  need a session, except the owner's first password, and say why not in `error`
- `PATCH /api/me` takes `{"name", "color"}`, either or both, for the person of the request and
  returns `{"person"}` as they are then. A name of someone else answers 409 `{"error": "name"}`,
  and anything else that cannot be, an email above all, 400
- `PUT /api/me/picture` takes a PNG, JPEG or WebP of at most 200 KB, told by its first bytes, and
  `DELETE` removes it. Both answer like `PATCH /api/me`. `GET /api/people/<id>/picture?v=<hash>`
  gives it, and 404 for any other hash
- `GET /api/me/garmin` tells how the person's Garmin account stands, never the key. `PUT` with
  `{"key"}` connects it, `DELETE` disconnects it and `POST /api/me/garmin/sync` fetches now
- `GET /api/health` returns `ok`, the `version` and `min_build`, the oldest build allowed to write
- `GET /api/sync?since=<rev>` returns `{"rev", "db_id", "changes": {table: [rows]}}` with deleted
  rows included
- `POST /api/sync` takes `{"changes": {table: [rows]}}` and ignores `clickup_id` and `rev`. With
  an `X-Block-Db` header other than the database's `db_id` it answers 409
  `{"error": "database"}` and writes nothing
- `POST /api/clickup/sync` takes in what is new in ClickUp (503 without a token)
- `/api/agent` is for agents; [Block for agents](agents.md) describes it. With `BLOCK_AGENT_TOKEN`
  set, it needs that token and is not behind the login guard. Without it, it is behind the guard
  like the rest of the API, and someone who is not the owner gets 403 `{"error": "owner"}`
- `POST /api/food/log` logs a meal once per `request_id` and `GET /api/food/day` tells how a day
  stands, as [Block for agents](agents.md#food) describes. Both follow the rules of `/api/agent`:
  its token, and the owner's rows alone
- `GET /api/desk` returns the Desk's state, `POST /api/desk/press` takes an answer, both for the
  owner only. Without
  `BLOCK_DESK` the first says `{"on": false}` and the app shows no Desk
- `/api/agent/desk` is for the agents and their computer, with `BLOCK_AGENT_TOKEN`. Its
  [guide](../src/desk/guide.md) is what `GET /api/agent/desk` answers
- `/api/push/key`, `/api/push/subscribe` and `/api/push/unsubscribe` manage Web Push
- Every other path serves the web app, with `index.html` as the fallback

Errors are `{"error": "..."}` with a matching status.

## Deployment
`docker-compose.yml` works alone from a fresh clone with an unchanged `.env.example`. Its `init`
service prepares the folders, `block` serves the app and `backup` makes the nightly copy. Tailscale,
public servers and tunnels are overlays named `docker-compose.<name>.yml`, selected with
`COMPOSE_FILE`; [Hosting](hosting.md#remote-access) says how to use them.

The `Dockerfile` compiles the dependencies in a layer of their own, from manifests without Block's
version. Neither a source change nor a new version compiles them again.

## Checks
`.github/workflows/ci.yml` runs on every pull request and again on `master` after a merge. The jobs
run side by side, and `ci` passes only when all of them did.

```text
hygiene   secrets, file checks, version, description  ─┐
web       lint, types, format, unit tests             ─┤
rust      format, clippy, tests                       ─┤
audit     known vulnerabilities in dependencies       ─┼─ ci ── release (master only)
compose   every supported overlay combination         ─┤
e2e       install  │ sync, restart, backup, restore   ─┤
          desktop  │ browser tests                    ─┤
          phone    │ browser tests                    ─┤
          people   │ browser tests, several people    ─┘
```

The four `e2e` parts take longest, so they are the ones split up. Each builds the production image
from shared cached layers and runs its part of `scripts/smoke.sh` on a fresh stack.

## Versions
Every pull request into `master` is one version. `Cargo.toml` holds the number, and the server, the
Settings page and the release read it from there. After the merge `release` tags the commit and
publishes its section of the [changelog](../CHANGELOG.md) as a GitHub release. The commands are in
[Base Commands](baseCommands.md#pull-requests).
