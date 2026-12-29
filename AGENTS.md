# Block Agent Guide
Operational notes for agents in this repository. Block is a single-user calendar time blocking and
time tracking app that replaces ClickUp. Requirements and design decisions live in the owner's
project knowledge outside this repository.

## Prime Directives
- Keep every line under 100 characters.
- Never run cargo on the host, it is not installed. Use
  `docker compose -f docker-compose.dev.yml run --rm dev cargo ...`.
- Test first: one failing test, minimal code, repeat.
- No README in subdirectories and no CLAUDE.md. Create directories only when they hold a file.
- Use runtime sqlx queries, not the compile-time `query!` macros.

## Branching
- `master` is the only long-lived branch. Work happens on `feat/<topic>` branches cut from
  the latest `master`, and each one reaches `master` through a pull request with green CI.
- Pull requests land as one merge commit, never squashed or rebased.
- Agents never merge pull requests and never push to `master`.

## Layout
- `src/lib.rs` exposes `backup`, `cli`, `clickup`, `db`, `server` and `sync`; `src/main.rs` is the
  thin binary.
- `src/server.rs` is the Axum router (health, sync, static files), `src/sync.rs` the pull and push
  logic over the `TABLES` whitelist, `src/backup.rs` the `VACUUM INTO` backup and its retention.
- `Dockerfile`, `docker-compose.yml` and `deploy/` hold the production deployment. The base file
  must work alone from a fresh clone with an unchanged `.env.example`; Tailscale, public servers
  and tunnels are overlays (`docker-compose.<name>.yml`) selected with `COMPOSE_FILE`.
- `scripts/smoke.sh` checks that install end to end, `web/e2e/` holds the Playwright tests it runs
  with `--e2e` (synthetic data only), `.github/workflows/ci.yml` runs every gate.
- Migration 0002 gives every synced table a `rev`; a new synced table needs the same column,
  triggers and an entry in `sync::TABLES`.
- `src/db.rs` opens the SQLite file and runs the migrations in `migrations/`.
- `src/clickup/` holds `client` (HTTP, throttle, retries), `parse` (tolerant ClickUp values and
  status mapping), `store` (upserts) and `import` (the orchestration).
- Ids are UUIDv7 text, timestamps are ms since epoch UTC, and every table that can sync has
  `created_at`, `updated_at`, `deleted_at`. `clickup_id` is NULL for native rows.
- Schema changes are new migration files, never edits to an applied one.

## Testing
- `tests/` use wiremock for ClickUp and a temporary SQLite file. The real API is never called.
- The client takes an injected sleeper and clock, and the importer an injected `now_ms`, so tests
  never sleep for real. Set the throttle to 0 in tests.
- Gates: `cargo test`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`; in `web/`
  `npm run test`, `npm run check` (lint, typecheck, Prettier) and `npm run build`. For a change to
  the deployment or to a main flow of the app also `scripts/smoke.sh --e2e`.

## Security
- The ClickUp token comes from `CLICKUP_TOKEN` in a gitignored `.env`. Never commit it, never log
  it, never pass it in a URL.
- Databases (`*.db`, `*.db-*`) hold private data and are gitignored.
- Pre-commit runs gitleaks and detect-secrets; install it with `pre-commit install`.
