#!/usr/bin/env bash
# Starts Block exactly as a new user would, from a clean copy of this tree, and checks it end to
# end: health, web page, sync, restarts, backup and restore. Never touches an existing install: it
# has its own folder, Compose project, image tag and port, all removed at the end.
# Usage: scripts/smoke.sh [--e2e] [--keep]
#   --e2e   also run the browser tests of web/e2e (needs `npm ci` in web/ and a Playwright browser)
#   --keep  leave the stack running and print how to remove it
# Environment: SMOKE_PORT (default 8097), SMOKE_PROJECT (default block-smoke).
set -euo pipefail

e2e=false keep=false
for arg in "$@"; do
  case $arg in
    --e2e) e2e=true ;;
    --keep) keep=true ;;
    *) sed -n '2,9s/^# \{0,1\}//p' "$0" >&2; exit 2 ;;
  esac
done

repo=$(cd "$(dirname "$0")/.." && pwd)
port=${SMOKE_PORT:-8097}
project=${SMOKE_PROJECT:-block-smoke}
image=$project:test
url=http://127.0.0.1:$port
work=$(mktemp -d "${TMPDIR:-/tmp}/block-smoke.XXXXXX")

# Settings of the caller's shell must not reach the stack under test.
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME BLOCK_LAN_PORT BLOCK_IMAGE \
  BLOCK_DATA_DIR BLOCK_BACKUP_DIR BLOCK_BACKUP_TIME BLOCK_BACKUP_KEEP_DAYS PUID PGID TZ \
  CLICKUP_TOKEN CLICKUP_TEAM

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAILED: %s\n' "$*" >&2; exit 1; }
compose() { docker compose --project-directory "$work" "$@"; }
# A root shell on the data and backup folders, whoever owns them on the host.
folders() { compose run --rm --no-deps -T --entrypoint sh init -ec "$1"; }

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    compose ps -a >&2 || true
    compose logs --tail 60 >&2 || true
  fi
  if $keep; then
    printf '\nLeft running at %s\nRemove: docker compose --project-directory %s down\n' \
      "$url" "$work"
    return
  fi
  folders 'find /data /backups -mindepth 1 -delete' >/dev/null 2>&1 || true
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  docker image rm "$image" >/dev/null 2>&1 || true
  rm -rf -- "${work:?}"
}
trap cleanup EXIT

wait_healthy() {
  local id state=none
  for _ in $(seq 90); do
    id=$(compose ps -q block)
    state=$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || echo none)
    [ "$state" = healthy ] && return
    sleep 1
  done
  fail "block is $state after 90 seconds"
}

pull() { curl -fsS "$url/api/sync?since=0"; }
# push <build> <json>: prints the HTTP status.
push() {
  curl -sS -o /dev/null -w '%{http_code}' -X POST "$url/api/sync" \
    -H 'Content-Type: application/json' -H "X-Block-Build: $1" --data-binary "$2"
}
space() {
  jq -cn --arg id "$1" --arg name "$2" --argjson now "$(date +%s)000" '{changes: {containers:
    [{id: $id, name: $name, source_kind: "space", position: 1, updated_at: $now}]}}'
}
has() { pull | jq -e --arg id "$1" 'any(.changes.containers[]?; .id == $id)' >/dev/null; }

step "Copy the tree to $work"
cd "$repo"
git ls-files -co --exclude-standard -z |
  while IFS= read -r -d '' file; do [ ! -e "$file" ] || printf '%s\0' "$file"; done |
  tar --null -T - -cf - | tar -xf - -C "$work"
cp "$work/.env.example" "$work/.env"
printf '%s\n' "COMPOSE_PROJECT_NAME=$project" "BLOCK_LAN_PORT=$port" "BLOCK_IMAGE=$image" \
  >>"$work/.env"

step "Build and start"
compose up -d --build
wait_healthy

step "Health and web page"
curl -fsS "$url/api/health" | jq -e '.ok == true and .min_build > 0' >/dev/null ||
  fail "unexpected health answer"
page=$(curl -fsS "$url/")
grep -q 'id="root"' <<<"$page" || fail "no web page at /"
script=$(grep -o '/assets/[^"]*\.js' <<<"$page" | head -n 1)
curl -fsS -o /dev/null "$url$script" || fail "the page's script $script is not served"

step "Sync push and pull"
build=$(curl -fsS "$url/api/health" | jq .min_build)
[ "$(push "$build" "$(space smoke-1 'Smoke test')")" = 200 ] || fail "push was refused"
pull | jq -e 'any(.changes.containers[]; .id == "smoke-1" and .name == "Smoke test")' \
  >/dev/null || fail "the pushed row did not come back"
[ "$(push $((build - 1)) "$(space smoke-old Old)")" = 426 ] || fail "an old build could write"
! has smoke-old || fail "a refused write was stored"

step "Data survives a restart and a new container"
compose restart block
wait_healthy
has smoke-1 || fail "row lost by a restart"
compose up -d --force-recreate
wait_healthy
has smoke-1 || fail "row lost by recreating the containers"

step "Backup and restore"
compose exec -T backup block backup --dir /backups
[ "$(push "$build" "$(space smoke-2 'After the backup')")" = 200 ] || fail "push was refused"
compose down
folders 'rm -f /data/block.db*; cp "$(ls -t /backups/block-*.db | head -n 1)" /data/block.db'
compose up -d
wait_healthy
has smoke-1 || fail "row missing from the restored backup"
! has smoke-2 || fail "the old database is still served"
[ "$(push "$build" "$(space smoke-3 'After the restore')")" = 200 ] ||
  fail "the restored database is not writable"

if $e2e; then
  step "Browser tests"
  (cd "$repo/web" && BLOCK_URL="$url" npm run test:e2e)
fi

step "All checks passed"
