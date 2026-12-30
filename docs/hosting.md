# Hosting
This page is for the person who runs Block: how to reach it from outside, keep its data safe, move
it and fill it from ClickUp. The [README](../README.md#install) covers the installation itself.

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
Create a tunnel, protect the hostname on your domain with Cloudflare Access **first**, and set the
tunnel's token as `TUNNEL_TOKEN`. No port is published.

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
newest one of each of the last 30 days and the first of every month. Make one now:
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

### Copies on another machine
`deploy/pull-backup.sh` runs on the machine that keeps the copies and fetches them over SSH, so the
server holds no key to it. It checks the newest copy, fails when that is over 36 hours old, and
prunes on its own, so an emptied server cannot empty the copies.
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

## Library
The Library page is filled by an agent that runs once a day. [Block for agents](agents.md) tells the
agent what to send.

To let only that agent in, put a long random text in `.env` as `BLOCK_AGENT_TOKEN` (for example from
`openssl rand -hex 32`), run `docker compose up -d` and give the agent the same text. Without it,
`/api/agent` is as open as the rest of Block. It does not protect the rest: the
[remote access](#remote-access) you chose does.

### Import the old Recommendations page
```sh
docker compose exec -T block block import reading - < reading.json
```

`reading.json` holds the books, films, marks and settings of that page. Running it again is safe:
marks and settings that Block already has always win.

## Desk
The Desk shows what your coding agents do and which of their questions wait for you. The agents run
on your computer beside a small server of their own, and `deploy/desk-sender.py` connects that
server with Block. It only makes calls to Block, so nothing on your computer has to be reachable.

Anyone who can open Block can read the Desk and answer for you. Turn it on only where that is you.

1. In Block's `.env`, set `BLOCK_DESK=true` and `BLOCK_AGENT_TOKEN` to a long random text, for
   example from `openssl rand -hex 32`. Then run `docker compose up -d`
2. On the computer with the agents, install the sender
   ```bash
   install -D deploy/desk-sender.py ~/.local/share/block/desk-sender.py
   install -D deploy/desk-sender.service ~/.config/systemd/user/desk-sender.service
   install -D -m 600 /dev/null ~/.config/block/desk.env
   ```
3. Fill in `~/.config/block/desk.env`
   ```bash
   DESK_URL=http://127.0.0.1:9000/desk
   BLOCK_URL=http://<block address>:8080
   BLOCK_AGENT_TOKEN=<the same text>
   DESK_NAME=<what the page is called>
   DESK_LOGO=<path of a small PNG with a transparent background>
   ```
   The last two are optional. Without them the page is called Desk
4. Start it
   ```bash
   systemctl --user enable --now desk-sender
   ```

While the computer is off, the page says that it is old and from when. `journalctl --user -u
desk-sender` tells what the sender cannot reach.

### Notifications

Press "Notify me" on the Desk, once on each device. Each question that starts to wait then sends one
notification, within a minute, and it goes away once the question is answered. A tap opens the
question. Block must be opened over https for this.

On a computer the installed app shows the number of questions on its icon. Android counts the app's
notifications instead, so there a reminder of a task counts too. Samsung shows that as a number
under Settings, Notifications, App icon badges.

### Threads of a Claude project

Threads run in the cloud, so they report to Block themselves. For that Block must be reachable from
the internet over https, behind a sign-in.

1. In the settings of the project's cloud environment, allow Block's host under network access and
   set `BLOCK_URL` and `BLOCK_AGENT_TOKEN`. Every session in that environment can read the token
2. Add this to the project's instructions, with the project's name and address filled in
   ```text
   Report this thread to my desk: at the start of a turn, when what you do changes, and as the last
   step before a turn ends. GET $BLOCK_URL/api/agent/desk with the header "Authorization:
   Bearer $BLOCK_AGENT_TOKEN" says how, under Threads. The project is <name>, and the
   url is <project address>?thread=<thread id>. If a report fails, carry on without it.
   ```

Reports are kept in the database until the thread is done, so they are part of a backup.
