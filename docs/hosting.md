# Hosting
This page is for the person who runs Block: how to reach it from outside, keep its data safe, move
it and fill it from ClickUp. The [README](../README.md#install) covers the installation itself.

## Google sign-in
Block has no login until you set one up. With it, one Google account (or one for each of
[several people](#several-people)) can read and change the data and everyone else gets only the
empty app. It needs an https address (the Tailscale or tunnel one
below), and `http://localhost:<port>` works for trying it out.

**Sync every device first.** Once sign-in is on, a browser can sign in only at `BLOCK_PUBLIC_URL`.
At any other address that is not [listed as a home address](#home-addresses), such as
`http://<machine>:8080`, its queued changes can no longer be sent. Each address also has its own
browser copy, which starts empty at a new one. So open each device at the address it uses now and
wait until Settings, under Sync, shows 0 pending changes. Then block notifications for that address
in the browser, or its reminders keep coming next to those of the new one.

1. In the Google Cloud console create an OAuth client of type "Web application" with the authorized
   redirect address `<BLOCK_PUBLIC_URL>/api/auth/callback`
2. Set all four in `.env`, then run `docker compose up -d`:
   ```bash
   BLOCK_PUBLIC_URL=https://block.example.com
   BLOCK_GOOGLE_CLIENT_ID=your-client-id
   BLOCK_GOOGLE_CLIENT_SECRET=your-client-secret
   BLOCK_LOGIN_EMAIL=owner@example.com
   ```
3. Open `BLOCK_PUBLIC_URL` and press Sign in

With [several people](#several-people), their emails in `BLOCK_PEOPLE` count too, so
`BLOCK_LOGIN_EMAIL` may be left out when the first entry has one. If the Google consent screen is in
testing, add every person's account there as a test user.

With only some of the four set, the server does not start and names the missing ones.
`BLOCK_LOGIN_REQUIRED=true` also stops it when none is set; the tunnel and cloud overlays set it,
so an install that used one before this existed needs the four values before its next start.

A sign-in lasts 400 days and renews itself with use. Sign out is in Settings, under Account.
Changing or removing an email ends that account's sessions.

### Home addresses
To never be asked to sign in at home, list the addresses you open Block at there:
```bash
BLOCK_OPEN_HOSTS=localhost:8080,192.168.1.10:8080
```
Each entry is `localhost` or a loopback or private IP address, with the port typed in the browser
(none means 80); write IPv6 as `[::1]:8080`. With sign-in on, any other entry stops the server from
starting. These addresses use plain `http` and behave as with sign-in off. A request that came
through a proxy, such as the Cloudflare tunnel or Tailscale's https address, still needs sign-in.

**Anyone who can reach the port can read and change everything**, of every person, because the
address a request asks for is whatever its sender writes. Set this only where the port is
reachable from your own network alone: never on a public server or with the port forwarded on your
router. Do not put a proxy of your own in front that rewrites the `Host` to a listed address
without adding a forwarding header such as `X-Forwarded-For`. With the Tailscale overlay this
includes every device on your tailnet. The tunnel and cloud overlays ignore the setting.

## Several people
One install can serve several people, each with data of their own: their tasks, time, budget and
reminders never mix. Name them in `.env`, then run `docker compose up -d`:
```bash
BLOCK_PEOPLE=alex:Alex:alex@example.com,sam:Sam:sam@example.com
```
Each entry is `id:Name` or `id:Name:email`. The id is up to 32 of `a-z`, `0-9` and `-`, and it
names the person's file, so do not change it later.

- **The first person is the owner and keeps the data there already is** (`data/block.db`). The
  ClickUp import and Sync button are theirs.
- Everyone else gets `data/people/<id>.db`. Taking a person out of the list keeps their file.
- With [Google sign-in](#google-sign-in), each person signs in with their own email and gets only
  their own data. `BLOCK_LOGIN_EMAIL` can stay as the owner's email, or be left out when the first
  entry has one; two different ones stop the server. Without an email, a person can use Block only
  at a [home address](#home-addresses).
- A browser that is subscribed to reminders gets those of the person it last subscribed as.

Each file is marked with its person's id when first used with `BLOCK_PEOPLE`. If the owner's file
belongs to someone else than the first entry (a reordered list, a removed owner, a wrong restore),
the server does not start and names both. Another person's file that is damaged or marked for
someone else takes only that person offline: their requests answer 503, the log says why, and the
nightly backup fails for them while saving everyone else.

**At home addresses, and without sign-in, the data is separate but not private:** whoever reaches
the app there can pick either person and read and change everything of theirs.

### Rename a person
First open Block on every device of that person and check that Settings, Sync shows 0 pending
changes. A device keeps the data of anyone but the owner under their id, so edits not yet sent
would stay behind in the old copy. After the rename the device asks again who is using it. With
sign-in, or with only one person left to choose, it moves to the new id by itself instead.

Changing an id needs the file and its mark renamed too. Make a backup, then stop the server. For
the owner, here from `alex` to `lex`, only the mark changes:
```bash
docker compose down
docker compose run --rm --no-deps --entrypoint block init mark-person --db /data/block.db lex
```
Anyone else, here from `sam` to `sammy`, also has their file and backup folder moved:
```bash
docker compose down
docker compose run --rm --no-deps --entrypoint sh init -ec '
  for end in db db-wal db-shm; do
    [ ! -e /data/people/sam.$end ] || mv /data/people/sam.$end /data/people/sammy.$end
  done
  mv /backups/people/sam /backups/people/sammy
  block mark-person --db /data/people/sammy.db sammy'
```
Then change the id in `BLOCK_PEOPLE`, run `docker compose up -d`, and rename `people/sam/` among
the [copies on another machine](#copies-on-another-machine). A backup made before the rename still
carries the old mark: after restoring one, run `mark-person` again. A backup of the owner from
before `BLOCK_PEOPLE` carries no mark at all, so whoever's file it is copied to would claim it:
never copy it to `people/<id>.db`.

### Remove a person
Taking someone out of `BLOCK_PEOPLE` keeps their data. To delete it for good, here `sam`, take
them out, run `docker compose up -d`, then remove their database, their backups on the server and
their copies on the other machine, in this order (a database still there is backed up again):
```bash
docker compose run --rm --no-deps --entrypoint sh init -ec 'rm -f /data/people/sam.db*'
docker compose run --rm --no-deps --entrypoint sh init -ec 'rm -rf /backups/people/sam'
rm -rf /path/to/backups/people/sam   # on the machine that keeps the copies
```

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
The order matters: turn on [Google sign-in](#google-sign-in) **first**, then add the public
hostname to the tunnel. Cloudflare Access is then not needed in front. `BLOCK_PUBLIC_URL` is that
hostname. Sync every device at its old address to 0 pending changes before this: the new address
starts with an empty browser copy, and an old one that is not
[listed as a home address](#home-addresses) can no longer sync.

Create a tunnel and set its token as `TUNNEL_TOKEN`. No port is published.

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

## Backups
Every night the `backup` service writes `backups/block-YYYYMMDD-HHMMSS.db` (UTC). It keeps the
newest one of each of the last 30 days and the first of every month. With
[several people](#several-people), that is the owner's; each of the others gets the same in
`backups/people/<id>/`. Make one now:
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

### Restore one person
The commands above restore the owner and leave everyone else alone. For another person, here
`sam`, make a backup first, then:
```bash
docker compose down
docker compose run --rm --no-deps --entrypoint sh init -ec \
  'rm -f /data/people/sam.db*; cp /backups/people/sam/block-YYYYMMDD-HHMMSS.db /data/people/sam.db'
docker compose up -d
```

### Copies on another machine
`deploy/pull-backup.sh` runs on the machine that keeps the copies and fetches them over SSH, so the
server holds no key to it. It checks the newest copy of every person, fails when one is over
36 hours old, and prunes on its own, so an emptied server cannot empty the copies. See also
[Remove a person](#remove-a-person).
```bash
deploy/pull-backup.sh server:/path/to/block/backups /path/to/backups
```
To run it every night, fill in `deploy/block-pull.service` and install it with
`deploy/block-pull.timer`.

## Move to another server
Never run both copies at once: they would take different changes and share one Tailscale identity.
1. On the old server make a backup, then run `docker compose down`.
2. Copy the whole folder, including `.env`, keeping the owners:
   ```bash
   ssh old-server 'sudo tar -C /path/to -cf - block' | ssh server 'sudo tar -C /path/to -xpf -'
   ```
3. On the new server run `docker compose up -d --build` and open the app.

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
