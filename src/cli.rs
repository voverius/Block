use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, bail, ensure};
use clap::{Args, Parser, Subcommand};
use sqlx::SqlitePool;

use crate::clickup::client::{Client, ClientConfig};
use crate::clickup::import::{self, ImportOptions, Summary};
use crate::clickup::parse::parse_date;
use crate::clickup_sync::ClickupSync;
use crate::desk::{Desk, notify};
use crate::login::visitor::{self, Tunnel};
use crate::login::{self, Login};
use crate::people::{self, People};
use crate::{backup, db, drawings, food, garmin, library, password, push, server};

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
    /// Put a backup in the place of the database, which is kept beside it (server stopped)
    Restore(RestoreArgs),
    /// See and change who this install is for; a running server follows at once
    People(PeopleArgs),
    /// Exit 0 when the server answers, for the container health check
    Health(HealthArgs),
    /// Fetch and recolour every exercise drawing into the folder beside the database
    Drawings(DrawingsArgs),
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
    /// Address Block is opened at, for Google sign-in (https://block.example.com)
    #[arg(long, env = "BLOCK_PUBLIC_URL")]
    pub public_url: Option<String>,
    /// Google OAuth client id; sign-in is on when it, the secret, the URL and an email are set
    #[arg(long, env = "BLOCK_GOOGLE_CLIENT_ID")]
    pub google_client_id: Option<String>,
    /// Google OAuth client secret
    #[arg(long, env = "BLOCK_GOOGLE_CLIENT_SECRET", hide_env_values = true)]
    pub google_client_secret: Option<String>,
    /// The Google account of the owner, whatever `block people` says; others are set there
    #[arg(long, env = "BLOCK_LOGIN_EMAIL", hide_env_values = true)]
    pub login_email: Option<String>,
    /// `true` refuses to start without sign-in, for installs reachable from the internet
    #[arg(long, env = "BLOCK_LOGIN_REQUIRED")]
    pub login_required: Option<String>,
    /// Home addresses that never ask to sign in (localhost:8080,192.168.1.10:8080)
    #[arg(long, env = "BLOCK_OPEN_HOSTS")]
    pub open_hosts: Option<String>,
    /// IP addresses the Cloudflare tunnel connects from, joined with ",", or `all` when nothing
    /// else can reach the server: only from there is the visitor's address believed
    #[arg(long, env = "BLOCK_TUNNEL_FROM", default_value = "")]
    pub tunnel_from: String,
    /// Google authorization endpoint
    #[arg(long, default_value = login::GOOGLE_AUTH_URL)]
    pub google_auth_url: String,
    /// Google token endpoint
    #[arg(long, default_value = login::GOOGLE_TOKEN_URL)]
    pub google_token_url: String,
    /// Where pictures of Google accounts may come from instead of Google
    #[arg(long, hide = true)]
    pub google_picture_url: Option<String>,
    /// Where Garmin answers
    #[arg(long, default_value = garmin::account::DEFAULT_BASE_URL, hide = true)]
    pub garmin_url: String,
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
pub struct RestoreArgs {
    /// SQLite database file
    #[arg(long, env = "BLOCK_DB", default_value = "data/block.db")]
    pub db: PathBuf,
    /// The backup to put in its place
    pub file: PathBuf,
}

#[derive(Debug, Args)]
pub struct PeopleArgs {
    /// SQLite database file
    #[arg(long, env = "BLOCK_DB", default_value = "data/block.db", global = true)]
    pub db: PathBuf,
    /// The owner's Google account, as the server has it
    #[arg(long, env = "BLOCK_LOGIN_EMAIL", hide_env_values = true, global = true)]
    pub login_email: Option<String>,
    #[command(subcommand)]
    pub change: PeopleChange,
}

#[derive(Debug, Subcommand)]
pub enum PeopleChange {
    /// Everyone's id, name and email, the owner first
    List,
    /// Add a person with an empty Block of their own
    Add {
        name: String,
        /// Google account they sign in with
        #[arg(long)]
        email: Option<String>,
        /// The id they had, for someone missing after a restore (a-z, 0-9 and -)
        #[arg(long)]
        id: Option<String>,
    },
    /// Change a person's name
    Rename { id: String, name: String },
    /// Change the Google account a person signs in with, or remove it
    Email { id: String, email: Option<String> },
    /// Give a person a new password, which is printed once, and sign them out everywhere
    Password { id: String },
}

#[derive(Debug, Args)]
pub struct HealthArgs {
    /// Health address of the server to ask
    #[arg(long, default_value = "http://127.0.0.1:8080/api/health")]
    pub url: String,
}

#[derive(Debug, Args)]
pub struct DrawingsArgs {
    /// SQLite database file
    #[arg(long, env = "BLOCK_DB", default_value = "data/block.db")]
    pub db: PathBuf,
    /// Accent to recolour for; the one chosen in Settings when not given
    #[arg(long, value_parser = ["blue", "violet", "teal", "rose", "orange", "graphite"])]
    pub accent: Option<String>,
}

#[derive(Debug, Subcommand)]
pub enum Source {
    /// Mirror a ClickUp workspace into the database; safe to re-run
    Clickup(ClickupArgs),
    /// Take over the Recommendations page: books, films, marks and settings; safe to re-run
    Reading(ReadingArgs),
    /// Import foods and recipes from JSON files; safe to re-run, keeps what was edited
    Food(FoodArgs),
    /// Read daily figures and activities from a Garmin database; safe to re-run
    Garmin(GarminArgs),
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
pub struct GarminArgs {
    /// SQLite database file
    #[arg(long, env = "BLOCK_DB", default_value = "data/block.db")]
    pub db: PathBuf,
    /// Whose figures they are, by id (block people list); the owner's when not given
    #[arg(long)]
    pub person: Option<String>,
    /// Garmin database file, opened read-only
    pub file: PathBuf,
}

#[derive(Debug, Args)]
pub struct FoodArgs {
    /// SQLite database file
    #[arg(long, env = "BLOCK_DB", default_value = "data/block.db")]
    pub db: PathBuf,
    /// Found recipes (recipes.json)
    #[arg(long)]
    pub recipes: Option<PathBuf>,
    /// Your own recipes (own-recipes-structured.json)
    #[arg(long)]
    pub own: Option<PathBuf>,
    /// Foods with their figures per 100 g (foods.json)
    #[arg(long)]
    pub foods: Option<PathBuf>,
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
        Command::Import {
            source: Source::Food(args),
        } => {
            let pool = db::open(&args.db).await?;
            let files = food::Files {
                recipes: args.recipes,
                own: args.own,
                foods: args.foods,
            };
            let counts = food::import(&pool, &files, now_ms()?).await?;
            for (table, count) in &counts.written {
                println!("  {table:<20}{count}");
            }
            println!("Left as you edited them: {}", counts.kept);
        }
        Command::Import {
            source: Source::Garmin(args),
        } => {
            let pool = db::open(&args.db).await?;
            let person = match args.person {
                Some(id) => {
                    let everyone = People::new(pool.clone(), None).all().await?;
                    if !everyone.iter().any(|person| person.id == id) {
                        bail!("there is no person with the id {id} (block people list)");
                    }
                    id
                }
                None => people::owner_id(&pool).await?,
            };
            let counts = garmin::import(&pool, &person, &args.file, now_ms()?).await?;
            println!("  garmin_days         {}", counts.days);
            println!("  garmin_activities   {}", counts.activities);
        }
        Command::Serve(args) => {
            // Checked before anything is opened or started.
            let required = login::is_required(args.login_required)?;
            let login = Login::configure(
                login::Values {
                    public_url: args.public_url,
                    client_id: args.google_client_id,
                    client_secret: args.google_client_secret,
                    email: args.login_email,
                    open_hosts: args.open_hosts,
                },
                login::Endpoints {
                    auth: args.google_auth_url,
                    token: args.google_token_url,
                    pictures: args.google_picture_url,
                },
            )?;
            let tunnel = Tunnel::parse(&args.tunnel_from)?;
            let pool = db::open(&args.db).await?;
            check_sign_in(&pool, login.as_ref(), required).await?;
            if let Some(login) = &login {
                let people = People::new(pool.clone(), login.email());
                people.end_sessions_of_strangers().await?;
            }
            let (key, _) = push::vapid(&pool, push::now_ms()).await?;
            let sender = Arc::new(push::WebPushSender::new(key, args.push_subject));
            let every = std::time::Duration::from_secs(args.push_interval.max(1));
            tokio::spawn(push::run(pool.clone(), sender.clone(), every));
            let garmin = garmin::account::Garmin::new(&args.garmin_url)?;
            tokio::spawn(garmin.clone().run(pool.clone()));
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
            let app = server::router_serve(
                pool,
                Some(args.static_dir),
                Some(clickup),
                login,
                desk,
                Some(garmin),
            );
            let listener = tokio::net::TcpListener::bind(args.addr).await?;
            tracing::info!("listening on {}", listener.local_addr()?);
            let app = visitor::told_to(app, tunnel);
            let app = app.into_make_service_with_connect_info::<SocketAddr>();
            axum::serve(listener, app).await?;
        }
        Command::Drawings(args) => {
            let pool = db::open(&args.db).await?;
            let accent = match args.accent {
                Some(accent) => accent,
                None => drawings::chosen_accent(&pool).await,
            };
            let store = drawings::Drawings::beside(&args.db);
            let (made, failed) = drawings::warm(store, &accent).await;
            println!("{made} pictures ready in {accent}");
            if !failed.is_empty() {
                bail!("{} failed:\n{}", failed.len(), failed.join("\n"));
            }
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
        Command::Restore(args) => {
            let kept = backup::restore(&args.file, &args.db, now_ms()?).await?;
            println!("Restored {}", args.file.display());
            if let Some(kept) = kept {
                println!("The database before it is now {}", kept.display());
            }
        }
        Command::People(args) => people(args).await?,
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

/// Google sign-in needs someone who can use it, a required one has to be on, and emails with
/// sign-in off promise a protection that is not there.
async fn check_sign_in(
    pool: &SqlitePool,
    login: Option<&Login>,
    required: bool,
) -> anyhow::Result<()> {
    let everyone = People::new(pool.clone(), login.and_then(Login::email));
    let everyone = everyone.all().await?;
    let emails = everyone.iter().any(|p| p.email.is_some());
    let password = everyone.iter().any(|p| p.owner && p.password);
    match login {
        _ if password => {}
        Some(_) if !emails => bail!(
            "Google sign-in is only partly configured: set BLOCK_LOGIN_EMAIL, an email with \
             `block people email`, or a password for the owner with `block people password`"
        ),
        Some(_) => {}
        None if required => bail!(
            "BLOCK_LOGIN_REQUIRED is true but nobody can sign in: give the owner a password with \
             `block people password`, or set up Google (docs/hosting.md, Signing in)"
        ),
        None if emails => tracing::warn!(
            "people have emails but sign-in is off: anyone who reaches Block can read and \
             change any person's data"
        ),
        None => {}
    }
    Ok(())
}

async fn people(args: PeopleArgs) -> anyhow::Result<()> {
    // Looking changes nothing, not even the version: the file may be a backup or an old copy.
    let pool = match args.change {
        PeopleChange::List => db::open_as_it_is(&args.db).await?,
        _ => db::open(&args.db).await?,
    };
    let people = People::new(pool, args.login_email.as_deref());
    match args.change {
        PeopleChange::List => {}
        PeopleChange::Add { name, email, id } => {
            people.add(&name, email.as_deref(), id.as_deref()).await?;
        }
        PeopleChange::Rename { id, name } => {
            people.change(&id, Some(&name), None).await?;
        }
        PeopleChange::Email { id, email } => people.set_email(&id, email.as_deref()).await?,
        PeopleChange::Password { id } => {
            let password = password::generated()?;
            let hash = password::hash(password.clone()).await?;
            people.set_password(&id, &hash, None).await?;
            println!("New password, to be changed in Settings: {password}");
        }
    }
    for person in people.all().await? {
        println!(
            "{}  {}  {}{}",
            person.id,
            Some(person.name)
                .filter(|n| !n.is_empty())
                .as_deref()
                .unwrap_or("(no name)"),
            person.email.as_deref().unwrap_or("(no email)"),
            if person.owner { "  owner" } else { "" }
        );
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

pub async fn import_reading(args: ReadingArgs) -> anyhow::Result<library::Imported> {
    let text = if args.file.as_os_str() == "-" {
        std::io::read_to_string(std::io::stdin())?
    } else {
        std::fs::read_to_string(&args.file)
            .with_context(|| format!("cannot read {}", args.file.display()))?
    };
    let bundle = serde_json::from_str(&text).context("not a reading bundle")?;
    let pool = db::open(&args.db).await?;
    let owner = people::owner_id(&pool).await?;
    Ok(library::import(&pool, &owner, bundle, now_ms()?).await?)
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
