//! The people one install serves. Each has a database file of their own: the first is the owner
//! and keeps `BLOCK_DB`, the others live in `people/<id>.db` beside it. Each file carries the id of
//! its person, so a reordered list or a wrongly restored backup cannot hand it to someone else.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::{Context, bail, ensure};
use sqlx::SqlitePool;
use tokio::sync::Mutex;

use crate::{db, push};

/// One entry of `BLOCK_PEOPLE`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spec {
    pub id: String,
    pub name: String,
    /// In lower case; needed to sign in.
    pub email: Option<String>,
}

/// Whether `id` can name a person, and so a file.
pub fn valid_id(id: &str) -> bool {
    (1..=32).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Reads `BLOCK_PEOPLE` (`id:Name[:email],...`), the owner first. Empty when unset. The one
/// allowed email (`BLOCK_LOGIN_EMAIL`) is the owner's when their entry has none.
pub fn parse(list: Option<&str>, login_email: Option<&str>) -> anyhow::Result<Vec<Spec>> {
    let mut people = Vec::new();
    let entries = list.unwrap_or_default().split(',').map(str::trim);
    for entry in entries.filter(|entry| !entry.is_empty()) {
        let parts: Vec<&str> = entry.split(':').map(str::trim).collect();
        let (id, name, email) = match parts[..] {
            [id, name] => (id, name, ""),
            [id, name, email] => (id, name, email),
            _ => bail!("BLOCK_PEOPLE: \"{entry}\" is not id:Name or id:Name:email"),
        };
        ensure!(
            valid_id(id),
            "BLOCK_PEOPLE: the id \"{id}\" must be 1 to 32 of a-z, 0-9 and -"
        );
        ensure!(!name.is_empty(), "BLOCK_PEOPLE: {id} has no name");
        ensure!(
            email.is_empty() || email.contains('@'),
            "BLOCK_PEOPLE: {id} has an email without @"
        );
        people.push(Spec {
            id: id.into(),
            name: name.into(),
            email: Some(email.to_lowercase()).filter(|email| !email.is_empty()),
        });
    }

    let allowed = login_email.unwrap_or_default().trim().to_lowercase();
    if let Some(owner) = people.first_mut().filter(|_| !allowed.is_empty()) {
        ensure!(
            owner.email.as_ref().is_none_or(|email| *email == allowed),
            "BLOCK_PEOPLE gives the first person another email than BLOCK_LOGIN_EMAIL: \
             remove one of the two"
        );
        owner.email = Some(allowed);
    }

    for (at, person) in people.iter().enumerate() {
        for earlier in &people[..at] {
            ensure!(
                earlier.id != person.id,
                "BLOCK_PEOPLE has the id {} twice",
                person.id
            );
            ensure!(
                person.email.is_none() || earlier.email != person.email,
                "BLOCK_PEOPLE has the same email twice, for {} and {}",
                earlier.id,
                person.id
            );
        }
    }
    Ok(people)
}

/// The database of a person who is not the owner, whose file is `owner_db`.
pub fn file(owner_db: &Path, id: &str) -> PathBuf {
    folder(owner_db).join(format!("{id}.db"))
}

/// Where the databases of everyone but the owner are.
pub fn folder(owner_db: &Path) -> PathBuf {
    owner_db.parent().unwrap_or(Path::new("")).join("people")
}

/// Whether emails were given that nothing checks, so that anyone can pick any person.
pub fn emails_unused(people: &[Spec], login_on: bool) -> bool {
    !login_on && people.iter().any(|person| person.email.is_some())
}

/// The `db_meta` key naming whose file a database is.
const MARK: &str = "person";

/// Refuses a database that is marked as another person's.
pub async fn check_mark(pool: &SqlitePool, id: &str, path: &Path) -> anyhow::Result<()> {
    let marked: Option<String> = sqlx::query_scalar("SELECT value FROM db_meta WHERE key = ?")
        .bind(MARK)
        .fetch_optional(pool)
        .await?;
    if let Some(marked) = marked.filter(|marked| marked != id) {
        bail!(
            "{} holds the data of \"{marked}\", not of \"{id}\" (docs/hosting.md, Several people)",
            path.display()
        );
    }
    Ok(())
}

/// Marks a database that has no mark yet, and checks it otherwise.
async fn claim(pool: &SqlitePool, id: &str, path: &Path) -> anyhow::Result<()> {
    sqlx::query("INSERT OR IGNORE INTO db_meta (key, value) VALUES (?, ?)")
        .bind(MARK)
        .bind(id)
        .execute(pool)
        .await?;
    check_mark(pool, id, path).await
}

/// Marks the database at `path` as `id`'s, also over another mark: how a person is renamed.
pub async fn mark(path: &Path, id: &str) -> anyhow::Result<()> {
    ensure!(
        valid_id(id),
        "the id \"{id}\" must be 1 to 32 of a-z, 0-9 and -"
    );
    ensure!(path.is_file(), "there is no database at {}", path.display());
    let pool = db::open(path).await?;
    sqlx::query("INSERT OR REPLACE INTO db_meta (key, value) VALUES (?, ?)")
        .bind(MARK)
        .bind(id)
        .execute(&pool)
        .await?;
    pool.close().await;
    Ok(())
}

async fn open_marked(path: &Path, id: &str) -> anyhow::Result<SqlitePool> {
    let pool = db::open(path).await?;
    claim(&pool, id, path).await?;
    Ok(pool)
}

/// A person with their database. `spec` is `None` for the unnamed owner of an install without
/// `BLOCK_PEOPLE`. `pool` is `None` for someone whose file cannot be used; never for the owner.
pub struct Member {
    pub spec: Option<Spec>,
    pub pool: Option<SqlitePool>,
}

/// Leaves each push subscription only in the file where it is newest (the first of equals): a
/// restored or returning file can hold one that moved to someone else since.
async fn keep_newest(members: &mut [Member]) -> anyhow::Result<()> {
    let mut newest: HashMap<String, (i64, usize)> = HashMap::new();
    let mut held = Vec::new();
    for (at, member) in members.iter_mut().enumerate() {
        let Some(pool) = &member.pool else { continue };
        match push::subscribed_at(pool).await {
            Ok(found) => {
                for (endpoint, when) in found {
                    let best = newest.entry(endpoint.clone()).or_insert((when, at));
                    if when > best.0 {
                        *best = (when, at);
                    }
                    held.push((at, endpoint));
                }
            }
            Err(error) => give_up(member, at, error.into())?,
        }
    }
    for (at, endpoint) in held {
        if newest[&endpoint].1 == at {
            continue;
        }
        let Some(pool) = &members[at].pool else {
            continue;
        };
        if let Err(error) = push::delete_subscription(pool, &endpoint).await {
            give_up(&mut members[at], at, error.into())?;
        }
    }
    Ok(())
}

/// Takes a person offline for an error in their file; the owner's stops the server instead.
fn give_up(member: &mut Member, at: usize, error: anyhow::Error) -> anyhow::Result<()> {
    if at == 0 {
        return Err(error);
    }
    let id = member.spec.as_ref().map_or("", |spec| spec.id.as_str());
    tracing::error!("{id} is unavailable until restarted with a usable database: {error:#}");
    member.pool = None;
    Ok(())
}

/// Everyone and their databases, never empty, the owner first.
#[derive(Clone)]
pub struct People {
    members: Arc<[Member]>,
    moving: Arc<Mutex<()>>,
}

impl People {
    fn new(members: Vec<Member>) -> Self {
        Self {
            members: members.into(),
            moving: Arc::default(),
        }
    }

    /// The one unnamed owner of an install without `BLOCK_PEOPLE`.
    pub fn solo(pool: SqlitePool) -> Self {
        Self::new(vec![Member {
            spec: None,
            pool: Some(pool),
        }])
    }

    /// Opens, migrates and marks every person's database. An empty list is the unnamed owner.
    /// The owner's file comes first and must be theirs, before any other file is touched.
    pub async fn open(owner_db: &Path, specs: Vec<Spec>) -> anyhow::Result<Self> {
        let owner = db::open(owner_db).await?;
        let mut specs = specs.into_iter();
        let Some(first) = specs.next() else {
            return Ok(Self::solo(owner));
        };
        claim(&owner, &first.id, owner_db).await?;
        let mut members = vec![Member {
            spec: Some(first),
            pool: Some(owner),
        }];
        for spec in specs {
            let path = file(owner_db, &spec.id);
            let opened = open_marked(&path, &spec.id).await;
            let at = members.len();
            let mut member = Member {
                spec: Some(spec),
                pool: None,
            };
            match opened.with_context(|| format!("opening {}", path.display())) {
                Ok(pool) => member.pool = Some(pool),
                Err(error) => give_up(&mut member, at, error)?,
            }
            members.push(member);
        }
        keep_newest(&mut members).await?;
        Ok(Self::new(members))
    }

    pub fn members(&self) -> &[Member] {
        &self.members
    }

    /// The owner's database, which also holds the sessions and the push key.
    pub fn owner(&self) -> &SqlitePool {
        self.members[0]
            .pool
            .as_ref()
            .expect("the owner always has a database")
    }

    /// Held while a push subscription changes hands, so that it ends up with one person.
    pub fn moving(&self) -> &Mutex<()> {
        &self.moving
    }

    /// Where the person with this id is in `members`.
    pub fn position(&self, id: &str) -> Option<usize> {
        self.members
            .iter()
            .position(|member| member.spec.as_ref().is_some_and(|spec| spec.id == id))
    }

    /// Who an account that signed in is. Without `BLOCK_PEOPLE` it is the owner.
    pub fn signed_in(&self, email: &str) -> Option<usize> {
        self.members.iter().position(|member| {
            member
                .spec
                .as_ref()
                .is_none_or(|spec| spec.email.as_deref() == Some(email))
        })
    }

    /// The databases in use.
    pub fn pools(&self) -> Vec<SqlitePool> {
        self.members
            .iter()
            .filter_map(|member| member.pool.clone())
            .collect()
    }
}
