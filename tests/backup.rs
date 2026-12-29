use block::backup::{file_name, retention_deletions, run};

fn name(day: &str) -> String {
    format!("block-{day}-030000.db")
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
    sqlx::query("INSERT INTO tags (id, name, created_at, updated_at) VALUES ('t', 'x', 1, 1)")
        .execute(&pool)
        .await
        .unwrap();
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
    let now = 1_797_567_906_000;
    let outcome = run(&pool, &backups, now, 30).await.unwrap();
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
