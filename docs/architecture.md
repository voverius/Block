# Architecture
Block is one Rust server with a SQLite file per person and a web app that keeps its own full copy
of the data.
This page explains how the parts fit together and why, for whoever changes them.

## Parts
The server only stores and syncs rows. Everything the user sees is computed in the browser, which is
why the app works without a connection.

| Part | Where | What it does |
| --- | --- | --- |
| Server | `src/server.rs`, `src/sync.rs` | JSON API, sync and the static web app (Axum) |
| Database | `src/db.rs`, `migrations/` | opens the SQLite file and brings its schema up to date |
| Sign-in | `src/login.rs` | Google sign-in, sessions, the guard over `/api` and whose request |
| People | `src/people.rs` | `BLOCK_PEOPLE` and each person's database |
| Reminders | `src/push.rs` | sends due reminders to subscribed browsers through Web Push |
| Backup | `src/backup.rs` | consistent copy with `VACUUM INTO`, and which copies to keep |
| ClickUp | `src/clickup/`, `src/clickup_sync.rs` | the importer and the Sync button |
| Commands | `src/cli.rs` | `block serve`, `backup` and `import clickup` |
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

## People
`BLOCK_PEOPLE` ([Hosting](hosting.md#several-people)) names the people of one install. Each has a
SQLite file of their own with the whole schema, its own revision counter and `db_id`: the first,
the owner, keeps `BLOCK_DB`, the others are `people/<id>.db` beside it, opened and migrated at
start. No row or query knows about people. Unset, there is one unnamed owner.

Each file carries its person's id in `db_meta` (key `person`), set when it is first opened with
`BLOCK_PEOPLE`; `block mark-person` changes it. The owner's file marked for someone else stops the
server before any other file is touched. Any other file that cannot be opened or is marked for
someone else leaves that person listed, with their data routes answering 503
`{"error": "unavailable"}`. `block backup` refuses to put a wrongly marked file into a person's
folder.

Only the owner's file is used for what belongs to the install: login sessions and the VAPID key.
ClickUp is the owner's alone (403 for others).

The guard of `src/login.rs` picks the person of every data route and hands their database to the
handler:

- With a session, it is the person of the signed-in email
- At a home address or with login off, it is the one in the `X-Block-Person: <id>` header
- With several people the header is required everywhere, session or not. A missing or unknown id,
  or one other than the session's, answers 409 `{"error": "person"}` with nothing read or written.
  With one person it may be left out

So a session can never read or write another person, while at a home address the header is only a
choice, not a protection.

The reminder push runs for each person on its own, with a 10 second limit on each request, and each
one's reminders reach only the subscriptions in their file. Subscribing removes the endpoint from
every other file under one lock, a tick checks before each send that the endpoint is still there,
and at start each endpoint stays only in the file where it was subscribed last (a restored file can
hold one that moved since, as can one that failed while it was being removed). `block backup` finds
`people/*.db` on disk and keeps each one's copies apart.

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
Login is off unless the four values of [Hosting](hosting.md#google-sign-in) are set (emails in
`BLOCK_PEOPLE` can stand in for `BLOCK_LOGIN_EMAIL`), and then nothing asks to sign in. With it
on, a guard denies the whole `/api` router by default: only
`/api/health` and `/api/auth/*` are open, so a new route is covered without doing anything. The
static app stays open, as it holds no data. A state-changing request whose `Origin` is not
`BLOCK_PUBLIC_URL` is refused (403), because sibling subdomains count as the same site for cookies.

`BLOCK_OPEN_HOSTS` lists [home addresses](hosting.md#home-addresses) that need no session. A
request is open only if its one `Host` header (or HTTP/2 authority) equals an entry, port included,
and it has none of `CF-Connecting-IP`, `CF-Ray`, `CF-Visitor`, `CDN-Loop`, `Forwarded`,
`X-Forwarded-For`, `X-Forwarded-Host` and `X-Real-IP`. Only `localhost` and loopback or private IPs
can be listed, and matching that list, never "any host but the public one", is what stops DNS
rebinding. An open request still gets the 426 check, its writes must have no `Origin` or
`http://<that host>`, and `/api/auth/session` answers as with login off.

Sign-in is the OAuth code flow with state, nonce and PKCE. The redirect address is built from
`BLOCK_PUBLIC_URL`, never from request headers. A session is 32 random bytes in a `__Host-` cookie;
`login_sessions` keeps only their SHA-256, is not synced, and expires 400 days after last use.
The server never holds its single database connection while it waits for Google.

The routes are under `/api/` because the service worker answers
every other navigation with the app.

### 401 and 426
An outdated client gets 426 before the guard can answer 401, so it updates first. On a 401 the app
enters its "signed out" state: local data and the outbox stay, nothing is retried on a timer, and a
Sign in control takes the page to the `login_url` of the answer. It asks again when the page is
shown, the connection returns or a sync is requested. A network failure remains "offline".

## API
The web app is the only client, so the API is small.

- `GET /api/auth/login` and `/api/auth/callback` run the sign-in, `GET /api/auth/session` says
  whether login is on (never at a home address) and who is signed in, and `POST /api/auth/logout`
  ends the session. The session answer also has `person` (`{id, name, owner}` or null) and `people`:
  everyone where no sign-in is needed, else only the signed-in person, none when signed out. Without
  `BLOCK_PEOPLE` they are null and empty
- `GET /api/health` returns `ok`, the `version` and `min_build`, the oldest build allowed to write
- `GET /api/sync?since=<rev>` returns `{"rev", "db_id", "changes": {table: [rows]}}` with deleted
  rows included
- `POST /api/sync` takes `{"changes": {table: [rows]}}` and ignores `clickup_id` and `rev`. With
  an `X-Block-Db` header other than the file's `db_id` it answers 409 `{"error": "database"}` and
  writes nothing
- `POST /api/clickup/sync` takes in what is new in ClickUp (503 without a token)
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
