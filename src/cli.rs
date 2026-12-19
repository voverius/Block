use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::bail;
use clap::{Args, Parser, Subcommand};

use crate::clickup::client::{Client, ClientConfig};
use crate::clickup::import::{self, ImportOptions, Summary};
use crate::clickup::parse::parse_date;
use crate::{backup, db, push, server};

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
}

#[derive(Debug, Args)]
pub struct BackupArgs {
    /// SQLite database file
    #[arg(long, env = "BLOCK_DB", default_value = "data/block.db")]
    pub db: PathBuf,
    /// Directory that receives the timestamped backups
    #[arg(long)]
    pub dir: PathBuf,
}

#[derive(Debug, Subcommand)]
pub enum Source {
    /// Mirror a ClickUp workspace into the database; safe to re-run
    Clickup(ClickupArgs),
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
        Command::Serve(args) => {
            let pool = db::open(&args.db).await?;
            let (key, _) = push::vapid(&pool, push::now_ms()).await?;
            let sender = push::WebPushSender::new(key, args.push_subject);
            let every = std::time::Duration::from_secs(args.push_interval.max(1));
            tokio::spawn(push::run(pool.clone(), sender, every));
            let app = server::router(pool, Some(args.static_dir));
            let listener = tokio::net::TcpListener::bind(args.addr).await?;
            tracing::info!("listening on {}", listener.local_addr()?);
            axum::serve(listener, app).await?;
        }
        Command::Backup(args) => {
            let pool = db::open(&args.db).await?;
            let outcome = backup::run(&pool, &args.dir, now_ms()?).await?;
            println!(
                "Backed up to {}, removed {} old",
                outcome.path.display(),
                outcome.removed.len()
            );
        }
    }
    Ok(())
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
