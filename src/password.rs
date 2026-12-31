//! Passwords: their hashes, and the brake on guessing them.

use std::collections::HashMap;
use std::net::IpAddr;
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
/// A home or an office can be many people behind one address.
const VISITOR_TRIES: u32 = 20;
const FIRST_WAIT_MS: i64 = 30_000;
const LONGEST_WAIT_MS: i64 = 15 * 60_000;
const FORGET_MS: i64 = 60 * 60_000;
const MANY_COUNTS: usize = 5_000;

struct Tries {
    failed: u32,
    last: i64,
    until: i64,
    /// Stays when room is made: it guards a password that exists.
    kept: bool,
}

/// What wrong passwords are counted by.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub enum Count {
    /// A name, for all who are strangers here, as one attacker can have many addresses.
    Name(String),
    /// A browser this person has signed in with before, by its mark: strangers do not count here.
    Device(Vec<u8>, String),
    /// Whoever is signed in, for the password they have to repeat.
    Session(Vec<u8>),
    /// An address, for all the names it tries.
    Visitor(IpAddr),
}

impl Count {
    pub fn name(name: &str) -> Self {
        Self::Name(name.trim().to_lowercase().chars().take(80).collect())
    }

    fn free_tries(&self) -> u32 {
        match self {
            Self::Visitor(_) => VISITOR_TRIES,
            _ => FREE_TRIES,
        }
    }
}

/// Counts wrong passwords. After a few, each further try has to wait, longer every time.
#[derive(Default)]
pub struct Brake(Mutex<HashMap<Count, Tries>>);

impl Brake {
    /// Takes one try from each of these counts, or none and gives the milliseconds to wait. It is
    /// a failed one until `release`, so tries sent all at once do not slip through. `real` says
    /// that the name is somebody's.
    pub fn take(&self, counts: &[Count], real: bool, now: i64) -> Result<(), i64> {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let waits = counts.iter().filter_map(|count| all.get(count));
        let wait = waits.map(|tries| tries.until - now).max();
        if let Some(wait) = wait.filter(|wait| *wait > 0) {
            return Err(wait);
        }
        if all.len() >= MANY_COUNTS {
            all.retain(|_, tries| now - tries.last <= FORGET_MS);
        }
        if all.len() >= MANY_COUNTS {
            all.retain(|_, tries| tries.kept);
        }
        for count in counts {
            let tries = all.entry(count.clone()).or_insert(Tries {
                failed: 0,
                last: now,
                until: 0,
                kept: real && !matches!(count, Count::Visitor(_)),
            });
            if now - tries.last > FORGET_MS {
                tries.failed = 0;
            }
            tries.failed += 1;
            tries.last = now;
            if tries.failed >= count.free_tries() {
                let wait = FIRST_WAIT_MS << (tries.failed - count.free_tries()).min(10);
                tries.until = now + wait.min(LONGEST_WAIT_MS);
            }
        }
        Ok(())
    }

    /// The password was right. A visitor only gets this one try back: with an account of their own
    /// they could otherwise go on guessing at the others.
    pub fn release(&self, counts: &[Count]) {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        for count in counts {
            match (count, all.get_mut(count)) {
                (Count::Visitor(_), Some(tries)) => {
                    tries.failed = tries.failed.saturating_sub(1);
                    tries.until = 0;
                }
                _ => drop(all.remove(count)),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn guess(brake: &Brake, name: &str, now: i64) -> Result<(), i64> {
        brake.take(&[Count::name(name)], true, now)
    }

    #[test]
    fn guessing_gets_slower_and_is_forgotten() {
        let brake = Brake::default();
        for _ in 0..FREE_TRIES {
            assert_eq!(guess(&brake, "Alex", 0), Ok(()));
        }
        assert_eq!(guess(&brake, " aLEX ", 0), Err(FIRST_WAIT_MS));
        assert_eq!(guess(&brake, "Sam", 0), Ok(()));
        // A refused try does not make the wait longer.
        assert_eq!(guess(&brake, "Alex", FIRST_WAIT_MS), Ok(()));
        assert_eq!(guess(&brake, "Alex", FIRST_WAIT_MS), Err(2 * FIRST_WAIT_MS));
        let mut now = 10 * FIRST_WAIT_MS;
        for _ in 0..50 {
            assert_eq!(guess(&brake, "Alex", now), Ok(()));
            let wait = guess(&brake, "Alex", now).unwrap_err();
            assert!(wait <= LONGEST_WAIT_MS);
            now += wait;
        }
        now += FORGET_MS;
        assert_eq!(guess(&brake, "Alex", now + 1), Ok(()));
        assert_eq!(guess(&brake, "Alex", now + 1), Ok(()));
        brake.release(&[Count::name("alex")]);
        for _ in 0..FREE_TRIES {
            assert_eq!(guess(&brake, "Alex", now + 1), Ok(()));
        }
    }

    #[test]
    fn a_visitor_is_limited_over_all_names_and_a_right_password_gives_one_try_back() {
        let brake = Brake::default();
        let visitor = Count::Visitor(IpAddr::from([203, 0, 113, 9]));
        let own = [Count::name("own"), visitor.clone()];
        for n in 1..VISITOR_TRIES {
            let counts = [Count::name(&format!("name {n}")), visitor.clone()];
            assert_eq!(brake.take(&counts, false, 0), Ok(()));
            // Signing in to an account of their own in between buys nothing.
            assert_eq!(brake.take(&own, true, 0), Ok(()));
            brake.release(&own);
        }
        let fresh = [Count::name("Alex"), visitor];
        assert_eq!(brake.take(&fresh, true, 0), Ok(()));
        assert_eq!(brake.take(&fresh, true, 0), Err(FIRST_WAIT_MS));
        assert_eq!(brake.take(&own, true, 0), Err(FIRST_WAIT_MS));
        // The refused tries were not counted for the name either.
        for _ in 1..FREE_TRIES {
            assert_eq!(guess(&brake, "Alex", 0), Ok(()));
        }
        assert!(guess(&brake, "Alex", 0).is_err());
    }

    #[test]
    fn made_up_names_do_not_wipe_the_count_of_a_real_one() {
        let brake = Brake::default();
        for _ in 0..=FREE_TRIES {
            let _ = guess(&brake, "Alex", 0);
        }
        for n in 0..2 * MANY_COUNTS {
            let made_up = [Count::name(&format!("nobody {n}"))];
            assert_eq!(brake.take(&made_up, false, FIRST_WAIT_MS), Ok(()));
        }
        assert!(brake.0.lock().unwrap().len() <= MANY_COUNTS + 1);
        assert_eq!(guess(&brake, "Alex", FIRST_WAIT_MS), Ok(()));
        assert_eq!(guess(&brake, "Alex", FIRST_WAIT_MS), Err(2 * FIRST_WAIT_MS));
    }

    #[test]
    fn a_generated_password_is_long_enough_and_new_each_time() {
        let (one, two) = (generated().unwrap(), generated().unwrap());
        assert!(long_enough(&one) && one.len() == 19, "{one}");
        assert_ne!(one, two);
    }
}
