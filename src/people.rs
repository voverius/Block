//! The people one install serves: rows of `people`, the owner first. The table is read for every
//! request, so a change made from the shell (`block people`) counts at once.

use anyhow::{bail, ensure};
use base64ct::{Base64UrlUnpadded, Encoding};
use sha2::{Digest, Sha256};
use sqlx::{Row, SqliteConnection, SqlitePool};

use crate::push::now_ms;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Person {
    pub id: String,
    /// Empty until the owner is given a name; everyone else has one.
    pub name: String,
    /// In lower case; needed to sign in.
    pub email: Option<String>,
    pub owner: bool,
    pub color: String,
    /// The hash of their picture, which `picture` reads.
    pub picture: Option<String>,
    /// Whether they can sign in with their name and a password.
    pub password: bool,
}

/// What a person can be drawn in, in the order they are given out. The table checks them, and
/// `web/src/lib/accent.ts` has their values.
const COLORS: [&str; 6] = ["blue", "violet", "teal", "rose", "orange", "graphite"];
const MAX_NAME: usize = 40;

/// Why a person cannot be changed like that.
#[derive(Debug, thiserror::Error)]
pub enum Refused {
    #[error("the name is empty")]
    NoName,
    #[error("the name is longer than {MAX_NAME} characters")]
    LongName,
    #[error("there is already a person named {0}")]
    NameTaken(String),
    #[error("unknown colour")]
    Color,
    #[error("there is no person with the id {0} (block people list)")]
    Nobody(String),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

/// The id of the owner, whose data the ClickUp import writes.
pub async fn owner_id(pool: &SqlitePool) -> sqlx::Result<String> {
    sqlx::query_scalar("SELECT id FROM people WHERE is_owner = 1")
        .fetch_one(pool)
        .await
}

fn valid_id(id: &str) -> bool {
    (1..=32).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// The database with its people, and `BLOCK_LOGIN_EMAIL`: whatever the table says, that one is
/// the owner's, so the owner cannot be locked out.
#[derive(Clone)]
pub struct People {
    pub pool: SqlitePool,
    owner_email: Option<String>,
}

impl People {
    pub fn new(pool: SqlitePool, owner_email: Option<&str>) -> Self {
        let owner_email = owner_email.unwrap_or_default().trim().to_lowercase();
        Self {
            pool,
            owner_email: Some(owner_email).filter(|email| !email.is_empty()),
        }
    }

    /// Everyone, the owner first and then in the order they were added.
    pub async fn all(&self) -> sqlx::Result<Vec<Person>> {
        self.read(&mut *self.pool.acquire().await?).await
    }

    async fn read(&self, conn: &mut SqliteConnection) -> sqlx::Result<Vec<Person>> {
        let rows = sqlx::query(
            "SELECT id, name, lower(email) AS email, is_owner, color, picture_hash,
                    password_hash IS NOT NULL AS has_password FROM people
             ORDER BY is_owner DESC, created_at, rowid",
        )
        .fetch_all(conn)
        .await?;
        Ok(rows
            .iter()
            .map(|row| {
                let owner: bool = row.get("is_owner");
                let email: Option<String> = row.get("email");
                let email = match (&self.owner_email, owner) {
                    (Some(own), true) => Some(own.clone()),
                    (own, false) if email == *own => None,
                    _ => email,
                };
                Person {
                    id: row.get("id"),
                    name: row.get("name"),
                    email,
                    owner,
                    color: row.get("color"),
                    picture: row.get("picture_hash"),
                    password: row.get("has_password"),
                }
            })
            .collect())
    }

    /// Adds a person and gives their id: `id`, to bring back someone a restored backup lacks, or
    /// a random one. Their colour is the first that the fewest people have.
    pub async fn add(
        &self,
        name: &str,
        email: Option<&str>,
        id: Option<&str>,
    ) -> anyhow::Result<String> {
        // Checked and written in one transaction, so two people cannot take one name.
        let mut tx = self.pool.begin().await?;
        let everyone = self.read(&mut tx).await?;
        if let Some(owner) = everyone.iter().find(|p| p.owner && p.name.is_empty()) {
            bail!(
                "name the person who is already here first: block people rename {} <name>",
                owner.id
            );
        }
        let name = checked_name(&everyone, None, name)?;
        let email = match email {
            Some(email) => Some(self.checked_email(&mut tx, &everyone, None, email).await?),
            None => None,
        };
        if let Some(id) = id {
            ensure!(
                valid_id(id),
                "the id \"{id}\" must be 1 to 32 of a-z, 0-9 and -"
            );
            ensure!(
                everyone.iter().all(|person| person.id != id),
                "there is already a person with the id {id}"
            );
        }
        let having = |color: &&&str| everyone.iter().filter(|p| p.color == ***color).count();
        let color = COLORS.iter().min_by_key(having).copied();
        self.end_sessions(&mut tx, email.as_deref()).await?;
        let id = sqlx::query_scalar(
            "INSERT INTO people (id, name, email, color, created_at)
             VALUES (coalesce(?, lower(hex(randomblob(16)))), ?, ?, ?, ?) RETURNING id",
        )
        .bind(id)
        .bind(name)
        .bind(email)
        .bind(color)
        .bind(now_ms())
        .fetch_one(&mut *tx)
        .await?;
        crate::db::seed_catalogue(&mut tx).await?;
        tx.commit().await?;
        Ok(id)
    }

    /// Changes the name, the colour or both of a person, and gives them as they are then.
    pub async fn change(
        &self,
        id: &str,
        name: Option<&str>,
        color: Option<&str>,
    ) -> Result<Person, Refused> {
        // Checked and written in one transaction, so two people cannot take one name.
        let mut tx = self.pool.begin().await?;
        let everyone = self.read(&mut tx).await?;
        let mut person = known(&everyone, id)?.clone();
        if let Some(name) = name {
            person.name = checked_name(&everyone, Some(id), name)?.into();
        }
        if let Some(color) = color {
            if !COLORS.contains(&color) {
                return Err(Refused::Color);
            }
            person.color = color.into();
        }
        sqlx::query("UPDATE people SET name = ?, color = ? WHERE id = ?")
            .bind(&person.name)
            .bind(&person.color)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(person)
    }

    /// Sets or removes the picture of a person, who chose that, and gives them as they are then.
    pub async fn set_picture(&self, id: &str, picture: Option<&[u8]>) -> Result<Person, Refused> {
        sqlx::query(
            "UPDATE people SET picture = ?, picture_hash = ?, picture_from = 'own' WHERE id = ?",
        )
        .bind(picture)
        .bind(picture.map(picture_hash))
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(known(&self.all().await?, id)?.clone())
    }

    /// Whether the picture of their Google account may take the place of what a person has.
    pub async fn follows_google(&self, id: &str) -> sqlx::Result<bool> {
        let from: Option<Option<String>> =
            sqlx::query_scalar("SELECT picture_from FROM people WHERE id = ?")
                .bind(id)
                .fetch_optional(&self.pool)
                .await?;
        Ok(from.is_some_and(|from| from.as_deref() != Some("own")))
    }

    /// Stores the picture of their Google account. Unless they `asked` for it, one they chose in
    /// the meantime stays.
    pub async fn set_google_picture(
        &self,
        id: &str,
        picture: &[u8],
        asked: bool,
    ) -> sqlx::Result<()> {
        sqlx::query(
            "UPDATE people SET picture = ?, picture_hash = ?, picture_from = 'google'
             WHERE id = ? AND (? OR picture_from IS NOT 'own')",
        )
        .bind(picture)
        .bind(picture_hash(picture))
        .bind(id)
        .bind(asked)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Sets the Google account that signs in as this person, or removes it. The sessions of the
    /// address they had are deleted, so they do not come back with it.
    pub async fn set_email(&self, id: &str, email: Option<&str>) -> anyhow::Result<()> {
        let mut tx = self.pool.begin().await?;
        let everyone = self.read(&mut tx).await?;
        // One that BLOCK_LOGIN_EMAIL hides can still be removed.
        ensure!(
            !known(&everyone, id)?.owner || self.owner_email.is_none() || email.is_none(),
            "BLOCK_LOGIN_EMAIL is the owner's email: change it there"
        );
        let email = match email {
            Some(email) => Some(
                self.checked_email(&mut tx, &everyone, Some(id), email)
                    .await?,
            ),
            None => None,
        };
        let stored = stored_emails(&mut tx).await?;
        let had = stored.into_iter().find(|(of, _)| of == id);
        let had = had.map(|(_, email)| email);
        if had == email {
            return Ok(());
        }
        for changed in [had.as_deref(), email.as_deref()] {
            self.end_sessions(&mut tx, changed).await?;
        }
        sqlx::query("UPDATE people SET email = ? WHERE id = ?")
            .bind(email)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// The person of this name with the hash of their password, for signing in.
    pub async fn by_name(&self, name: &str) -> sqlx::Result<Option<(Person, Option<String>)>> {
        let mut conn = self.pool.acquire().await?;
        let name = name.trim().to_lowercase();
        let everyone = self.read(&mut conn).await?;
        let person = everyone.into_iter().find(|p| {
            // The owner has none at first.
            !name.is_empty() && p.name.to_lowercase() == name
        });
        let Some(person) = person else {
            return Ok(None);
        };
        let hash = sqlx::query_scalar("SELECT password_hash FROM people WHERE id = ?")
            .bind(&person.id)
            .fetch_one(&mut *conn)
            .await?;
        Ok(Some((person, hash)))
    }

    /// Sets the hash of a person's password and signs them out everywhere, except in the session
    /// `keep`.
    pub async fn set_password(
        &self,
        id: &str,
        hash: &str,
        keep: Option<&[u8]>,
    ) -> anyhow::Result<()> {
        let mut tx = self.pool.begin().await?;
        let everyone = self.read(&mut tx).await?;
        let person = known(&everyone, id)?;
        ensure!(
            !person.name.is_empty(),
            "they sign in with their name, so set that first: block people rename {id} <name>"
        );
        ensure!(
            person.owner
                || everyone
                    .iter()
                    .any(|p| p.owner && (p.password || p.email.is_some())),
            "Block asks nobody to sign in until the owner has a password: set that first"
        );
        sqlx::query("UPDATE people SET password_hash = ? WHERE id = ?")
            .bind(hash)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "DELETE FROM login_sessions
             WHERE (person_id = ?1 OR email = ?2) AND token_hash IS NOT ?3",
        )
        .bind(id)
        .bind(&person.email)
        .bind(keep)
        .execute(&mut *tx)
        .await?;
        // A device that is signed out gets no more reminders. The one that stays registers anew.
        sqlx::query("DELETE FROM push_subscriptions WHERE person_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Takes the Google account off a person who has a password. The session they do it in goes on
    /// as one of the password.
    pub async fn unlink(&self, id: &str, session: &[u8]) -> anyhow::Result<()> {
        sqlx::query("UPDATE login_sessions SET email = NULL, person_id = ? WHERE token_hash = ?")
            .bind(id)
            .bind(session)
            .execute(&self.pool)
            .await?;
        self.set_email(id, None).await
    }

    /// Deletes the sessions of an address that changes hands. Those of `BLOCK_LOGIN_EMAIL` stay
    /// the owner's, whoever the table gave it to.
    async fn end_sessions(
        &self,
        conn: &mut SqliteConnection,
        email: Option<&str>,
    ) -> sqlx::Result<()> {
        if email == self.owner_email.as_deref() {
            return Ok(());
        }
        sqlx::query("DELETE FROM login_sessions WHERE email = ?")
            .bind(email)
            .execute(conn)
            .await?;
        Ok(())
    }

    /// Deletes the sessions of addresses that are nobody's. They are refused as it is, but would
    /// count again if `BLOCK_LOGIN_EMAIL` went back to what it was.
    pub async fn end_sessions_of_strangers(&self) -> sqlx::Result<()> {
        let everyone = self.all().await?;
        let emails: Vec<&str> = everyone.iter().filter_map(|p| p.email.as_deref()).collect();
        sqlx::query(
            "DELETE FROM login_sessions
             WHERE email IS NOT NULL AND email NOT IN (SELECT value FROM json_each(?))",
        )
        .bind(serde_json::json!(emails).to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// An email in lower case that is nobody else's than the person `of`.
    async fn checked_email(
        &self,
        conn: &mut SqliteConnection,
        everyone: &[Person],
        of: Option<&str>,
        email: &str,
    ) -> anyhow::Result<String> {
        let email = email.trim().to_lowercase();
        ensure!(email.contains('@'), "the email \"{email}\" has no @");
        let taken = everyone
            .iter()
            .any(|p| of != Some(p.id.as_str()) && p.email.as_ref() == Some(&email));
        ensure!(!taken, "someone else already has the email {email}");
        let stored = stored_emails(conn).await?;
        let holder = stored
            .iter()
            .find(|(id, stored)| of != Some(id.as_str()) && *stored == email);
        if let Some((id, _)) = holder {
            bail!(
                "{} was given the email {email} before BLOCK_LOGIN_EMAIL replaced it: \
                 remove it first with block people email {id}",
                known(everyone, id)?.name
            );
        }
        Ok(email)
    }
}

/// Long enough to tell one person's pictures apart.
fn picture_hash(picture: &[u8]) -> String {
    Base64UrlUnpadded::encode_string(&Sha256::digest(picture)[..12])
}

/// The picture of a person that has this hash; none once they have another.
pub async fn picture(pool: &SqlitePool, id: &str, hash: &str) -> sqlx::Result<Option<Vec<u8>>> {
    sqlx::query_scalar("SELECT picture FROM people WHERE id = ? AND picture_hash = ?")
        .bind(id)
        .bind(hash)
        .fetch_optional(pool)
        .await
}

/// The id and address of everyone who has one in the table, also where `BLOCK_LOGIN_EMAIL` hides
/// it.
async fn stored_emails(conn: &mut SqliteConnection) -> sqlx::Result<Vec<(String, String)>> {
    sqlx::query_as("SELECT id, lower(email) FROM people WHERE email IS NOT NULL")
        .fetch_all(conn)
        .await
}

/// A name nobody else than the person `of` has: it is all a device shows to choose from.
fn checked_name<'a>(
    everyone: &[Person],
    of: Option<&str>,
    name: &'a str,
) -> Result<&'a str, Refused> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Refused::NoName);
    }
    if name.chars().count() > MAX_NAME {
        return Err(Refused::LongName);
    }
    let taken = everyone
        .iter()
        .any(|p| of != Some(p.id.as_str()) && p.name.to_lowercase() == name.to_lowercase());
    if taken {
        return Err(Refused::NameTaken(name.into()));
    }
    Ok(name)
}

fn known<'a>(everyone: &'a [Person], id: &str) -> Result<&'a Person, Refused> {
    everyone
        .iter()
        .find(|person| person.id == id)
        .ok_or_else(|| Refused::Nobody(id.into()))
}
