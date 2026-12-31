//! The picture of a Google account. Block fetches it once, when someone signs in or asks for it, and
//! keeps its own copy, so no browser asks Google for one.

use std::time::Duration;

use reqwest::Url;
use serde_json::Value;

use super::{Login, Refusal, unreadable};
use crate::people::{People, Person};
use crate::picture::{MAX_BYTES, is_picture};

/// Signing in waits for it, so a slow answer is given up on.
const TIMEOUT: Duration = Duration::from_secs(4);
/// As wide as the pictures the app makes itself.
const SIZE: &str = "=s256-c";

/// Takes the picture for someone who has none of their own. Signing in never fails over it.
pub async fn follow(login: &Login, people: &People, person: &Person, claims: &Value) {
    // Without a name there is nobody to show.
    if person.name.is_empty() || !people.follows_google(&person.id).await.unwrap_or(false) {
        return;
    }
    if let Err(refusal) = take(login, people, &person.id, claims, false).await {
        tracing::warn!("no picture from Google: {refusal:?}");
    }
}

/// Stores the picture that Google's claims name. `asked`: also over one of their own.
pub async fn take(
    login: &Login,
    people: &People,
    id: &str,
    claims: &Value,
    asked: bool,
) -> Result<(), Refusal> {
    let url = claims["picture"].as_str().unwrap_or_default();
    let url = address(url, login.0.pictures.as_deref()).ok_or(Refusal::NoPicture)?;
    let bytes = fetch(&login.0.http, url).await.ok_or(Refusal::NoPicture)?;
    people
        .set_google_picture(id, &bytes, asked)
        .await
        .map_err(unreadable)
}

/// The address to fetch, which has to be one of Google's own for pictures, in a fitting size.
fn address(url: &str, instead: Option<&str>) -> Option<Url> {
    let url = match url.rsplit_once('=') {
        Some((start, size)) if size.starts_with('s') && !size.contains('/') => {
            format!("{start}{SIZE}")
        }
        _ => url.to_string(),
    };
    if instead.is_some_and(|start| url.starts_with(start)) {
        return Url::parse(&url).ok();
    }
    Url::parse(&url).ok().filter(|url| {
        url.scheme() == "https"
            && url.port().is_none()
            && url.username().is_empty()
            && url.password().is_none()
            && url
                .host_str()
                .is_some_and(|host| host.ends_with(".googleusercontent.com"))
    })
}

async fn fetch(http: &reqwest::Client, url: Url) -> Option<Vec<u8>> {
    let mut response = http.get(url).timeout(TIMEOUT).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(part) = response.chunk().await.ok()? {
        bytes.extend_from_slice(&part);
        if bytes.len() > MAX_BYTES {
            return None;
        }
    }
    is_picture(&bytes).then_some(bytes)
}

#[cfg(test)]
mod tests {
    use super::address;

    #[test]
    fn only_addresses_of_google_are_fetched_in_the_size_block_shows() {
        let to = |url| address(url, None).map(|url| url.to_string());
        assert_eq!(
            to("https://lh3.googleusercontent.com/a/ACg8oc=s96-c").unwrap(),
            "https://lh3.googleusercontent.com/a/ACg8oc=s256-c"
        );
        let plain = "https://lh4.googleusercontent.com/-x/AAA/photo.jpg";
        assert_eq!(to(plain).unwrap(), plain);
        for bad in [
            "",
            "http://lh3.googleusercontent.com/a/x",
            "https://googleusercontent.com.example.com/a",
            "https://evilgoogleusercontent.com/a",
            "https://lh3.googleusercontent.com:8443/a",
            "https://me@lh3.googleusercontent.com/a",
            "http://127.0.0.1:8080/a.googleusercontent.com",
            "file:///etc/passwd",
        ] {
            assert_eq!(to(bad), None, "{bad}");
        }
    }
}
