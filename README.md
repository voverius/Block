# Block

A single-user, self-hosted replacement for ClickUp, reduced to calendar time blocking and time
tracking. This repository holds the SQLite data model, a re-runnable ClickUp importer, the sync
server and the offline-first web app in `web/` (React, FullCalendar, Dexie, installable PWA).

[//]: # (---)

## Linked Documents
- [Agent Guide](AGENTS.md): conventions for agents working in this repository
- [Changelog](CHANGELOG.md): notable changes

[//]: # (---)

## Setup
Rust is not installed on the host. Every cargo command runs in Docker through the `dev` service
of `docker-compose.dev.yml` (image `rust:1-bookworm`, repo mounted at `/app`).

Create the environment file and add your ClickUp personal token:
```bash
cp .env.example .env
```

Run the checks:
```bash
docker compose -f docker-compose.dev.yml run --rm dev cargo test
docker compose -f docker-compose.dev.yml run --rm dev cargo fmt --check
docker compose -f docker-compose.dev.yml run --rm dev cargo clippy --all-targets -- -D warnings
```

Import from ClickUp (safe to repeat, it upserts by ClickUp id):
```bash
docker compose -f docker-compose.dev.yml run --rm dev cargo run --release -- import clickup
```

Options: `--db` (or `BLOCK_DB`), `--team` when the token sees several workspaces, `--since
YYYY-MM-DD` for the first time entries, `--rate-limit` (requests per minute, default 100),
`--base-url`, `--views-only` (refresh only the views of already imported spaces, folders
and lists), `--budget-only` (rebuild only the Budget expenses from the ClickUp budget list
already stored in the database; no token and no API calls).

Budget: a full import also fills `expenses` from the ClickUp Budget list (a list with the Cost
and Expense Type fields; raw payload stays in `clickup_raw`). To add the budget to an existing
database, run the import offline. It is safe to repeat; it keeps your edits to notes and repeat,
and never touches rows you added in the app:
```bash
docker compose -f docker-compose.dev.yml run --rm dev cargo run --release -- import clickup --budget-only --db /path/to/block.db
```
The Budget page (wallet icon) computes labour from time tracked in the Sabbath space (settable
under Budget > Settings) times the hourly rate, unless ClickUp recorded an amount for the month.

[//]: # (---)

## Serve and sync
```bash
docker compose -f docker-compose.dev.yml run --rm dev cargo run -- serve --addr 127.0.0.1:8080
```
- `GET /api/health` returns `{"ok":true}`
- `GET /api/sync?since=<rev>` returns `{"rev", "changes": {table: [rows]}}` for rows with a higher
  `rev`, soft-deleted rows included, `clickup_raw` excluded
- `POST /api/sync` takes `{"changes": {table: [rows]}}`; per row the newer `updated_at` wins (a tie
  is accepted), deletes are soft through `deleted_at`, `clickup_id` and `rev` are ignored, and the
  whole push is one transaction. Errors are `{"error": "..."}` with a 4xx status
- Every other path serves the web app from `--static-dir` (default `web/dist`) with an
  `index.html` fallback, when the directory exists

There is no authentication: reach it only through Tailscale.

### Web app
Node 22 and npm run on the host. In development the app proxies `/api` to
`http://localhost:8080`:
```bash
cd web && npm install
npm run dev        # http://localhost:5173
npm run test       # vitest
npm run lint       # eslint
npm run typecheck  # tsc --noEmit
npm run format:check  # prettier, 100 columns (npm run format fixes)
npm run check      # lint, typecheck and format:check
npm run build      # production bundle and service worker in web/dist
```

`block backup --dir <path>` writes a timestamped `VACUUM INTO` copy and prunes Block's own
`block-YYYYMMDD-HHMMSS.db` files: the newest backup of each of the last 30 days is kept, plus the
first backup of every month.

[//]: # (---)

## Deploy
`docker-compose.yml` runs three services: `tailscale` (hostname `block`, HTTPS 443 proxied to the
app through `deploy/tailscale-serve.json`), `block` (shares the Tailscale network) and `backup`
(runs `block backup` once a night at 02:30 Europe/Madrid, before the 03:00 restic run).

The beta runs on the `media` VM in `/srv/docker/block/`, which the nightly restic job already
covers. The image is built on the dev machine and loaded over SSH, so media never builds.
```bash
docker build -t block:beta .
docker save block:beta | ssh media docker load
ssh media mkdir -p /srv/docker/block/{data,tailscale,backups,deploy}
scp docker-compose.yml media:/srv/docker/block/compose.yaml
scp deploy/tailscale-serve.json media:/srv/docker/block/deploy/
scp .env media:/srv/docker/block/.env    # then chmod 600; set BLOCK_DB=/data/block.db
ssh media 'cd /srv/docker/block && docker compose up -d'
```
- First boot: `TS_AUTHKEY` in `.env` joins the tailnet as `block`. The identity is kept in
  `tailscale/`, so the key is only read once; remove it from `.env` afterwards. Then disable key
  expiry for `block` in the Tailscale admin console.
- HTTPS certificates must be enabled for the tailnet (admin console, DNS, HTTPS Certificates),
  otherwise `tailscale serve` cannot publish `https://block.<tailnet>.ts.net`.
- Update: rebuild, `docker save | ssh media docker load`, then `docker compose up -d` on media
  (recreates only changed containers). Compose file changes are copied the same way.
- Data: `/srv/docker/block/data/block.db`. To use an existing database, stop the stack and copy it
  there, owned by uid 1000. Backups: `/srv/docker/block/backups/` (`BLOCK_BACKUP_DIR`). Run one by
  hand with `docker compose exec backup block backup --dir /backups`.
- LAN: the app is also published on media's port `BLOCK_LAN_PORT` (default 8080), plain HTTP.
  Installing the PWA and offline use need the HTTPS tailnet address.
- Check: `curl https://block.<tailnet>.ts.net/api/health` returns `{"ok":true}`.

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
