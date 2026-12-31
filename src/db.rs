use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context, ensure};
use sqlx::migrate::Migrator;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{AssertSqlSafe, Connection, SqliteConnection, SqlitePool};

static MIGRATIONS: Migrator = sqlx::migrate!("./migrations");

/// Opens (creating if needed) the database file and applies the embedded migrations. A database
/// that already holds something is copied to `before-<version>.db` beside it first.
pub async fn open(path: &Path) -> anyhow::Result<SqlitePool> {
    let folder = folder(path);
    std::fs::create_dir_all(folder).with_context(|| format!("creating {}", folder.display()))?;
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .with_context(|| format!("opening {}", path.display()))?;
    // The server and the nightly backup may start together: one of them upgrades.
    let _alone = match pending(&pool).await? {
        Some(_) => lock(folder).await,
        None => None,
    };
    if let Some(Pending::Upgrade { to }) = pending(&pool).await? {
        copy_before(&pool, folder, to).await?;
    }
    MIGRATIONS.run(&pool).await?;
    let mut tx = pool.begin().await?;
    seed_catalogue(&mut tx)
        .await
        .context("adding the shipped catalogue")?;
    tx.commit().await?;
    Ok(pool)
}

/// Gives every person the shipped exercises and plans they do not have yet. A row somebody changed
/// or deleted stays as it is: deleting is soft, so its id is still taken.
pub(crate) async fn seed_catalogue(conn: &mut SqliteConnection) -> sqlx::Result<()> {
    sqlx::raw_sql(include_str!("catalogue.sql"))
        .execute(conn)
        .await?;
    Ok(())
}

/// Opens a database to read its people, without creating, upgrading or changing anything.
pub async fn open_as_it_is(path: &Path) -> anyhow::Result<SqlitePool> {
    ensure!(path.is_file(), "there is no file at {}", path.display());
    let options = SqliteConnectOptions::new().filename(path).read_only(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .with_context(|| format!("opening {}", path.display()))?;
    let known: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sqlite_master WHERE name = 'people'")
        .fetch_one(&pool)
        .await
        .with_context(|| format!("reading {}", path.display()))?;
    ensure!(
        known > 0,
        "{} is from before Block had people: starting the server upgrades it",
        path.display()
    );
    Ok(pool)
}

/// The folder a database file is in.
pub fn folder(path: &Path) -> &Path {
    match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        _ => Path::new("."),
    }
}

enum Pending {
    New,
    /// Some migrations were applied before; `to` is the newest of those that were not.
    Upgrade {
        to: i64,
    },
}

/// What the embedded migrations still have to do here, if anything.
async fn pending(pool: &SqlitePool) -> sqlx::Result<Option<Pending>> {
    let known: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
    )
    .fetch_one(pool)
    .await?;
    let applied: HashSet<i64> = match known {
        0 => HashSet::new(),
        _ => sqlx::query_scalar("SELECT version FROM _sqlx_migrations")
            .fetch_all(pool)
            .await?
            .into_iter()
            .collect(),
    };
    let newest = MIGRATIONS
        .iter()
        .map(|migration| migration.version)
        .filter(|version| !applied.contains(version))
        .max();
    Ok(newest.map(|to| match applied.is_empty() {
        true => Pending::New,
        false => Pending::Upgrade { to },
    }))
}

/// Locks the folder until dropped. Best effort: without file locks the upgrade still runs.
async fn lock(folder: &Path) -> Option<std::fs::File> {
    let folder = std::fs::File::open(folder).ok()?;
    tokio::task::spawn_blocking(move || folder.lock().ok().map(|()| folder))
        .await
        .ok()?
}

/// Copies the database to `before-<to>.db`, unless that is there already from an upgrade that
/// then failed. A copy of anything else is left alone, and this one gets the next free name.
async fn copy_before(pool: &SqlitePool, folder: &Path, to: i64) -> anyhow::Result<()> {
    let now = state(&mut *pool.acquire().await?).await;
    let mut path = folder.join(format!("before-{to}.db"));
    let mut next = 2;
    while path.exists() {
        if copy_of(&path, &now).await {
            return Ok(());
        }
        path = folder.join(format!("before-{to}-{next}.db"));
        next += 1;
    }
    copy(pool, &path)
        .await
        .with_context(|| format!("not upgrading without a copy at {}", path.display()))?;
    tracing::info!("copied the database to {} before upgrading", path.display());
    Ok(())
}

/// Writes a whole copy to `path`, which only ever holds a finished and checked one.
async fn copy(pool: &SqlitePool, path: &Path) -> anyhow::Result<()> {
    let part = beside(path, ".part");
    vacuum_into(&mut *pool.acquire().await?, &part).await?;
    keep_private(&part)?;
    check(&part).await?;
    std::fs::File::open(&part)?.sync_all()?;
    std::fs::rename(&part, path)?;
    Ok(())
}

async fn vacuum_into(conn: &mut SqliteConnection, path: &Path) -> anyhow::Result<()> {
    if path.exists() {
        std::fs::remove_file(path).with_context(|| format!("removing {}", path.display()))?;
    }
    sqlx::query("VACUUM INTO ?")
        .bind(path.to_string_lossy().into_owned())
        .execute(conn)
        .await?;
    Ok(())
}

/// Lets only its owner read a file that holds everyone's data. SQLite makes them readable by all.
fn keep_private(path: &Path) -> anyhow::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
            .with_context(|| format!("making {} private", path.display()))?;
    }
    Ok(())
}

/// Copies the database `from` to `to` with a `db_id` of its own.
pub async fn renewed_copy(from: &Path, to: &Path) -> anyhow::Result<()> {
    let options = SqliteConnectOptions::new().filename(from).read_only(true);
    let mut conn = SqliteConnection::connect_with(&options).await?;
    let copied = vacuum_into(&mut conn, to).await;
    let _ = conn.close().await;
    copied?;
    let mut conn =
        SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(to)).await?;
    let known: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM sqlite_master WHERE name = 'db_meta'")
            .fetch_one(&mut conn)
            .await?;
    // A database from before `db_meta` gets its id when it is upgraded.
    if known > 0 {
        sqlx::query("UPDATE db_meta SET value = lower(hex(randomblob(16))) WHERE key = 'db_id'")
            .execute(&mut conn)
            .await?;
    }
    conn.close().await?;
    std::fs::File::open(to)?.sync_all()?;
    Ok(())
}

/// Writes the log of the database back into its one file. Fails while anyone has it open.
pub async fn into_one_file(path: &Path) -> sqlx::Result<()> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .busy_timeout(Duration::from_secs(1));
    let mut conn = SqliteConnection::connect_with(&options).await?;
    let written = sqlx::query("PRAGMA journal_mode = DELETE")
        .execute(&mut conn)
        .await;
    conn.close().await?;
    written.map(|_| ())
}

/// Whether an error says that someone else has the database open.
pub fn is_busy(error: &sqlx::Error) -> bool {
    // SQLITE_BUSY, in the low byte of the more exact codes.
    error
        .as_database_error()
        .and_then(|error| error.code()?.parse::<i64>().ok())
        .is_some_and(|code| code & 0xff == 5)
}

/// `path` with `suffix` after its whole name.
pub fn beside(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

/// Which database this is and how far it has come: the same for a copy made just now.
async fn state(conn: &mut SqliteConnection) -> Vec<Option<String>> {
    let mut found = Vec::new();
    for sql in [
        "SELECT value FROM db_meta WHERE key = 'db_id'",
        "SELECT CAST(value AS TEXT) FROM rev_counter",
        "SELECT CAST(COUNT(*) AS TEXT) FROM _sqlx_migrations",
    ] {
        // The oldest databases lack some of these tables.
        found.push(sqlx::query_scalar(sql).fetch_one(&mut *conn).await.ok());
    }
    found
}

async fn copy_of(path: &Path, now: &[Option<String>]) -> bool {
    let options = SqliteConnectOptions::new().filename(path).read_only(true);
    let Ok(mut conn) = SqliteConnection::connect_with(&options).await else {
        return false;
    };
    let same = state(&mut conn).await == now;
    let _ = conn.close().await;
    same && check(path).await.is_ok()
}

/// Whether `path` is an undamaged Block database.
pub async fn check(path: &Path) -> anyhow::Result<()> {
    ensure!(path.is_file(), "there is no file at {}", path.display());
    let options = SqliteConnectOptions::new().filename(path).read_only(true);
    let mut conn = SqliteConnection::connect_with(&options).await?;
    let result = async {
        let found: Vec<String> = sqlx::query_scalar("PRAGMA integrity_check")
            .fetch_all(&mut conn)
            .await?;
        ensure!(found == ["ok"], "it is damaged: {}", found.join("; "));
        for table in ["_sqlx_migrations", "containers", "items", "time_entries"] {
            let sql = format!("SELECT COUNT(*) FROM {table}");
            sqlx::query_scalar::<_, i64>(AssertSqlSafe(sql))
                .fetch_one(&mut conn)
                .await
                .context("it is not a Block database")?;
        }
        Ok(())
    }
    .await;
    let _ = conn.close().await;
    result.with_context(|| format!("checking {}", path.display()))
}
