# Base Commands
This page holds the commands for working on Block, grouped by the job they serve. Run them from the
repository root.

## Setup
The web app needs Node 22. Rust stays in a container, so nothing else is installed on the machine.

Install the web dependencies and the commit hooks
```bash
npm --prefix web ci && pre-commit install
```

## Development
The server and the web app run apart, and the web app passes `/api` on to the server.

Start the server on port 8080
```bash
docker compose -f docker-compose.dev.yml run --rm -p 127.0.0.1:8080:8080 dev \
  cargo run -- serve --addr 0.0.0.0:8080
```

Start the web app on http://localhost:5173
```bash
npm --prefix web run dev
```

## Testing
These are the checks CI runs on every pull request.

Test the server
```bash
docker compose -f docker-compose.dev.yml run --rm dev cargo test
```

Check its format and lint it
```bash
docker compose -f docker-compose.dev.yml run --rm dev cargo fmt --check
docker compose -f docker-compose.dev.yml run --rm dev cargo clippy --all-targets -- -D warnings
```

Lint the web app, check its types and format, and test it
```bash
npm --prefix web run check && npm --prefix web test
```

Fix the format of the web app
```bash
npm --prefix web run format
```

Run the commit hooks on every file
```bash
pre-commit run --all-files
```

## Smoke test
`scripts/smoke.sh` installs a clean copy of the tree the way a new user would and removes everything
afterwards. It needs `curl`, `jq`, `rsync` and `python3`, and
the browser tests need Playwright's browser.

Check installing, sync, restarts, backup and restore
```bash
scripts/smoke.sh
```

Install the browser once
```bash
(cd web && npx playwright install chromium)
```

Run the browser tests too
```bash
scripts/smoke.sh --e2e
```

Run one part against an image that is already built
```bash
scripts/smoke.sh --image block:beta --only phone
```

## Pull Requests
Work happens on a `feat/<topic>` branch and reaches `master` through a pull request, which is one
version. Its title carries no number. The tag and the release follow the merge by themselves.

Start the branch
```bash
git fetch && git switch -c feat/<topic> origin/master
```

Add the changelog section of this version, then replace each `<entry>`
```bash
scripts/release.sh new
```

As the final commit, set the version and the date
```bash
scripts/release.sh final
```

Choose the step when the default is wrong: a patch for fixes alone, otherwise a minor
```bash
scripts/release.sh final major
```

Check that it is ready to merge
```bash
scripts/release.sh check
```

Copy the template outside the repository and fill in every line. CI refuses a description without
its headings
```bash
cp .github/pull_request_template.md /tmp/pr.md
```

Check the title and the description
```bash
PR_TITLE='<title>' PR_BODY=$(cat /tmp/pr.md) scripts/release.sh check
```

Open the pull request
```bash
gh pr create --base master --title '<title>' --body-file /tmp/pr.md
```
