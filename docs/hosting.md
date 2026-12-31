# Hosting
This page is for the person who runs Block: how to reach it from outside, keep its data safe, move
it and fill it from ClickUp. The [README](../README.md#install) covers the installation itself.

## Signing in
Block asks nobody to sign in until the owner has a password or Google is set up. From then on every
address asks, also the machine Block runs on, and each person gets only their own data. Someone who
forgot their password can sign in with Google, and the other way round.

### Passwords
You sign in with your name in Block, in any letter case, and your password. It works at every
address of Block, with or without https, and needs no other service.
- **The owner** sets the first one in Settings, under Account, which turns signing in on
- **Everyone else** gets their first one from the shell, once they are [added](#several-people), and
  changes it in Settings. This also replaces a forgotten password, and works while Block runs:
  ```bash
  docker compose exec block block people password <id>
  ```
- A new password signs that person out on their other devices
- After five wrong ones the name has to wait, from 30 seconds up to 15 minutes. Google still works,
  and so does a browser where that person has signed in before: it has five tries of its own
- After twenty wrong ones, for whatever names, the visitor has to wait too. Through a Cloudflare
  tunnel this needs [`BLOCK_TUNNEL_FROM`](#cloudflare-tunnel)
- Over plain `http` the password can be read by whoever listens on that network, so use the https
  address wherever the network is not yours
- Whoever changes their name in Settings signs in with the new one

**Agents need the token now.** Once Block asks to sign in, so does `/api/agent`. Set
[`BLOCK_AGENT_TOKEN`](#library) for the daily run before you set the first password.

### Google
With it, one Google account for each person signs in beside the password. It needs an https address
(the Tailscale or tunnel one below), and `http://localhost:<port>` works for trying it out. Google
comes back only to that address, so everywhere else you use the password.

**Without passwords, sync every device first.** A browser can then sign in only at
`BLOCK_PUBLIC_URL`. At any other address that is not [listed as a home address](#home-addresses),
such as `http://<machine>:8080`, its queued changes can no longer be sent. Each address has its own
browser copy, which starts empty at a new one. So open each device at the address it uses now and
wait until Settings, under Sync, shows 0 pending changes. Then block notifications for that address
in the browser, or its reminders keep coming next to those of the new one.

1. In the Google Cloud console create an OAuth client of type "Web application" with the authorized
   redirect address `<BLOCK_PUBLIC_URL>/api/auth/callback`
2. Set these in `.env`, then run `docker compose up -d`:
   ```bash
   BLOCK_PUBLIC_URL=https://block.example.com
   BLOCK_GOOGLE_CLIENT_ID=your-client-id
   BLOCK_GOOGLE_CLIENT_SECRET=your-client-secret
   ```
3. Open `BLOCK_PUBLIC_URL`, sign in with your password and press Link Google in Settings, under
   Account. Everyone does this for themselves

Without passwords, set `BLOCK_LOGIN_EMAIL=owner@example.com` too: it is the owner's account, and
cannot be changed in the app then. [Other people](#several-people) can also sign in with the email
they were added with. If the Google consent screen is in testing, add every person's account there
as a test user.

With only some of them set, the server does not start and names the missing ones. Only
`BLOCK_LOGIN_EMAIL` may be left out, once the owner has a password or someone has an email in
`block people`. `BLOCK_LOGIN_REQUIRED=true` also stops it while nobody can sign in; the tunnel and
cloud overlays set it, so there the owner needs a password, or Google its values, before the start:
```bash
docker compose run --rm --no-deps --entrypoint block backup people list
docker compose run --rm --no-deps --entrypoint block backup people rename <id> Alex
docker compose run --rm --no-deps --entrypoint block backup people password <id>
```

A sign-in lasts 400 days and renews itself with use. Sign out is in the menu of the avatar and
in Settings, under Account. It sends what was not sent yet and shows the page to sign in on, for you
or someone else. Until then nothing of Block shows on that
device, also without a connection. While signed in, Block goes on working without one. Changes that
could not be sent wait on the device for the person who made them.

This keeps people apart in the app. The copy on the device is not encrypted, so someone who can use
its browser tools could still read it: give people who must not their own account on the computer.
Changing or removing an email ends that account's sessions.

### Home addresses
With a password you can sign in anywhere, so you hardly need this. It works only with Google set up.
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
reminders never mix. Whoever was there first is the owner and keeps the data there is. The list is
kept in the database and changed from the shell, and a running server follows at once.

See who is there, each with their id
```bash
docker compose exec block block people list
```

Name the owner, which has to come first, with the id from that list or in Settings, under Account
```bash
docker compose exec block block people rename <id> Alex
```

Add someone
```bash
docker compose exec block block people add Sam --email sam@example.com
```

Change an email, or remove it by leaving it out
```bash
docker compose exec block block people email <id> sam@example.com
```

- With [signing in](#signing-in) on, each person signs in with their own password or Google account
  and gets only their own data. The owner's email is `BLOCK_LOGIN_EMAIL` when that is set
- Where nobody signs in, a device asks once who is using it. The devices the owner already uses ask
  too, from the moment there is a second person: choosing the owner keeps their data and unsent
  changes
- The avatar under Settings, or in the header of a phone, shows who is using a device. Its
  menu signs out, or switches to someone else where nobody signs in. Everyone changes their own name and colour in Settings, under Account
- There they can also give themselves a picture, by tapping their avatar. Only a small copy without
  the place it was taken is sent
- Who has no picture gets that of their Google account when they link it or sign in with it. Block
  keeps a copy, so browsers never ask Google for one. A picture they choose, or remove, is left
  alone, and "Use Google picture" in the same menu brings Google's back
- Budget, Reports, the [Library](#library), the [Desk](#desk), the ClickUp import and the Sync
  button are the owner's. Everyone else has Overview, Calendar, Folders, Timer and Settings
- A browser that is subscribed to reminders gets those of the person it last subscribed as

**At home addresses, and without sign-in, the data is separate but not private:** whoever reaches
the app there can pick any person and read and change everything of theirs.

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
The order matters: turn on [signing in](#signing-in) **first**, then add the public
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
When `cloudflared` runs elsewhere, or next to Tailscale, tell Block the IP address it connects from,
so that wrong passwords are limited for each visitor and not only for each name. Block logs that
address once, at the first visit through the tunnel. The first overlay needs no value:
```bash
BLOCK_TUNNEL_FROM=192.168.1.5
```

## Backups
Every night the `backup` service writes `backups/block-YYYYMMDD-HHMMSS.db` (UTC), which holds
everyone's data. It keeps the newest one of each of the last 30 days and the first of every month.
A Garmin key that someone entered is in it too. Make one now:
```bash
docker compose exec backup block backup --dir /backups
```

### Restore
This replaces the data of everyone, and the list of people. With several, note that list first:
```bash
docker compose exec block block people list
```
Then stop the server, restore, and start it again, with the chosen name in the second command:
```bash
docker compose down
docker compose run --rm --no-deps --entrypoint block backup \
  restore /backups/block-YYYYMMDD-HHMMSS.db
docker compose up -d
```
The database that was there stays beside the new one as `data/replaced-block-YYYYMMDD-HHMMSS.db`,
until you delete it. Every device then downloads the restored data and sends what it had not sent
yet.

Someone added after the backup was made is not in it, and neither is their data. Add them again
under the id they had, and their devices send their unsent changes there:
```bash
docker compose exec block block people add Sam --id <id> --email sam@example.com
```

The database that was replaced still has the ids and emails. Looking there changes nothing in it:
```bash
docker compose exec block block people list --db /data/replaced-block-YYYYMMDD-HHMMSS.db
```

**The server does not start and says sign-in is only partly configured?** With `BLOCK_LOGIN_EMAIL`
left out, someone in `people` needs an email, and the backup is from before anyone had one. See the
ids and give the owner theirs while the server is stopped:
```bash
docker compose stop
docker compose run --rm --no-deps --entrypoint block backup people list
docker compose run --rm --no-deps --entrypoint block backup people email <id> alex@example.com
docker compose up -d
```

### Go back to the version before an upgrade
Before a new version changes the database, it copies it to `data/before-<number>.db`, and it does
not start when it cannot. An older version refuses a changed database, so going back needs that
copy. What was entered after the upgrade is not in it. The number is that of the newest change the
database lacked, so it depends on the version you came from. List the copies with
`docker compose exec block ls /data`.

**Sync every device first.** Open Block on each until Settings, under Sync, shows 0 pending
changes, then close it. A change of a setting that still waits means nothing to an older version,
and can stop that device from syncing there.

Restore the copy while the newer version is still installed, then start the older one:
```bash
docker compose down
docker compose run --rm --no-deps --entrypoint block backup restore /data/before-<number>.db
git checkout <older version>
docker compose up -d --build
```
With `BLOCK_IMAGE` set, name the older image there instead of the last two lines, and run
`docker compose up -d`. The copy is as large as the database: delete it once you are happy with the
new version.

A version from before [several people](#several-people) knows only the owner. The devices of
everyone else send it nothing and take nothing from it. Once they load that older version they show
the owner's data, while their own copy and unsent changes stay on the device for when the newer
version returns.

### Copies on another machine
`deploy/pull-backup.sh` runs on the machine that keeps the copies and fetches them over SSH, so the
server holds no key to it. It checks the newest one, fails when that is over 36 hours old, and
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
`/api/agent` is as open as the rest of Block, [sign-in](#signing-in) included. The token does
not protect the rest: sign-in or the [remote access](#remote-access) you chose does.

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

With [several people](#several-people) only the owner sees the Desk, answers there and gets its
notifications. Who opens Block without signing in, at home or with sign-in off, can choose the
owner, though, and then read the Desk and answer for you. Turn it on only where that is fine.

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
the internet over https, behind a [sign-in](#signing-in). The token is all they need there: it
opens `/api/agent`, the Desk's agent side, the [Library](#library)'s and `/api/food`, and nothing
else.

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
