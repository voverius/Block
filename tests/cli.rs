mod common;

use block::cli::{Cli, execute};
use clap::Parser;
use serde_json::json;

fn parse(extra: &[&str]) -> Cli {
    let mut args = vec!["block", "import", "clickup"];
    args.extend_from_slice(extra);
    Cli::try_parse_from(args).unwrap()
}

#[tokio::test]
async fn import_clickup_runs_against_the_given_base_url_and_database() {
    let env = common::env().await;
    common::mount(
        &env,
        &format!("/v2/team/{}/space", common::TEAM),
        &[("archived", "false")],
        json!({"spaces": [{"id": "s1", "name": "Work", "color": "#ff0000"}]}),
    )
    .await;
    let db = env.dir.path().join("cli").join("cli.db");
    let cli = parse(&[
        "--db",
        db.to_str().unwrap(),
        "--base-url",
        &env.server.uri(),
        "--token",
        "tok",
        "--since",
        "2026-12-17",
        "--rate-limit",
        "0",
    ]);
    let summary = execute(cli).await.unwrap();
    assert_eq!(summary.counts["containers"], 1);
    let pool = block::db::open(&db).await.unwrap();
    assert_eq!(common::count(&pool, "containers").await, 1);
}

#[tokio::test]
async fn a_missing_token_is_reported_by_name() {
    let cli = parse(&["--db", "unused.db", "--token", ""]);
    let error = execute(cli).await.unwrap_err();
    assert!(error.to_string().contains("CLICKUP_TOKEN"), "{error}");
}

#[test]
fn an_invalid_since_date_is_rejected_at_parse_time() {
    let result = Cli::try_parse_from(["block", "import", "clickup", "--since", "yesterday"]);
    assert!(result.is_err());
}
