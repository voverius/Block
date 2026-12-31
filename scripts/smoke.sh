#!/usr/bin/env bash
# Starts Block exactly as a new user would, from a clean copy of this tree, and checks it end to
# end: health, web page, sync, restarts, backup and restore. Never touches an existing install: it
# has its own folder, Compose project, image tag and port, all removed at the end.
# Usage: scripts/smoke.sh [--e2e | --only <part>] [--image <name>] [--keep]
#   --e2e    also run the browser tests of web/e2e (needs `npm ci` in web/ and Playwright's browser)
#   --only   one part on a stack of its own: `install` (the default), or the browser tests of
#            `desktop`, `phone` or `people`. CI runs them side by side
#   --image  test this local image instead of building one, and leave it in place
#   --keep   leave the stack running and print how to remove it
# Environment: SMOKE_PORT (default 8097), SMOKE_PROJECT (default block-smoke).
set -euo pipefail

usage() { sed -n '2,12s/^# \{0,1\}//p' "$0" >&2; exit 2; }

parts=install keep=false built=
while [ $# -gt 0 ]; do
  case $1 in
    --e2e) parts='install desktop phone people' ;;
    --only) parts=${2:-}; shift ;;
    --image) built=${2:-}; [ -n "$built" ] || usage; shift ;;
    --keep) keep=true ;;
    *) usage ;;
  esac
  shift || usage
done
case $parts in
  install | desktop | phone | people | 'install desktop phone people') ;;
  *) usage ;;
esac
has_part() { [[ " $parts " == *" $1 "* ]]; }

repo=$(cd "$(dirname "$0")/.." && pwd)
port=${SMOKE_PORT:-8097}
project=${SMOKE_PROJECT:-block-smoke}
image=${built:-$project:test}
url=http://127.0.0.1:$port
work=$(mktemp -d "${TMPDIR:-/tmp}/block-smoke.XXXXXX")

# Settings of the caller's shell must not reach the stack under test.
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME BLOCK_LAN_PORT BLOCK_IMAGE \
  BLOCK_DATA_DIR BLOCK_BACKUP_DIR BLOCK_BACKUP_TIME BLOCK_BACKUP_KEEP_DAYS PUID PGID TZ \
  CLICKUP_TOKEN CLICKUP_TEAM BLOCK_AGENT_TOKEN BLOCK_DESK BLOCK_PUBLIC_URL BLOCK_GOOGLE_CLIENT_ID \
  BLOCK_GOOGLE_CLIENT_SECRET BLOCK_LOGIN_EMAIL BLOCK_LOGIN_REQUIRED BLOCK_OPEN_HOSTS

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
  [ -n "$built" ] || docker image rm "$image" >/dev/null 2>&1 || true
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

people() { compose exec -T block block people "$@"; }
# Names the person who is already there and prints their id.
name_owner() {
  local id
  id=$(people list | sed -n '1s/ .*//p')
  people rename "$id" "$1" >/dev/null
  echo "$id"
}
# Puts the newest backup in the place of the database and starts again.
restore_newest() {
  compose down
  compose run --rm --no-deps -T --entrypoint sh backup -ec \
    'block restore "$(ls -t /backups/block-*.db | head -n 1)"'
  compose up -d
  wait_healthy
}

# The person is an id, needed once there are several.
pull() { curl -fsS ${1:+-H "X-Block-Person: $1"} "$url/api/sync?since=0"; }
# push <build> <json> [person]: prints the HTTP status.
push() {
  curl -sS -o /dev/null -w '%{http_code}' -X POST "$url/api/sync" ${3:+-H "X-Block-Person: $3"} \
    -H 'Content-Type: application/json' -H "X-Block-Build: $1" --data-binary "$2"
}
space() {
  jq -cn --arg id "$1" --arg name "$2" --argjson now "$(date +%s)000" '{changes: {containers:
    [{id: $id, name: $name, source_kind: "space", position: 1, updated_at: $now}]}}'
}
has() { pull "${2:-}" | jq -e --arg id "$1" 'any(.changes.containers[]?; .id == $id)' >/dev/null; }

step "Copy the tree to $work"
cd "$repo"
git ls-files -co --exclude-standard -z |
  while IFS= read -r -d '' file; do [ ! -e "$file" ] || printf '%s\0' "$file"; done |
  tar --null -T - -cf - | tar -xf - -C "$work"
cp "$work/.env.example" "$work/.env"
printf '%s\n' "COMPOSE_PROJECT_NAME=$project" "BLOCK_LAN_PORT=$port" "BLOCK_IMAGE=$image" \
  >>"$work/.env"

if [ -n "$built" ]; then
  step "Start $built"
  compose up -d --no-build
else
  step "Build and start"
  compose up -d --build
fi
wait_healthy

step "Health and web page"
curl -fsS "$url/api/health" | jq -e '.ok == true and .min_build > 0' >/dev/null ||
  fail "unexpected health answer"
version=$(sed -n '/^name = "block"$/{n;s/.*"\(.*\)"/\1/p}' Cargo.toml)
curl -fsS "$url/api/health" | jq -e --arg version "$version" '.version == $version' >/dev/null ||
  fail "the server does not report version $version"
page=$(curl -fsS "$url/")
grep -q 'id="root"' <<<"$page" || fail "no web page at /"
script=$(grep -o '/assets/[^"]*\.js' <<<"$page" | head -n 1)
curl -fsS -o /dev/null "$url$script" || fail "the page's script $script is not served"

if has_part install; then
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
  restore_newest
  has smoke-1 || fail "row missing from the restored backup"
  ! has smoke-2 || fail "the old database is still served"
  [ "$(push "$build" "$(space smoke-3 'After the restore')")" = 200 ] ||
    fail "the restored database is not writable"

  step "Several people, and copies on another machine"
  sleep 1 # backups are named by the second
  compose exec -T backup block backup --dir /backups
  "$work/deploy/pull-backup.sh" "$work/backups" "$work/copies"
  compgen -G "$work/copies/block-*.db" >/dev/null || fail "no copy in $work/copies"
  alex=$(name_owner Alex)
  has smoke-1 || fail "naming the owner changed something for their devices"
  people add Sam --id sam >/dev/null
  for person in "$alex" sam; do
    [ "$(push "$build" "$(space "smoke-$person" "$person")" "$person")" = 200 ] ||
      fail "push as $person was refused"
  done
  [ "$(push "$build" "$(space smoke-nobody Nobody)")" = 409 ] || fail "nobody could write"
  has smoke-1 "$alex" || fail "the owner lost the data there was"
  ! has "smoke-$alex" sam || fail "one person sees another's row"
  # The commands for a stopped server (docs/hosting.md).
  compose down
  compose run --rm --no-deps -T --entrypoint block backup \
    people email sam sam@example.com >/dev/null || fail "no email could be given while stopped"
  # Back to one unnamed owner, for what follows.
  restore_newest
  replaced=$(folders 'ls /data/replaced-*.db | tail -n 1')
  people list --db "$replaced" | grep -qx 'sam  Sam  sam@example.com' ||
    fail "the replaced database does not tell who was there"
  has smoke-1 || fail "the owner's data is not in the backup"
fi

for part in desktop phone; do
  has_part "$part" || continue
  step "Browser tests, $part"
  # Folders of its own, since a run empties them while another part may still be writing.
  (cd "$repo/web" && BLOCK_URL="$url" PLAYWRIGHT_HTML_OUTPUT_DIR="playwright-report/$part" \
    npm run test:e2e -- --project="$part" --output="test-results/$part")
done

# Last: from here on every request has to name a person.
if has_part people; then
  step "Browser tests, people"
  # Kim is never seeded: the test of a person with no data.
  name_owner Alex >/dev/null
  people add Sam >/dev/null
  people add Kim >/dev/null
  # Alex has coding agents too, whose Desk is nobody else's.
  token=$(python3 -c 'import secrets; print(secrets.token_hex(16))')
  printf '%s\n' BLOCK_DESK=true "BLOCK_AGENT_TOKEN=$token" >>"$work/.env"
  compose up -d --no-build
  wait_healthy
  (cd "$repo/web" && BLOCK_URL="$url" BLOCK_AGENT_TOKEN="$token" \
    npm run test:e2e -- --project=people)
fi

step "All checks passed"
