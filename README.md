# Block

A single-user, self-hosted replacement for ClickUp, reduced to calendar time blocking and time
tracking. This first milestone holds the SQLite data model and a re-runnable ClickUp importer.
There is no web server or UI yet.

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

## Data
Ids are UUIDv7 text, timestamps are milliseconds since the epoch in UTC. Imported rows carry a
`clickup_id`, and every fetched object is kept verbatim in `clickup_raw`. The schema lives in
`migrations/` and is applied automatically when a command opens the database.

[//]: # (---)

## Built With
![Rust](https://img.shields.io/badge/rust-2024-orange?logo=rust&logoColor=white)
![SQLite](https://img.shields.io/badge/sqlite-sqlx-blue?logo=sqlite&logoColor=white)
![Docker](https://img.shields.io/badge/docker-ready-darkgreen?logo=docker&logoColor=white)
