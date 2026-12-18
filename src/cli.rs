use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::bail;
use clap::{Args, Parser, Subcommand};

use crate::clickup::client::{Client, ClientConfig};
use crate::clickup::import::{self, ImportOptions, Summary};
use crate::clickup::parse::parse_date;
use crate::db;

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
}

fn parse_since(text: &str) -> Result<i64, String> {
    parse_date(text).ok_or_else(|| format!("expected YYYY-MM-DD, got {text:?}"))
}

pub async fn execute(cli: Cli) -> anyhow::Result<Summary> {
    let Command::Import {
        source: Source::Clickup(args),
    } = cli.command;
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
        now_ms: SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as i64,
    };
    import::run(&client, &pool, &options).await
}
