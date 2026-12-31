//! Passwords: their hashes, and the brake on guessing them.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, PoisonError};

use anyhow::anyhow;
use argon2::Argon2;
use argon2::password_hash::{PasswordHasher, PasswordVerifier, phc::PasswordHash};
use tokio::sync::Semaphore;

pub const MIN_CHARS: usize = 10;
/// Far above any real one: hashing must not become a way to keep the server busy.
pub const MAX_BYTES: usize = 500;

/// A hash takes 19 MB and a moment of one core, so only this many are made at once.
static BUSY: Semaphore = Semaphore::const_new(2);
/// Stands in for the hash of a name nobody has, so that both answers take equally long.
static NOBODY: LazyLock<String> = LazyLock::new(|| hashed("nobody").unwrap_or_default());

pub fn long_enough(password: &str) -> bool {
    password.chars().count() >= MIN_CHARS && password.len() <= MAX_BYTES
}

fn hashed(password: &str) -> anyhow::Result<String> {
    let hash = Argon2::default().hash_password(password.as_bytes());
    hash.map(|hash: PasswordHash| hash.to_string())
        .map_err(|error| anyhow!("hashing a password: {error}"))
}

pub async fn hash(password: String) -> anyhow::Result<String> {
    let _turn = BUSY.acquire().await?;
    tokio::task::spawn_blocking(move || hashed(&password)).await?
}

/// Whether this is the password with this hash. Never without one, after the same work.
pub async fn matches(password: String, hash: Option<String>) -> anyhow::Result<bool> {
    if password.len() > MAX_BYTES {
        return Ok(false);
    }
    let _turn = BUSY.acquire().await?;
    let right = tokio::task::spawn_blocking(move || {
        let known = hash.is_some();
        let hash = hash.unwrap_or_else(|| NOBODY.clone());
        let right = PasswordHash::new(&hash).is_ok_and(|hash| {
            Argon2::default()
                .verify_password(password.as_bytes(), &hash)
                .is_ok()
        });
        known && right
    });
    Ok(right.await?)
}

/// 16 letters and digits that are hard to mix up, in groups: 80 random bits.
pub fn generated() -> anyhow::Result<String> {
    const LETTERS: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789"; // pragma: allowlist secret
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|error| anyhow!("no random bytes: {error}"))?;
    let letters: Vec<char> = bytes
        .iter()
        .map(|byte| LETTERS[usize::from(byte % 32)] as char)
        .collect();
    let groups: Vec<String> = letters
        .chunks(4)
        .map(|group| group.iter().collect())
        .collect();
    Ok(groups.join("-"))
}

const FREE_TRIES: u32 = 5;
const FIRST_WAIT_MS: i64 = 30_000;
const LONGEST_WAIT_MS: i64 = 15 * 60_000;
const FORGET_MS: i64 = 60 * 60_000;
const MANY_NAMES: usize = 5_000;

struct Tries {
    failed: u32,
    last: i64,
    until: i64,
}

/// Counts wrong passwords by name, whoever sends them: an address can be made up, and one
/// attacker can have many. After a few, each further try has to wait, longer every time.
#[derive(Default)]
pub struct Brake(Mutex<HashMap<String, Tries>>);

impl Brake {
    /// Takes one try for this name, or gives the milliseconds to wait. It counts as failed until
    /// `release`, so tries sent all at once do not slip through.
    pub fn take(&self, name: &str, now: i64) -> Result<(), i64> {
        let mut names = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if names.len() >= MANY_NAMES {
            names.retain(|_, tries| tries.until > now);
        }
        let tries = names.entry(key(name)).or_insert(Tries {
            failed: 0,
            last: now,
            until: 0,
        });
        if tries.until > now {
            return Err(tries.until - now);
        }
        if now - tries.last > FORGET_MS {
            tries.failed = 0;
        }
        tries.failed += 1;
        tries.last = now;
        if tries.failed >= FREE_TRIES {
            let wait = FIRST_WAIT_MS << (tries.failed - FREE_TRIES).min(10);
            tries.until = now + wait.min(LONGEST_WAIT_MS);
        }
        Ok(())
    }

    /// The password was right.
    pub fn release(&self, name: &str) {
        let mut names = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        names.remove(&key(name));
    }
}

fn key(name: &str) -> String {
    name.trim().to_lowercase().chars().take(80).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guessing_gets_slower_and_is_forgotten() {
        let brake = Brake::default();
        for _ in 0..FREE_TRIES {
            assert_eq!(brake.take("Alex", 0), Ok(()));
        }
        assert_eq!(brake.take(" aLEX ", 0), Err(FIRST_WAIT_MS));
        assert_eq!(brake.take("Sam", 0), Ok(()));
        // A refused try does not make the wait longer.
        assert_eq!(brake.take("Alex", FIRST_WAIT_MS), Ok(()));
        assert_eq!(brake.take("Alex", FIRST_WAIT_MS), Err(2 * FIRST_WAIT_MS));
        let mut now = 10 * FIRST_WAIT_MS;
        for _ in 0..50 {
            assert_eq!(brake.take("Alex", now), Ok(()));
            let wait = brake.take("Alex", now).unwrap_err();
            assert!(wait <= LONGEST_WAIT_MS);
            now += wait;
        }
        now += FORGET_MS;
        assert_eq!(brake.take("Alex", now + 1), Ok(()));
        assert_eq!(brake.take("Alex", now + 1), Ok(()));
        brake.release("alex");
        for _ in 0..FREE_TRIES {
            assert_eq!(brake.take("Alex", now + 1), Ok(()));
        }
    }

    #[test]
    fn a_generated_password_is_long_enough_and_new_each_time() {
        let (one, two) = (generated().unwrap(), generated().unwrap());
        assert!(long_enough(&one) && one.len() == 19, "{one}");
        assert_ne!(one, two);
    }
}
