use clap::Parser;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let summary = block::cli::execute(block::cli::Cli::parse()).await?;
    println!("Imported rows per table:");
    for (table, count) in &summary.counts {
        println!("  {table:<16}{count}");
    }
    Ok(())
}
