//! Nightly SQLite backups with simple retention: the newest backup of each of the latest days,
//! plus the first backup of every month forever. Only files named by `file_name` are touched.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use anyhow::Context;
use sqlx::SqlitePool;
use time::OffsetDateTime;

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
