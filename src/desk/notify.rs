//! Tells the owner's devices, and nobody else's, about each question that waits on the Desk, and
//! takes the notice back once it is answered. Phones count notices on the app's icon, so there is
//! one for each question.

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};
use sqlx::SqlitePool;
use tokio::time::Instant;

use super::{Desk, threads};
use crate::people::owner_id;
use crate::push::{self, Sender};

/// Between two looks. A question is told once two looks in a row saw it.
const EVERY: Duration = Duration::from_secs(10);
/// The most questions a message names, since push services take no long ones.
const MOST: usize = 30;

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct Question {
    id: String,
    since: String,
    topic: String,
    text: String,
}

impl Question {
    fn of_ask(ask: &Value) -> Option<Self> {
        let text = |key: &str| ask[key].as_str().unwrap_or_default().to_string();
        let open = ask["status"] != "settled" && ask["decision"]["verdict"].as_str().is_none();
        open.then(|| Self {
            id: text("id"),
            since: text("since"),
            topic: text("topic"),
            text: text("question"),
        })
        .filter(|question| !question.id.is_empty())
    }

    fn of_thread(thread: &Value) -> Option<Self> {
        let text = |key: &str| thread[key].as_str().unwrap_or_default().to_string();
        (thread["state"] != "working").then(|| Self {
            id: format!("thread-{}", text("id")),
            since: thread["since"].to_string(),
            topic: text("title"),
            text: text("question"),
        })
    }

    fn tag(&self) -> String {
        format!("desk-{}", self.id)
    }

    fn message(&self, waiting: &[String]) -> String {
        let plain = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
        let url = if self.id.chars().all(plain) {
            format!("/#/desk/{}", self.id)
        } else {
            "/#/desk".into()
        };
        json!({"title": self.topic, "body": self.text, "url": url, "tag": self.tag(),
            "desk": waiting})
        .to_string()
    }
}

/// Remembers the last look.
#[derive(Default)]
pub struct Notifier {
    before: HashSet<Question>,
}

impl Notifier {
    /// Sends what changed since the last look.
    pub async fn look<S: Sender>(
        &mut self,
        desk: &Desk,
        pool: &SqlitePool,
        sender: &S,
    ) -> anyhow::Result<()> {
        // While the owner's computer is silent its questions neither come nor go.
        let (asks, fresh) = {
            let inner = desk.lock();
            let asks = inner
                .state
                .as_ref()
                .map(|(state, _)| state["asks"].clone())
                .unwrap_or_default();
            (asks, !inner.stale(Instant::now()))
        };
        let mut open: Vec<Question> = asks
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Question::of_ask)
            .collect();
        let threads = threads::all(pool).await?;
        open.extend(threads.iter().filter_map(Question::of_thread));

        let now: HashSet<Question> = open.iter().cloned().collect();
        let before = std::mem::replace(&mut self.before, now);
        let told: Vec<(String, String)> = sqlx::query_as("SELECT id, since FROM desk_told")
            .fetch_all(pool)
            .await?;
        let is_new = |question: &&Question| {
            before.contains(question)
                && !told
                    .iter()
                    .any(|(id, since)| *id == question.id && *since == question.since)
        };
        let new: Vec<&Question> = open.iter().filter(is_new).collect();
        let gone: Vec<&String> = told
            .iter()
            .map(|(id, _)| id)
            .filter(|id| fresh || id.starts_with("thread-"))
            .filter(|id| !open.iter().any(|question| question.id == **id))
            .collect();
        if new.is_empty() && gone.is_empty() {
            return Ok(());
        }
        let known = |question: &&Question| told.iter().any(|(id, _)| *id == question.id);
        let waiting: Vec<String> = open
            .iter()
            .filter(|question| known(question) || is_new(question))
            .map(Question::tag)
            .take(MOST)
            .collect();
        let owner = owner_id(pool).await?;
        for question in &new {
            // With nobody to tell, it stays new for the device that signs up later.
            if !push::deliver(pool, sender, &owner, &question.message(&waiting)).await? {
                return Ok(());
            }
            sqlx::query("INSERT OR REPLACE INTO desk_told (id, since) VALUES (?, ?)")
                .bind(&question.id)
                .bind(&question.since)
                .execute(pool)
                .await?;
        }
        if new.is_empty() {
            push::deliver(pool, sender, &owner, &json!({"desk": waiting}).to_string()).await?;
        }
        for id in gone {
            sqlx::query("DELETE FROM desk_told WHERE id = ?")
                .bind(id)
                .execute(pool)
                .await?;
        }
        Ok(())
    }
}

/// Looks forever.
pub async fn run<S: Sender>(desk: Desk, pool: SqlitePool, sender: Arc<S>) {
    let mut notifier = Notifier::default();
    let mut timer = tokio::time::interval(EVERY);
    loop {
        timer.tick().await;
        if let Err(error) = notifier.look(&desk, &pool, sender.as_ref()).await {
            tracing::error!("telling about the Desk failed: {error}");
        }
    }
}
