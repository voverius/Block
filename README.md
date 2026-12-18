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
`--base-url`.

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
npm run build      # production bundle and service worker in web/dist
```

`block backup --dir <path>` writes a timestamped `VACUUM INTO` copy and prunes Block's own
`block-YYYYMMDD-HHMMSS.db` files: the newest backup of each of the last 30 days is kept, plus the
first backup of every month.

[//]: # (---)

## Deploy
`docker-compose.yml` runs three services: `tailscale` (hostname `block`, HTTPS 443 proxied to the
app through `deploy/tailscale-serve.json`), `block` (shares the Tailscale network) and `backup`
(runs `block backup` every 24 hours).
```bash
cp .env.example .env   # set TS_AUTHKEY on the first start and BLOCK_BACKUP_DIR
docker compose up -d --build
```
`BLOCK_BACKUP_DIR` is a host directory and must be writable by uid 1000, the image user. The
database lives in the `data` volume at `/data/block.db`. To use an existing database, copy it
there before the first start. The image builds `web/` when `web/package.json` exists.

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
