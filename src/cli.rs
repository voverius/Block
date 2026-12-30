use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, bail, ensure};
use clap::{Args, Parser, Subcommand};

use crate::clickup::client::{Client, ClientConfig};
use crate::clickup::import::{self, ImportOptions, Summary};
use crate::clickup::parse::parse_date;
use crate::clickup_sync::ClickupSync;
use crate::desk::{Desk, notify};
use crate::{backup, db, library, push, server};

#[derive(Debug, Parser)]
#[command(
    name = "block",
    version,
    about = "Calendar time blocking and time tracking"
)]
pub struct Cli {
    #[command(subcommand)]
    pub command: Command,
}

#[derive(Debug, Subcommand)]
pub enum Command {
    /// Import data from another system
    Import {
        #[command(subcommand)]
        source: Source,
    },
    /// Serve the sync API and the web app
    Serve(ServeArgs),
    /// Write a database backup and prune old ones
    Backup(BackupArgs),
    /// Exit 0 when the server answers, for the container health check
    Health(HealthArgs),
}

#[derive(Debug, Args)]
pub struct ServeArgs {
    /// SQLite database file
    #[arg(long, env = "BLOCK_DB", default_value = "data/block.db")]
    pub db: PathBuf,
    /// Listen address
    #[arg(long, default_value = "0.0.0.0:8080")]
    pub addr: SocketAddr,
    /// Built web app to serve; skipped when the directory does not exist
    #[arg(long, default_value = "web/dist")]
    pub static_dir: PathBuf,
    /// Contact sent to push services with each Web Push (mailto: or https: URL)
    #[arg(
        long,
        env = "BLOCK_PUSH_SUBJECT",
        default_value = "mailto:block@localhost"
    )]
    pub push_subject: String,
    /// Seconds between checks for due reminders to push
    #[arg(long, env = "BLOCK_PUSH_INTERVAL", default_value_t = 30)]
    pub push_interval: u64,
    /// ClickUp personal API token for `POST /api/clickup/sync`; the endpoint answers 503 without
    #[arg(long, env = "CLICKUP_TOKEN", hide_env_values = true)]
    pub clickup_token: Option<String>,
    /// ClickUp API base URL for `POST /api/clickup/sync`
    #[arg(long, default_value = "https://api.clickup.com/api")]
    pub clickup_base_url: String,
    /// Workspace id for `POST /api/clickup/sync`, required when the token sees several
    #[arg(long, env = "CLICKUP_TEAM")]
    pub clickup_team: Option<String>,
    /// Show the Desk page: what the owner's coding agents do and ask. Needs `BLOCK_AGENT_TOKEN`
    #[arg(long, env = "BLOCK_DESK", value_parser = clap::builder::FalseyValueParser::new())]
    pub desk: bool,
}

#[derive(Debug, Args)]
pub struct BackupArgs {
    /// SQLite database file
    #[arg(long, env = "BLOCK_DB", default_value = "data/block.db")]
    pub db: PathBuf,
    /// Directory that receives the timestamped backups
    #[arg(long)]
    pub dir: PathBuf,
    /// Days that keep their newest backup; the first backup of every month always stays
    #[arg(long, env = "BLOCK_BACKUP_KEEP_DAYS", default_value_t = 30,
        value_parser = clap::value_parser!(u32).range(1..))]
    pub keep_days: u32,
}

#[derive(Debug, Args)]
pub struct HealthArgs {
    /// Health address of the server to ask
    #[arg(long, default_value = "http://127.0.0.1:8080/api/health")]
    pub url: String,
}

#[derive(Debug, Subcommand)]
pub enum Source {
    /// Mirror a ClickUp workspace into the database; safe to re-run
    Clickup(ClickupArgs),
    /// Take over the Recommendations page: books, films, marks and settings; safe to re-run
    Reading(ReadingArgs),
}

#[derive(Debug, Args)]
pub struct ReadingArgs {
    /// SQLite database file
    #[arg(long, env = "BLOCK_DB", default_value = "data/block.db")]
    pub db: PathBuf,
    /// Bundle to import (JSON), or - to read it from standard input
    pub file: PathBuf,
}

#[derive(Debug, Args)]
pub struct ClickupArgs {
    /// SQLite database file
    #[arg(long, env = "BLOCK_DB", default_value = "data/block.db")]
    pub db: PathBuf,
    /// ClickUp personal API token
    #[arg(long, env = "CLICKUP_TOKEN", hide_env_values = true)]
    pub token: Option<String>,
    /// ClickUp API base URL
    #[arg(long, default_value = "https://api.clickup.com/api")]
    pub base_url: String,
    /// Workspace id, required when the token sees several
    #[arg(long)]
    pub team: Option<String>,
    /// First day of time entries to fetch (YYYY-MM-DD)
    #[arg(long, value_parser = parse_since)]
    pub since: Option<i64>,
    /// Client-side request throttle per minute; 0 disables it
    #[arg(long, default_value_t = 100)]
    pub rate_limit: u32,
    /// Only refresh views, from the spaces, folders and lists already imported
    #[arg(long)]
    pub views_only: bool,
    /// Only rebuild the budget expenses from the budget list already stored; no token, no API
    #[arg(long)]
    pub budget_only: bool,
}

fn parse_since(text: &str) -> Result<i64, String> {
    parse_date(text).ok_or_else(|| format!("expected YYYY-MM-DD, got {text:?}"))
}

fn now_ms() -> anyhow::Result<i64> {
    Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as i64)
}

pub async fn run(cli: Cli) -> anyhow::Result<()> {
    match cli.command {
        Command::Import {
            source: Source::Clickup(args),
        } => {
            let summary = import(args).await?;
            println!("Imported rows per table:");
            for (table, count) in &summary.counts {
                println!("  {table:<16}{count}");
            }
        }
        Command::Import {
            source: Source::Reading(args),
        } => {
            let summary = import_reading(args).await?;
            println!("{}", serde_json::to_string_pretty(&summary)?);
        }
        Command::Serve(args) => {
            let pool = db::open(&args.db).await?;
            let (key, _) = push::vapid(&pool, push::now_ms()).await?;
            let sender = push::WebPushSender::new(key, args.push_subject);
            let every = std::time::Duration::from_secs(args.push_interval.max(1));
            tokio::spawn(push::run(pool.clone(), sender.clone(), every));
            let clickup = ClickupSync::new(
                args.clickup_token,
                &args.clickup_base_url,
                args.clickup_team.filter(|team| !team.is_empty()),
            );
            let desk = desk(
                args.desk,
                std::env::var("BLOCK_AGENT_TOKEN").ok().as_deref(),
            )?;
            if let Some(desk) = &desk {
                tokio::spawn(notify::run(desk.clone(), pool.clone(), sender));
            }
            let app = server::router_with_clickup(pool, Some(args.static_dir), Some(clickup), desk);
            let listener = tokio::net::TcpListener::bind(args.addr).await?;
            tracing::info!("listening on {}", listener.local_addr()?);
            axum::serve(listener, app).await?;
        }
        Command::Backup(args) => {
            let pool = db::open(&args.db).await?;
            let outcome = backup::run(&pool, &args.dir, now_ms()?, args.keep_days).await?;
            println!(
                "Backed up to {}, removed {} old",
                outcome.path.display(),
                outcome.removed.len()
            );
        }
        Command::Health(args) => health(args).await?,
    }
    Ok(())
}

/// The Desk when it is `on`, which takes a token.
pub fn desk(on: bool, token: Option<&str>) -> anyhow::Result<Option<Desk>> {
    let desk = Desk::new(token, std::time::Duration::from_secs(8)).filter(|_| on);
    ensure!(
        !on || desk.is_some(),
        "BLOCK_DESK needs BLOCK_AGENT_TOKEN (docs/hosting.md, Desk)"
    );
    Ok(desk)
}

pub async fn import(args: ClickupArgs) -> anyhow::Result<Summary> {
    if args.budget_only {
        let pool = db::open(&args.db).await?;
        return crate::clickup::budget::import(&pool, now_ms()?).await;
    }
    let Some(token) = args.token.filter(|token| !token.is_empty()) else {
        bail!("set CLICKUP_TOKEN (in .env or the environment) or pass --token");
    };
    let mut config = ClientConfig::new(&args.base_url, &token);
    config.rate_per_minute = args.rate_limit;
    let client = Client::new(config)?;
    let pool = db::open(&args.db).await?;
    let options = ImportOptions {
        team: args.team,
        since: args.since,
        views_only: args.views_only,
        now_ms: now_ms()?,
    };
    import::run(&client, &pool, &options).await
}

pub async fn import_reading(args: ReadingArgs) -> anyhow::Result<library::Imported> {
    let text = if args.file.as_os_str() == "-" {
        std::io::read_to_string(std::io::stdin())?
    } else {
        std::fs::read_to_string(&args.file)
            .with_context(|| format!("cannot read {}", args.file.display()))?
    };
    let bundle = serde_json::from_str(&text).context("not a reading bundle")?;
    let pool = db::open(&args.db).await?;
    Ok(library::import(&pool, bundle, now_ms()?).await?)
}

/// Asks a running server for its health; anything but Block's own `{"ok": true}` is an error.
pub async fn health(args: HealthArgs) -> anyhow::Result<()> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(4))
        .build()?;
    let response = client.get(&args.url).send().await?.error_for_status()?;
    let body: serde_json::Value = response.json().await?;
    if body["ok"] != true {
        bail!("{} did not answer ok", args.url);
    }
    Ok(())
}
