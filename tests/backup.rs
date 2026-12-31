use std::path::{Path, PathBuf};

use block::backup::{file_name, restore, retention_deletions, run};
use sqlx::{Connection, SqliteConnection, SqlitePool};

/// 2026-12-18T04:25:06Z
const NOW: i64 = 1_797_567_906_000;

fn name(day: &str) -> String {
    format!("block-{day}-030000.db")
}

async fn add_tag(pool: &SqlitePool, name: &str) {
    sqlx::query(
        "INSERT INTO tags (person_id, id, name, created_at, updated_at) \
         VALUES ((SELECT id FROM people), ?1, ?1, 1, 1)",
    )
    .bind(name)
    .execute(pool)
    .await
    .unwrap();
}

#[test]
fn file_names_carry_the_utc_timestamp() {
    // 2026-12-18T04:05:06Z
    assert_eq!(file_name(1_797_567_906_000), "block-20261218-042506.db");
}

#[test]
fn keeps_the_newest_30_days_and_the_first_backup_of_each_month() {
    let mut names: Vec<String> = (1..=31).map(|d| name(&format!("202612{d:02}"))).collect();
    names.extend((1..=30).map(|d| name(&format!("202611{d:02}"))));
    names.extend((15..=17).map(|d| name(&format!("202610{d:02}"))));
    let deleted = retention_deletions(&names, 30);
    assert!(!deleted.contains(&name("20261231")));
    assert!(!deleted.contains(&name("20261202")));
    assert!(deleted.contains(&name("20261128")));
    // first of each month survives forever
    assert!(!deleted.contains(&name("20261201")));
    assert!(!deleted.contains(&name("20261101")));
    assert!(!deleted.contains(&name("20261015")));
    assert!(deleted.contains(&name("20261016")));
    assert_eq!(deleted.len(), 29 + 2);
}

#[test]
fn only_the_newest_file_of_a_day_counts_as_its_daily_backup() {
    let names = vec![
        "block-20261201-000000.db".to_string(),
        "block-20261218-010000.db".to_string(),
        "block-20261218-230000.db".to_string(),
    ];
    assert_eq!(
        retention_deletions(&names, 30),
        ["block-20261218-010000.db"]
    );
}

#[test]
fn a_shorter_retention_keeps_fewer_days_and_still_the_first_of_the_month() {
    let names: Vec<String> = (1..=10).map(|d| name(&format!("202612{d:02}"))).collect();
    let deleted = retention_deletions(&names, 2);
    let kept: Vec<&String> = names.iter().filter(|n| !deleted.contains(n)).collect();
    assert_eq!(kept, [&names[0], &names[8], &names[9]]);
}

#[test]
fn nothing_to_delete_under_the_limits() {
    let names = vec![name("20261217"), name("20261218")];
    assert!(retention_deletions(&names, 30).is_empty());
}

#[tokio::test]
async fn run_writes_a_consistent_copy_and_prunes_only_its_own_files() {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    add_tag(&pool, "x").await;
    let backups = dir.path().join("backups");
    std::fs::create_dir_all(&backups).unwrap();
    std::fs::write(backups.join("notes.txt"), "mine").unwrap();
    std::fs::write(backups.join("block-20260102-030000.db"), "old").unwrap();
    for day in 3..=20 {
        std::fs::write(backups.join(name(&format!("202602{day:02}"))), "d").unwrap();
    }
    for day in 1..=20 {
        std::fs::write(backups.join(name(&format!("202603{day:02}"))), "d").unwrap();
    }
    let outcome = run(&pool, &backups, NOW, 30).await.unwrap();
    assert_eq!(outcome.path, backups.join("block-20261218-042506.db"));
    let copy = block::db::open(&outcome.path).await.unwrap();
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tags")
        .fetch_one(&copy)
        .await
        .unwrap();
    assert_eq!(count, 1);
    assert!(backups.join("notes.txt").exists());
    assert!(backups.join("block-20260102-030000.db").exists());
    assert!(backups.join("block-20260301-030000.db").exists());
    assert!(backups.join("block-20260203-030000.db").exists());
    assert!(!backups.join("block-20260204-030000.db").exists());
    assert!(!outcome.removed.is_empty());
}

/// The database's `db_id` and the names of its tags.
async fn content(path: &Path) -> (String, Vec<String>) {
    let pool = block::db::open(path).await.unwrap();
    let id = sqlx::query_scalar("SELECT value FROM db_meta WHERE key = 'db_id'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let tags = sqlx::query_scalar("SELECT name FROM tags ORDER BY name")
        .fetch_all(&pool)
        .await
        .unwrap();
    pool.close().await;
    (id, tags)
}

/// A database with the tags "old" and "new", and a backup from before "new".
async fn with_backup(dir: &Path) -> (PathBuf, PathBuf) {
    let db = dir.join("block.db");
    let pool = block::db::open(&db).await.unwrap();
    add_tag(&pool, "old").await;
    let backup = run(&pool, &dir.join("backups"), NOW, 30).await.unwrap();
    add_tag(&pool, "new").await;
    pool.close().await;
    (db, backup.path)
}

fn files(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.contains(".db"))
        .collect();
    names.sort();
    names
}

#[tokio::test]
async fn restore_puts_the_backup_in_place_under_a_new_id_and_keeps_the_other_database() {
    let dir = tempfile::tempdir().unwrap();
    let (db, backup) = with_backup(dir.path()).await;
    let (id, tags) = content(&db).await;
    assert_eq!(tags, ["new", "old"]);

    let kept = restore(&backup, &db, NOW).await.unwrap().unwrap();
    assert_eq!(
        kept,
        dir.path().join("replaced-block-20261218-042506.db"),
        "{}",
        kept.display()
    );
    let (restored, tags) = content(&db).await;
    assert_eq!(tags, ["old"]);
    // Devices see another database, so they download it whole.
    assert_ne!(restored, id);
    assert_eq!(
        content(&kept).await,
        (id.clone(), ["new", "old"].map(String::from).to_vec())
    );
    assert_eq!(
        content(&backup).await.0,
        id,
        "the backup itself is untouched"
    );
}

#[tokio::test]
async fn restore_works_where_no_database_is_yet() {
    let dir = tempfile::tempdir().unwrap();
    let (_, backup) = with_backup(dir.path()).await;
    let db = dir.path().join("elsewhere").join("block.db");
    assert_eq!(restore(&backup, &db, NOW).await.unwrap(), None);
    assert_eq!(content(&db).await.1, ["old"]);
}

#[tokio::test]
async fn restore_refuses_a_damaged_or_foreign_file_and_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let (db, backup) = with_backup(dir.path()).await;
    let before = content(&db).await;
    let damaged = dir.path().join("damaged");
    let mut bytes = std::fs::read(&backup).unwrap();
    let middle = bytes.len() / 2;
    bytes[middle..middle + 20_000].fill(0xff);
    std::fs::write(&damaged, bytes).unwrap();
    let text = dir.path().join("text");
    std::fs::write(&text, "not a database, but long enough to look at").unwrap();
    let foreign = dir.path().join("foreign");
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(&foreign)
        .create_if_missing(true);
    let mut other = SqliteConnection::connect_with(&options).await.unwrap();
    sqlx::query("CREATE TABLE notes (id)")
        .execute(&mut other)
        .await
        .unwrap();
    other.close().await.unwrap();
    for (file, reason) in [
        (damaged, "damaged"),
        (text, "checking"),
        (foreign, "not a Block database"),
        (dir.path().join("missing"), "no file"),
    ] {
        let error = restore(&file, &db, NOW).await.unwrap_err();
        assert!(format!("{error:#}").contains(reason), "{error:#}");
    }
    assert_eq!(content(&db).await, before);
    assert_eq!(files(dir.path()), ["block.db"]);
}

#[tokio::test]
async fn restore_refuses_while_the_server_has_the_database_open() {
    let dir = tempfile::tempdir().unwrap();
    let (db, backup) = with_backup(dir.path()).await;
    let running = block::db::open(&db).await.unwrap();
    let error = restore(&backup, &db, NOW).await.unwrap_err();
    assert!(
        error.to_string().contains("stop the server first"),
        "{error:#}"
    );
    let tags: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tags")
        .fetch_one(&running)
        .await
        .unwrap();
    assert_eq!(tags, 2);
    running.close().await;
    assert_eq!(content(&db).await.1, ["new", "old"]);
}

/// A server that was killed leaves its last changes in the log beside the database.
#[tokio::test]
async fn restore_never_mixes_a_left_over_log_into_the_backup() {
    let dir = tempfile::tempdir().unwrap();
    let (db, backup) = with_backup(dir.path()).await;
    let pool = block::db::open(&db).await.unwrap();
    add_tag(&pool, "in the log").await;
    let killed = dir.path().join("killed");
    std::fs::create_dir(&killed).unwrap();
    for suffix in ["", "-wal"] {
        let name = format!("block.db{suffix}");
        std::fs::copy(dir.path().join(&name), killed.join(&name)).unwrap();
    }
    pool.close().await;
    let db = killed.join("block.db");
    assert!(
        std::fs::metadata(killed.join("block.db-wal"))
            .unwrap()
            .len()
            > 0
    );

    let kept = restore(&backup, &db, NOW).await.unwrap().unwrap();
    assert_eq!(content(&db).await.1, ["old"]);
    assert_eq!(content(&kept).await.1, ["in the log", "new", "old"]);
}

/// Stopped at any moment, a restore leaves a database there: a server that starts and finds none
/// makes an empty one.
#[tokio::test(flavor = "multi_thread")]
async fn restore_never_leaves_a_moment_without_a_database() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let dir = tempfile::tempdir().unwrap();
    let (db, backup) = with_backup(dir.path()).await;
    let done = AtomicBool::new(false);
    let missing = std::thread::scope(|scope| {
        let watch = scope.spawn(|| {
            let mut missing = 0;
            while !done.load(Ordering::Relaxed) {
                missing += usize::from(!db.exists());
            }
            missing
        });
        tokio::task::block_in_place(|| {
            tokio::runtime::Handle::current().block_on(async {
                for second in 0..60 {
                    restore(&backup, &db, NOW + second * 1000).await.unwrap();
                }
            })
        });
        done.store(true, Ordering::Relaxed);
        watch.join().unwrap()
    });
    assert_eq!(missing, 0);
    assert_eq!(content(&db).await.1, ["old"]);
}
