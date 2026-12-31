mod common;

use block::cli::{Cli, Command, Source, health, import};
use clap::Parser;
use serde_json::json;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn parse(extra: &[&str]) -> block::cli::ClickupArgs {
    let mut args = vec!["block", "import", "clickup"];
    args.extend_from_slice(extra);
    let Command::Import {
        source: Source::Clickup(args),
    } = Cli::try_parse_from(args).unwrap().command
    else {
        panic!("not an import command");
    };
    args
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
    let summary = import(cli).await.unwrap();
    assert_eq!(summary.counts["containers"], 1);
    let pool = block::db::open(&db).await.unwrap();
    assert_eq!(common::count(&pool, "containers").await, 1);
}

#[tokio::test]
async fn a_missing_token_is_reported_by_name() {
    let cli = parse(&["--db", "unused.db", "--token", ""]);
    let error = import(cli).await.unwrap_err();
    assert!(error.to_string().contains("CLICKUP_TOKEN"), "{error}");
}

#[test]
fn an_invalid_since_date_is_rejected_at_parse_time() {
    let result = Cli::try_parse_from(["block", "import", "clickup", "--since", "yesterday"]);
    assert!(result.is_err());
}

#[test]
fn serve_defaults_to_all_interfaces_and_the_web_dist_dir() {
    let cli = Cli::try_parse_from(["block", "serve", "--db", "x.db"]).unwrap();
    let Command::Serve(args) = cli.command else {
        panic!("not serve");
    };
    assert_eq!(args.addr.to_string(), "0.0.0.0:8080");
    assert_eq!(args.static_dir, std::path::PathBuf::from("web/dist"));
}

#[test]
fn backup_requires_a_dir() {
    assert!(Cli::try_parse_from(["block", "backup"]).is_err());
    let cli = Cli::try_parse_from(["block", "backup", "--dir", "/b"]).unwrap();
    assert!(matches!(cli.command, Command::Backup(_)));
}

#[test]
fn backup_keeps_30_days_unless_told_otherwise() {
    let keep = |extra: &[&str]| {
        let args = ["block", "backup", "--dir", "/b"].iter().chain(extra);
        let Command::Backup(args) = Cli::try_parse_from(args).unwrap().command else {
            panic!("not backup");
        };
        args.keep_days
    };
    assert_eq!(keep(&[]), 30);
    assert_eq!(keep(&["--keep-days", "7"]), 7);
    let zero = ["block", "backup", "--dir", "/b", "--keep-days", "0"];
    assert!(Cli::try_parse_from(zero).is_err());
}

async fn health_of(response: ResponseTemplate) -> anyhow::Result<()> {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/health"))
        .respond_with(response)
        .mount(&server)
        .await;
    let url = format!("{}/api/health", server.uri());
    let Command::Health(args) = Cli::try_parse_from(["block", "health", "--url", &url])?.command
    else {
        panic!("not health");
    };
    health(args).await
}

#[test]
fn health_asks_the_local_server_by_default() {
    let Command::Health(args) = Cli::try_parse_from(["block", "health"]).unwrap().command else {
        panic!("not health");
    };
    assert_eq!(args.url, "http://127.0.0.1:8080/api/health");
}

#[tokio::test]
async fn health_passes_only_on_an_ok_answer() {
    let ok = ResponseTemplate::new(200).set_body_json(json!({"ok": true, "min_build": 0}));
    health_of(ok).await.unwrap();
    let failing = ResponseTemplate::new(500).set_body_json(json!({"ok": true}));
    assert!(health_of(failing).await.is_err());
    // Another app answering on the port is not Block.
    let other = ResponseTemplate::new(200).set_body_string("<html></html>");
    assert!(health_of(other).await.is_err());
}

#[tokio::test]
async fn health_fails_when_nothing_listens() {
    let url = "http://127.0.0.1:1/api/health";
    let Command::Health(args) = Cli::try_parse_from(["block", "health", "--url", url])
        .unwrap()
        .command
    else {
        panic!("not health");
    };
    assert!(health(args).await.is_err());
}

#[test]
fn serve_refuses_a_partial_login_before_opening_the_database_and_a_missing_required_one() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("block.db");
    let run = |vars: &[(&str, &str)]| {
        let mut command = std::process::Command::new(env!("CARGO_BIN_EXE_block"));
        command.current_dir(dir.path()).env_clear();
        command
            .args(["serve", "--addr", "127.0.0.1:0", "--db"])
            .arg(&db);
        let output = command.envs(vars.iter().copied()).output().unwrap();
        assert!(!output.status.success());
        String::from_utf8_lossy(&output.stderr).into_owned()
    };
    let partial = run(&[("BLOCK_LOGIN_EMAIL", "owner@example.com")]);
    assert!(partial.contains("BLOCK_PUBLIC_URL"), "{partial}");
    let mistyped = run(&[("BLOCK_LOGIN_REQUIRED", "yes")]);
    assert!(mistyped.contains("BLOCK_LOGIN_REQUIRED"), "{mistyped}");
    let open = run(&[
        ("BLOCK_PUBLIC_URL", "https://block.example.com"),
        ("BLOCK_GOOGLE_CLIENT_ID", "fake-client-id"),
        ("BLOCK_GOOGLE_CLIENT_SECRET", "fake-client-secret"),
        ("BLOCK_LOGIN_EMAIL", "owner@example.com"),
        ("BLOCK_OPEN_HOSTS", "block.example.com"),
    ]);
    assert!(open.contains("BLOCK_OPEN_HOSTS"), "{open}");
    assert!(!db.exists());
    // Whether the owner has a password is in the database, so this one is only known then.
    let required = run(&[("BLOCK_LOGIN_REQUIRED", "true"), ("BLOCK_PUBLIC_URL", "")]);
    assert!(required.contains("BLOCK_LOGIN_REQUIRED"), "{required}");
}
