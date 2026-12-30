# Block Agent Guide
Operational notes for agents in this repository. Block is a calendar time blocking and
time tracking app that replaces ClickUp, for one person or a few with separate data.
Requirements and design decisions live in the owner's project knowledge outside this
repository.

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
- Open one only as [Base Commands](docs/baseCommands.md#pull-requests) shows. The description is a
  filled in copy of `.github/pull_request_template.md`, headings included, and is kept up to date.

## Versions
- Every pull request into `master` is one version, prepared with `scripts/release.sh` as
  [Base Commands](docs/baseCommands.md#pull-requests) shows. CI refuses one that is not ready.
- `Cargo.toml` is the only home of the number. Never write it anywhere else by hand.
- Only the first heading of the description carries the version, never the pull request title.
- Changelog lines read `` - `<subject>` - <what changed> ``: what the user notices, lowercase, no
  final period.
- Agents never create tags or releases. CI does after the merge.

## Documents
Each fact has one home, and a change updates its home in the same pull request.
- [README](README.md): what Block is, installing and updating it.
- [Hosting](docs/hosting.md): remote access, backups, moving, the ClickUp import.
- [Architecture](docs/architecture.md): parts, data rules, sync, API, deployment and checks. Read it
  before changing any of them.
- [Base Commands](docs/baseCommands.md): every command for development, testing and versions.

## Testing
- `tests/` use wiremock for ClickUp and a temporary SQLite file. The real API is never called.
- The client takes an injected sleeper and clock, and the importer an injected `now_ms`, so tests
  never sleep for real. Set the throttle to 0 in tests.
- Gates: everything under [Testing](docs/baseCommands.md#testing). For a change to the deployment or
  to a main flow of the app also `scripts/smoke.sh --e2e`.
- Browser tests use synthetic data only.

## Security
- The ClickUp token comes from `CLICKUP_TOKEN` in a gitignored `.env`. Never commit it, never log
  it, never pass it in a URL.
- Databases (`*.db`, `*.db-*`) hold private data and are gitignored.
- Pre-commit runs gitleaks and detect-secrets; install it with `pre-commit install`.
