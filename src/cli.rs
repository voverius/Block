use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::bail;
use clap::{Args, Parser, Subcommand};

use crate::clickup::client::{Client, ClientConfig};
use crate::clickup::import::{self, ImportOptions, Summary};
use crate::clickup::parse::parse_date;
use crate::clickup_sync::ClickupSync;
use crate::login::{self, Login};
use crate::people::{self, People};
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
    Serve(Box<ServeArgs>),
    /// Write a database backup and prune old ones
    Backup(BackupArgs),
    /// Say whose a database is, to rename a person of BLOCK_PEOPLE (server stopped)
    MarkPerson(MarkArgs),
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
    /// Address Block is opened at, for Google sign-in (https://block.example.com)
    #[arg(long, env = "BLOCK_PUBLIC_URL")]
    pub public_url: Option<String>,
    /// Google OAuth client id; sign-in is on when it, the secret, the email and the URL are set
    #[arg(long, env = "BLOCK_GOOGLE_CLIENT_ID")]
    pub google_client_id: Option<String>,
    /// Google OAuth client secret
    #[arg(long, env = "BLOCK_GOOGLE_CLIENT_SECRET", hide_env_values = true)]
    pub google_client_secret: Option<String>,
    /// The one Google account allowed to sign in
    #[arg(long, env = "BLOCK_LOGIN_EMAIL", hide_env_values = true)]
    pub login_email: Option<String>,
    /// People with data of their own, the owner first (alex:Alex:alex@example.com,sam:Sam)
    #[arg(long, env = "BLOCK_PEOPLE", hide_env_values = true)]
    pub people: Option<String>,
    /// `true` refuses to start without sign-in, for installs reachable from the internet
    #[arg(long, env = "BLOCK_LOGIN_REQUIRED")]
    pub login_required: Option<String>,
    /// Home addresses that never ask to sign in (localhost:8080,192.168.1.10:8080)
    #[arg(long, env = "BLOCK_OPEN_HOSTS")]
    pub open_hosts: Option<String>,
    /// Google authorization endpoint
    #[arg(long, default_value = login::GOOGLE_AUTH_URL)]
    pub google_auth_url: String,
    /// Google token endpoint
    #[arg(long, default_value = login::GOOGLE_TOKEN_URL)]
    pub google_token_url: String,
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
pub struct MarkArgs {
    /// The person's database file
    #[arg(long)]
    pub db: PathBuf,
    /// Their id in BLOCK_PEOPLE
    pub id: String,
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
            // Checked before anything is opened or started.
            let people = people::parse(args.people.as_deref(), args.login_email.as_deref())?;
            let login = Login::configure_for(
                login::Values {
                    public_url: args.public_url,
                    client_id: args.google_client_id,
                    client_secret: args.google_client_secret,
                    email: args.login_email,
                    required: args.login_required,
                    open_hosts: args.open_hosts,
                },
                &people,
                login::Endpoints {
                    auth: args.google_auth_url,
                    token: args.google_token_url,
                },
            )?;
            if people::emails_unused(&people, login.is_some()) {
                tracing::warn!(
                    "BLOCK_PEOPLE has emails but sign-in is off: anyone who reaches Block can \
                     read and change any person's data"
                );
            }
            let people = People::open(&args.db, people).await?;
            let (key, _) = push::vapid(people.owner(), push::now_ms()).await?;
            let sender = Arc::new(push::WebPushSender::new(key, args.push_subject));
            let every = std::time::Duration::from_secs(args.push_interval.max(1));
            tokio::spawn(push::run(people.pools(), sender, every));
            let clickup = ClickupSync::new(
                args.clickup_token,
                &args.clickup_base_url,
                args.clickup_team.filter(|team| !team.is_empty()),
            );
            let app = server::router_serve(people, Some(args.static_dir), Some(clickup), login);
            let listener = tokio::net::TcpListener::bind(args.addr).await?;
            tracing::info!("listening on {}", listener.local_addr()?);
            axum::serve(listener, app).await?;
        }
        Command::Backup(args) => {
            let results = backup::run_all(&args.db, &args.dir, now_ms()?, args.keep_days).await;
            let mut failures = Vec::new();
            for result in results {
                match result {
                    Ok(outcome) => println!(
                        "Backed up to {}, removed {} old",
                        outcome.path.display(),
                        outcome.removed.len()
                    ),
                    Err(error) => failures.push(format!("{error:#}")),
                }
            }
            if !failures.is_empty() {
                bail!("backup failed: {}", failures.join("; "));
            }
        }
        Command::MarkPerson(args) => {
            people::mark(&args.db, &args.id).await?;
            println!("{} is now {}'s", args.db.display(), args.id);
        }
        Command::Health(args) => health(args).await?,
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
