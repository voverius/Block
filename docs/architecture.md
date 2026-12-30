# Architecture
Block is one Rust server with a SQLite file and a web app that keeps its own full copy of the data.
This page explains how the parts fit together and why, for whoever changes them.

## Parts
The server only stores and syncs rows. Everything the user sees is computed in the browser, which is
why the app works without a connection.

| Part | Where | What it does |
| --- | --- | --- |
| Server | `src/server.rs`, `src/sync.rs` | JSON API, sync and the static web app (Axum) |
| Database | `src/db.rs`, `migrations/` | opens the SQLite file and brings its schema up to date |
| Reminders | `src/push.rs` | sends due reminders to subscribed browsers through Web Push |
| Backup | `src/backup.rs` | consistent copy with `VACUUM INTO`, and which copies to keep |
| ClickUp | `src/clickup/`, `src/clickup_sync.rs` | the importer and the Sync button |
| Library | `src/library/` | what agents write and read, and the import of the old page |
| Desk | `src/desk/`, `deploy/desk-sender.py` | what the owner's coding agents do and ask |
| Commands | `src/cli.rs` | `block serve`, `backup`, `import clickup` and `import reading` |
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
is never edited: a change is a new file. A new synced table needs a `rev` column with the triggers
of migration 0002 and an entry in `sync::TABLES`.

### Library
Books, movies and shows sync like everything else, in three tables with one writer each:

| Table | Written by | Holds |
| --- | --- | --- |
| `titles` | the agent's daily run | facts: name, rating, state, genres, about |
| `title_marks` | the app | the owner's queue and answers to recommendations |
| `library_state` | both, a row each | `settings` of the owner, `run` of the agent |

So a run can never undo a choice, and a choice never waits for a run. A run sends its whole file;
the server writes only the rows that differ, so a device pulls only those. Ranking is computed in
the browser (`web/src/lib/library/`), which is why a changed setting shows at once and offline.

### Desk
The Desk shows agents that run on the owner's computer, which Block cannot reach. So the sender on
that computer makes every call: it sends the state, and waits in a long request for presses.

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

### Outdated clients
A tab left open for days could overwrite new data with an old idea of it. Each web build therefore
carries the time it was built, sends it as `X-Block-Build`, and the server refuses writes from a
build older than the one it serves (426). The app then keeps its queued edits, loads the new build
and sends them again. `BLOCK_MIN_BUILD` overrides that minimum.

This number is not the version: two builds of one version differ in it.

## API
The web app and the owner's agents are the only clients, so the API is small and has no login of its
own.

- `GET /api/health` returns `ok`, the `version` and `min_build`, the oldest build allowed to write
- `GET /api/sync?since=<rev>` returns `{"rev", "db_id", "changes": {table: [rows]}}` with deleted
  rows included
- `POST /api/sync` takes `{"changes": {table: [rows]}}` and ignores `clickup_id` and `rev`
- `POST /api/clickup/sync` takes in what is new in ClickUp (503 without a token)
- `/api/agent` is for agents; [Block for agents](agents.md) describes it. With `BLOCK_AGENT_TOKEN`
  set, it needs that token
- `GET /api/desk` returns the Desk's state, `POST /api/desk/press` an answer of the owner. Without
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
          phone    │ browser tests                    ─┘
```

The three `e2e` parts take longest, so they are the ones split up. Each builds the production image
from shared cached layers and runs its part of `scripts/smoke.sh` on a fresh stack.

## Versions
Every pull request into `master` is one version. `Cargo.toml` holds the number, and the server, the
Settings page and the release read it from there. After the merge `release` tags the commit and
publishes its section of the [changelog](../CHANGELOG.md) as a GitHub release. The commands are in
[Base Commands](baseCommands.md#pull-requests).
