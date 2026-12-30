#!/usr/bin/env bash
# Runs on the machine that keeps the copies: fetches Block's nightly backups from the server,
# checks the newest one and prunes old copies here, whatever the server still holds.
# Usage: pull-backup.sh <host:/path/to/backups> <local dir>
set -euo pipefail

from=${1:?source, for example server:/path/to/block/backups}
to=${2:?local folder}
days=30
max_age_hours=36

mkdir -p "$to"
rsync -t --include='block-????????-??????.db' --exclude='*' -r --timeout=120 "$from/" "$to/"

python3 - "$to" "$days" "$max_age_hours" <<'PY'
import datetime, pathlib, re, sqlite3, sys

folder, days, max_age = pathlib.Path(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3])
name = re.compile(r"block-(\d{8}-\d{6})\.db")
found = sorted((m[1], p) for p in folder.iterdir() if (m := name.fullmatch(p.name)))
if not found:
    sys.exit("no backups found")

stamp, newest = found[-1]
taken = datetime.datetime.strptime(stamp + "+0000", "%Y%m%d-%H%M%S%z")
age = (datetime.datetime.now(datetime.timezone.utc) - taken).total_seconds() / 3600
db = sqlite3.connect(f"{newest.resolve().as_uri()}?mode=ro&immutable=1", uri=True)
result = db.execute("PRAGMA integrity_check").fetchone()[0]
db.close()
if result != "ok":
    sys.exit(f"{newest.name} is damaged: {result}")
if age > max_age:
    sys.exit(f"newest backup {newest.name} is {age:.0f} hours old")

first_of_month, last_of_day = {}, {}
for stamp, path in found:
    first_of_month.setdefault(stamp[:6], path)
    last_of_day[stamp[:8]] = path
keep = set(first_of_month.values()) | {last_of_day[d] for d in sorted(last_of_day)[-days:]}
for _, path in found:
    if path not in keep:
        path.unlink()
print(f"{newest.name} ok, {len(keep)} backups kept")
PY
