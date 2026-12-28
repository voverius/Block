# Block

A single-user, self-hosted replacement for ClickUp, reduced to calendar time blocking and time
tracking. This repository holds the SQLite data model, a re-runnable ClickUp importer, the sync
server and the offline-first web app in `web/` (React, FullCalendar, Dexie, installable PWA).

[//]: # (---)

## Linked Documents
- [Agent Guide](AGENTS.md): conventions for agents working in this repository
- [Changelog](CHANGELOG.md): notable changes

[//]: # (---)

## Install
Any machine with git, Docker and the Compose plugin 2.24 or newer. The first build takes a few
minutes:
```bash
git clone https://github.com/voverius/Block.git && cd Block
cp .env.example .env
docker compose up -d --build
```
The app is then at `http://<machine>:8080`. Nothing in `.env` is required; the file describes
every option (port, time zone, folders, file owner, backups, overlays).

**There is no login**: whoever reaches the port can read and change everything. Keep it on a
trusted network or use one of the overlays under [Remote access](#remote-access). Installing the
app on a phone and offline use need HTTPS, which the overlays provide.

- `docker compose ps` shows `block` as healthy once it answers
- `data/block.db` is the database, `backups/` its nightly copies
- Update: `git pull && docker compose up -d --build`. Database changes apply by themselves, and
  open browsers move to the new version

[//]: # (---)

## Remote access
Both ways need `COMPOSE_FILE` in `.env`, which adds an overlay to every `docker compose` command.

### Tailscale
```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.tailscale.yml
```
- Enable HTTPS certificates for the tailnet (admin console, DNS), create an auth key, set it as
  `TS_AUTHKEY` and start the stack: the app is at `https://block.<tailnet>.ts.net`
- The key is read once and `tailscale/` keeps the identity: remove it from `.env` afterwards, and
  disable key expiry for `block` in the admin console
- The LAN port stays published. On a public server add `:docker-compose.cloud.yml`, which closes it

**Installed before the overlays existed?** Tailscale used to be part of `docker-compose.yml`. Copy
the overlay next to it and set, before the next `up`:
```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.tailscale.yml
TZ=Europe/Berlin
```
Use the name your base file has there (such as `compose.yaml`) and your own zone: backups run at
02:30 in `TZ`, now UTC by default. `data/`, `backups/` and `tailscale/` stay as they are.

### Cloudflare tunnel
Create a tunnel, protect the hostname on your domain with Cloudflare Access **first**, and set the
tunnel's token as `TUNNEL_TOKEN`. No port is published.

Without Tailscale, point the tunnel at `http://block:8080`, set this and run
`docker compose up -d`:
```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.tunnel.yml
```
Next to Tailscale, point it at `http://tailscale:8080`, set this and run
`docker compose --profile tunnel up -d`:
```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.tailscale.yml:docker-compose.cloud.yml
```

[//]: # (---)

## Backups
Every night the `backup` service writes `backups/block-YYYYMMDD-HHMMSS.db` (UTC). It keeps the
newest one of each of the last 30 days and the first of every month. Make one now:
```bash
docker compose exec backup block backup --dir /backups
```

### Restore
This replaces the current database, so make a backup first. Put the chosen name in the second line:
```bash
docker compose down
docker compose run --rm --no-deps --entrypoint sh init -ec \
  'rm -f /data/block.db*; cp /backups/block-YYYYMMDD-HHMMSS.db /data/block.db'
docker compose up -d
```

### Copies on another machine
`deploy/pull-backup.sh` runs on the machine that keeps the copies and fetches them over SSH, so the
server holds no key to it. It checks the newest copy, fails when that is over 36 hours old, and
prunes on its own, so an emptied server cannot empty the copies.
```bash
deploy/pull-backup.sh server:/path/to/block/backups /path/to/backups
```
To run it every night, fill in `deploy/block-pull.service` and install it with
`deploy/block-pull.timer`.

### Move to another server
Never run both copies at once: they would take different changes and share one Tailscale identity.
1. On the old server make a backup, then run `docker compose down`.
2. Copy the whole folder, including `.env`, keeping the owners:
   ```bash
   ssh old-server 'sudo tar -C /path/to -cf - block' | ssh server 'sudo tar -C /path/to -xpf -'
   ```
3. On the new server run `docker compose up -d --build` and open the app.

[//]: # (---)

## Import from ClickUp
Set `CLICKUP_TOKEN` in `.env`, run `docker compose up -d`, then:
```bash
docker compose exec block block import clickup
```
It is safe to repeat: rows are matched by ClickUp id. With the token set, the Sync button in the
app takes in what is new. Options: `--team` when the token sees several workspaces, `--since
YYYY-MM-DD` for the first time entries, `--rate-limit` (requests per minute, default 100),
`--views-only` (only the views of already imported spaces, folders and lists) and `--budget-only`
(rebuild the expenses from the budget list already stored; no token and no API calls).

A full import also fills Budget from the ClickUp list that has the Cost and Expense Type fields. It
keeps your edits to notes and repeat, and never touches rows added in the app. Labour is the time
tracked in the space chosen in the Budget settings times the hourly rate, unless ClickUp recorded
an amount for the month.

[//]: # (---)

## Development
Rust is not needed on the host: cargo runs in the `dev` service of `docker-compose.dev.yml`.
```bash
docker compose -f docker-compose.dev.yml run --rm dev cargo test
docker compose -f docker-compose.dev.yml run --rm dev cargo fmt --check
docker compose -f docker-compose.dev.yml run --rm dev cargo clippy --all-targets -- -D warnings
docker compose -f docker-compose.dev.yml run --rm -p 127.0.0.1:8080:8080 dev \
  cargo run -- serve --addr 0.0.0.0:8080
```

The web app needs Node 22. In development it proxies `/api` to `http://localhost:8080`:
```bash
cd web && npm ci
npm run dev        # http://localhost:5173
npm run check      # lint, typecheck and Prettier (npm run format fixes)
npm test           # unit tests
npm run build      # production bundle and service worker in web/dist
```

`scripts/smoke.sh` installs a clean copy of the tree the way a new user would, on port 8097, and
checks sync, restarts, backup and restore; it needs `curl` and `jq` and removes everything it
made. With `--e2e` it also runs the browser tests of `web/e2e`:
```bash
(cd web && npx playwright install chromium)
scripts/smoke.sh --e2e
```
CI runs all of this on every pull request. Its last job, `ci`, passes only when all others did.

### API
- `GET /api/health` returns `{"ok":true}` and the oldest web build allowed to write (`min_build`)
- `GET /api/sync?since=<rev>` returns `{"rev", "changes": {table: [rows]}}` for rows with a higher
  `rev`, soft-deleted rows included, `clickup_raw` excluded
- `POST /api/sync` takes `{"changes": {table: [rows]}}` with the build in `X-Block-Build` (426 when
  it is too old); per row the newer `updated_at` wins (a tie is accepted), deletes are soft through
  `deleted_at`, `clickup_id` and `rev` are ignored, and the whole push is one transaction. Errors
  are `{"error": "..."}` with a 4xx status
- Every other path serves the web app from `--static-dir` (default `web/dist`) with an
  `index.html` fallback, when the directory exists

[//]: # (---)

## Data
Ids are UUIDv7 text, timestamps are milliseconds since the epoch in UTC. Imported rows carry a
`clickup_id`, and every fetched object is kept verbatim in `clickup_raw`. The schema lives in
`migrations/` and is applied automatically when a command opens the database.

[//]: # (---)

## Built With
![Rust](https://img.shields.io/badge/rust-2024-orange?logo=rust&logoColor=white)
![SQLite](https://img.shields.io/badge/sqlite-sqlx-blue?logo=sqlite&logoColor=white)
![React](https://img.shields.io/badge/react-vite-61dafb?logo=react&logoColor=white)
![Docker](https://img.shields.io/badge/docker-ready-darkgreen?logo=docker&logoColor=white)
