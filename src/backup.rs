//! Nightly SQLite backups with simple retention: the newest backup of each of the latest days,
//! plus the first backup of every month forever. Only files named by `file_name` are touched.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use anyhow::{Context, ensure};
use sqlx::SqlitePool;
use time::OffsetDateTime;

use crate::db;

const PREFIX: &str = "block-";
const SUFFIX: &str = ".db";

pub struct Outcome {
    pub path: PathBuf,
    pub removed: Vec<PathBuf>,
}

pub fn file_name(now_ms: i64) -> String {
    let at = OffsetDateTime::from_unix_timestamp(now_ms.div_euclid(1000))
        .unwrap_or(OffsetDateTime::UNIX_EPOCH);
    format!(
        "{PREFIX}{:04}{:02}{:02}-{:02}{:02}{:02}{SUFFIX}",
        at.year(),
        u8::from(at.month()),
        at.day(),
        at.hour(),
        at.minute(),
        at.second()
    )
}

/// The `YYYYMMDD-HHMMSS` stamp of a name made by `file_name`.
fn stamp(name: &str) -> Option<&str> {
    let stamp = name.strip_prefix(PREFIX)?.strip_suffix(SUFFIX)?;
    let (day, clock) = stamp.split_once('-')?;
    let digits =
        |text: &str, len: usize| text.len() == len && text.bytes().all(|b| b.is_ascii_digit());
    (digits(day, 8) && digits(clock, 6)).then_some(stamp)
}

/// Names (among Block's own) that keeping `keep_days` days would delete. Other names are ignored.
pub fn retention_deletions(names: &[String], keep_days: u32) -> Vec<String> {
    let mut own: Vec<(&str, &String)> = names
        .iter()
        .filter_map(|name| stamp(name).map(|stamp| (stamp, name)))
        .collect();
    own.sort();
    let mut keep: BTreeSet<&String> = BTreeSet::new();
    let mut months = BTreeSet::new();
    for (stamp, name) in &own {
        if months.insert(&stamp[..6]) {
            keep.insert(name);
        }
    }
    let mut days = BTreeSet::new();
    for (stamp, name) in own.iter().rev() {
        if days.len() < keep_days as usize && days.insert(&stamp[..8]) {
            keep.insert(name);
        }
    }
    own.iter()
        .filter(|(_, name)| !keep.contains(name))
        .map(|(_, name)| (*name).clone())
        .collect()
}

/// Writes a `VACUUM INTO` copy named for `now_ms`, then prunes old backups in `dir`.
pub async fn run(
    pool: &SqlitePool,
    dir: &Path,
    now_ms: i64,
    keep_days: u32,
) -> anyhow::Result<Outcome> {
    std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    let path = dir.join(file_name(now_ms));
    sqlx::query("VACUUM INTO ?")
        .bind(path.to_string_lossy().into_owned())
        .execute(pool)
        .await
        .with_context(|| format!("backing up to {}", path.display()))?;
    let names: Vec<String> = std::fs::read_dir(dir)?
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .collect();
    let mut removed = Vec::new();
    for name in retention_deletions(&names, keep_days) {
        let old = dir.join(name);
        std::fs::remove_file(&old).with_context(|| format!("removing {}", old.display()))?;
        removed.push(old);
    }
    Ok(Outcome { path, removed })
}

/// Puts the backup `from` in the place of the database `db`, which nobody may be using, and
/// gives the path the database there before was moved to, if there was one. The result counts
/// as another database (a new `db_id`), so every device downloads it whole and keeps its unsent
/// edits. Nothing is upgraded here: a copy made before an upgrade still fits the older version.
pub async fn restore(from: &Path, db: &Path, now_ms: i64) -> anyhow::Result<Option<PathBuf>> {
    db::check(from).await?;
    let folder = db::folder(db);
    std::fs::create_dir_all(folder).with_context(|| format!("creating {}", folder.display()))?;
    let there = db.exists();
    if there && let Err(error) = db::into_one_file(db).await {
        ensure!(
            !db::is_busy(&error),
            "{} is in use: stop the server first",
            db.display()
        );
        // Damaged, which may be why it is replaced: it is kept as it is, with its log.
        tracing::warn!("{} cannot be read: {error}", db.display());
    }
    let part = db::beside(db, ".restoring");
    db::renewed_copy(from, &part)
        .await
        .with_context(|| format!("copying {}", from.display()))?;

    let kept = folder.join(format!("replaced-{}", file_name(now_ms)));
    ensure!(!kept.exists(), "{} is there already", kept.display());
    // Stopped at any point there is a database in place: the old one gets its second name first,
    // and the new one then takes over the first in one step. The old log, still there only if
    // the database is damaged, has to be gone by then: it belongs to no other database.
    for suffix in ["", "-wal"] {
        let (old, new) = (db::beside(db, suffix), db::beside(&kept, suffix));
        if old.exists() {
            second_name(&old, &new).with_context(|| format!("keeping {}", old.display()))?;
        }
    }
    for suffix in ["-wal", "-shm"] {
        let old = db::beside(db, suffix);
        if old.exists() {
            std::fs::remove_file(&old).with_context(|| format!("removing {}", old.display()))?;
        }
    }
    std::fs::rename(&part, db).with_context(|| format!("putting {} in place", db.display()))?;
    Ok(there.then_some(kept))
}

/// Gives a file another name as well, or a copy where the file system has no hard links.
fn second_name(file: &Path, name: &Path) -> std::io::Result<()> {
    if std::fs::hard_link(file, name).is_ok() {
        return Ok(());
    }
    std::fs::copy(file, name)?;
    std::fs::File::open(name)?.sync_all()
}
