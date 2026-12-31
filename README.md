# Block

A self-hosted replacement for ClickUp for one person: calendar time blocking, time tracking, lists,
routines, reports and a budget. It runs as one small server with an offline-first web app for the
desktop and an installable app for the phone.

[//]: # (---)

## Linked Documents
- [Hosting](docs/hosting.md): sign-in, remote access, backups, a server move, ClickUp import
- [Block for agents](docs/agents.md): how a daily agent run fills and reads the Library
- [Architecture](docs/architecture.md): the parts, the sync, the API and the checks
- [Base Commands](docs/baseCommands.md): commands for development, testing and versions
- [Changelog](CHANGELOG.md): what each version changed
- [Agent Guide](AGENTS.md): rules for agents working in this repository

[//]: # (---)

## Install
Any machine with git, Docker and the Compose plugin 2.24 or newer runs it. The first build takes a
few minutes:
```bash
git clone https://github.com/voverius/Block.git && cd Block
cp .env.example .env
docker compose up -d --build
```
The app is then at `http://<machine>:8080`, its database in `data/` and the nightly copies in
`backups/`. Nothing in `.env` is required; the file describes every option.

**There is no login until you set one up**: whoever reaches the port can read and change
everything. Keep it on a trusted network, or turn on
[Google sign-in](docs/hosting.md#google-sign-in) and use one of the overlays for
[remote access](docs/hosting.md#remote-access).
Installing the app on a phone and using it offline need HTTPS, which the overlays provide.

[//]: # (---)

## Update
Database changes apply by themselves, and open browsers move to the new version. The version that
runs is shown in Settings, under Sync.

Move to the latest version:
```bash
git switch master && git pull && docker compose up -d --build
```

Or to a chosen one from the [releases](https://github.com/voverius/Block/releases):
```bash
git fetch --tags && git checkout vX.Y.Z && docker compose up -d --build
```
This is the way forward only. An older version refuses a database that a newer one has changed, so
to go back, put the copy from before the update in place **first**:
[Going back](docs/hosting.md#go-back-to-the-version-before-an-upgrade).

[//]: # (---)

## Built With
![Rust](https://img.shields.io/badge/rust-2024-orange?logo=rust&logoColor=white)
![SQLite](https://img.shields.io/badge/sqlite-sqlx-blue?logo=sqlite&logoColor=white)
![React](https://img.shields.io/badge/react-vite-61dafb?logo=react&logoColor=white)
![Docker](https://img.shields.io/badge/docker-ready-darkgreen?logo=docker&logoColor=white)
