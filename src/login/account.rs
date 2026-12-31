//! Signing in with a name and a password, and the changes to how one signs in: the password and
//! the linked Google account.

use anyhow::Error;
use axum::extract::{Form, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::{Extension, Json};
use serde::Deserialize;
use serde_json::json;

use super::visitor::Visitor;
use super::{
    Began, Current, Door, GOOGLE_PATH, LOGIN_PATH, Login, SignedIn, authenticate, begin_flow,
    begin_session, cookie_here, device, has_password, internal, is_on, missing, session_cookie,
};
use crate::password::{self, Count, MIN_CHARS};
use crate::people::{People, Person};
use crate::push::now_ms;

/// Nobody has signed in yet when a password arrives, so its body is kept small.
pub const MAX_BODY: usize = 16 * 1024;
/// Nothing on the page may come from elsewhere or run.
const POLICY: &str = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; \
                      form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

const PAGE: &str = include_str!("signIn.html");
const FORM: &str = include_str!("signInForm.html");

fn escaped(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

/// What the page offers.
struct Ways {
    password: bool,
    /// The address where Google sign-in starts.
    google: Option<String>,
}

/// The page to sign in on. `name` is what was typed before `error` was found.
fn render(status: StatusCode, ways: &Ways, name: &str, error: Option<&str>) -> Response {
    let form = if ways.password { FORM } else { "" };
    let or = if ways.password {
        "<p class=\"or\">or</p>"
    } else {
        ""
    };
    let google = ways.google.as_ref().map_or(String::new(), |origin| {
        let origin = escaped(origin);
        format!("{or}<a class=\"google\" href=\"{origin}{GOOGLE_PATH}\">Continue with Google</a>")
    });
    let error = error.map_or(String::new(), |error| {
        format!("<p class=\"error\" role=\"alert\">{}</p>", escaped(error))
    });
    // The name goes in last: what someone typed is never read as a place to fill.
    let page = PAGE
        .replace("{form}", form)
        .replace("{path}", LOGIN_PATH)
        .replace("{google}", &google)
        .replace("{error}", &error)
        .replace("{name}", &escaped(name));
    let policy = (
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(POLICY),
    );
    (status, [policy], Html(page)).into_response()
}

/// Google is a way in once someone has an account linked: before, it lets nobody in.
fn ways(door: &Door, everyone: &[Person]) -> Ways {
    let linked = everyone.iter().any(|person| person.email.is_some());
    let google = door.login.as_ref().filter(|_| linked);
    Ways {
        password: has_password(everyone),
        google: google.map(|login| login.0.origin.clone()),
    }
}

/// `GET /api/auth/login`: the page, or Block itself for who is signed in already.
pub async fn page(
    Extension(door): Extension<Door>,
    State(people): State<People>,
    headers: HeaderMap,
) -> Response {
    let everyone = match people.all().await {
        Ok(everyone) => everyone,
        Err(error) => return internal(error),
    };
    if !is_on(door.login.as_ref(), &everyone) {
        return missing();
    }
    match authenticate(&people.pool, &everyone, &headers).await {
        Ok(Some(_)) => Redirect::to("/").into_response(),
        Ok(None) => render(StatusCode::OK, &ways(&door, &everyone), "", None),
        Err(error) => internal(error),
    }
}

#[derive(Deserialize)]
pub struct Typed {
    #[serde(default)]
    name: String,
    #[serde(default)]
    password: String,
}

/// `POST /api/auth/login`, sent by the form of the page.
pub async fn sign_in(
    Extension(door): Extension<Door>,
    State(people): State<People>,
    visitor: Option<Extension<Visitor>>,
    headers: HeaderMap,
    Form(typed): Form<Typed>,
) -> Response {
    let everyone = match people.all().await {
        Ok(everyone) => everyone,
        Err(error) => return internal(error),
    };
    if !has_password(&everyone) || !is_on(door.login.as_ref(), &everyone) {
        return missing();
    }
    let again = |status, error: &str| {
        let ways = ways(&door, &everyone);
        render(status, &ways, typed.name.trim(), Some(error))
    };
    let Some(cookie_name) = cookie_here(&headers) else {
        return again(
            StatusCode::FORBIDDEN,
            "Open Block at its https address to sign in.",
        );
    };
    let found = match people.by_name(&typed.name).await {
        Ok(found) => found,
        Err(error) => return internal(error),
    };
    let known = match &found {
        Some((person, _)) => match device::known(&people.pool, &headers, &person.id).await {
            Ok(mark) => mark.map(|mark| Count::Device(mark, person.id.clone())),
            Err(error) => return internal(error),
        },
        None => None,
    };
    // Where they have signed in before, no stranger can keep them waiting.
    let counts = known.map_or_else(
        || {
            let visitor = visitor.map(|Extension(Visitor(ip))| Count::Visitor(ip));
            let name = Count::name(&typed.name);
            [name].into_iter().chain(visitor).collect()
        },
        |device| vec![device],
    );
    if let Err(wait) = door.brake.take(&counts, found.is_some(), now_ms()) {
        let page = again(StatusCode::TOO_MANY_REQUESTS, &slow_down(wait));
        return retry_after(wait, page);
    }
    let (person, hash) = found.map_or((None, None), |(person, hash)| (Some(person), hash));
    let right = match password::matches(typed.password.clone(), hash).await {
        Ok(right) => right,
        Err(error) => return broken(&error),
    };
    let Some(person) = person.filter(|_| right) else {
        return again(StatusCode::FORBIDDEN, "Wrong name or password.");
    };
    door.brake.release(&counts);
    match begin_session(&people.pool, Began::Password(&person.id)).await {
        Ok(token) => (
            [(header::SET_COOKIE, session_cookie(&cookie_name, &token))],
            Redirect::to("/"),
        )
            .into_response(),
        Err(refusal) => refusal.into_response(),
    }
}

fn retry_after(wait_ms: i64, response: Response) -> Response {
    let seconds = (wait_ms + 999) / 1000;
    ([(header::RETRY_AFTER, seconds.to_string())], response).into_response()
}

fn slow_down(wait_ms: i64) -> String {
    let minutes = (wait_ms + 59_999) / 60_000;
    let unit = if minutes == 1 { "minute" } else { "minutes" };
    format!("Too many wrong passwords. Try again in {minutes} {unit}.")
}

fn broken(error: &Error) -> Response {
    tracing::error!("password: {error:#}");
    no(StatusCode::INTERNAL_SERVER_ERROR, "internal error")
}

fn no(status: StatusCode, error: &str) -> Response {
    (status, Json(json!({"error": error}))).into_response()
}

#[derive(Deserialize)]
pub struct NewPassword {
    /// The one they have, if any.
    current: Option<String>,
    password: String,
}

/// `PUT /api/me/password`. The owner's first one turns sign-in on. Everywhere else they are signed
/// out by it, but not here.
pub async fn change_password(
    Extension(door): Extension<Door>,
    Extension(Current { person, .. }): Extension<Current>,
    State(people): State<People>,
    signed_in: Option<Extension<SignedIn>>,
    headers: HeaderMap,
    Json(new): Json<NewPassword>,
) -> Response {
    let everyone = match people.all().await {
        Ok(everyone) => everyone,
        Err(error) => return internal(error),
    };
    let on = is_on(door.login.as_ref(), &everyone);
    // Where nobody signs in anyone can pick any person, and must not get in as them elsewhere.
    if on && signed_in.is_none() {
        return no(StatusCode::FORBIDDEN, "sign in");
    }
    if !on && !person.owner {
        return no(StatusCode::FORBIDDEN, "owner");
    }
    if person.name.is_empty() {
        return no(StatusCode::BAD_REQUEST, "name");
    }
    if !password::long_enough(&new.password) {
        let body = json!({"error": "length", "min": MIN_CHARS});
        return (StatusCode::BAD_REQUEST, Json(body)).into_response();
    }
    let Some(cookie_name) = cookie_here(&headers) else {
        return no(StatusCode::FORBIDDEN, "https");
    };
    if person.password {
        let count = signed_in.as_ref().map_or_else(
            || Count::name(&person.name),
            |session| Count::Session(session.token_hash.clone()),
        );
        let counts = [count];
        if let Err(wait) = door.brake.take(&counts, true, now_ms()) {
            return retry_after(wait, no(StatusCode::TOO_MANY_REQUESTS, "wait"));
        }
        let hash = match people.by_name(&person.name).await {
            Ok(found) => found.and_then(|(_, hash)| hash),
            Err(error) => return internal(error),
        };
        match password::matches(new.current.unwrap_or_default(), hash).await {
            Ok(true) => door.brake.release(&counts),
            Ok(false) => return no(StatusCode::FORBIDDEN, "current"),
            Err(error) => return broken(&error),
        }
    }
    let keep = signed_in.as_ref().map(|s| s.token_hash.as_slice());
    let stored = async {
        let hash = password::hash(new.password).await?;
        people.set_password(&person.id, &hash, keep).await
    };
    if let Err(error) = stored.await {
        return broken(&error);
    }
    let done = Json(json!({"ok": true}));
    if signed_in.is_some() {
        return done.into_response();
    }
    match begin_session(&people.pool, Began::Password(&person.id)).await {
        Ok(token) => {
            let cookie = session_cookie(&cookie_name, &token);
            ([(header::SET_COOKIE, cookie)], done).into_response()
        }
        Err(refusal) => refusal.into_response(),
    }
}

/// `POST /api/me/google`: where to go to link a Google account to whoever is signed in.
pub async fn link(
    Extension(door): Extension<Door>,
    Extension(Current { person, .. }): Extension<Current>,
    signed_in: Option<Extension<SignedIn>>,
    headers: HeaderMap,
) -> Response {
    let Some(login) = &door.login else {
        return missing();
    };
    if signed_in.is_none() {
        return no(StatusCode::FORBIDDEN, "sign in");
    }
    if person.email.is_some() {
        return no(StatusCode::CONFLICT, "linked");
    }
    to_google(login, &person, &headers)
}

/// `POST /api/me/google/picture`: where to go for the picture of the account they have linked.
pub async fn google_picture(
    Extension(door): Extension<Door>,
    Extension(Current { person, .. }): Extension<Current>,
    signed_in: Option<Extension<SignedIn>>,
    headers: HeaderMap,
) -> Response {
    let Some(login) = &door.login else {
        return missing();
    };
    if signed_in.is_none() {
        return no(StatusCode::FORBIDDEN, "sign in");
    }
    if person.email.is_none() {
        return no(StatusCode::CONFLICT, "not linked");
    }
    to_google(login, &person, &headers)
}

/// Google comes back to the public address, so only a page there can start this.
fn to_google(login: &Login, person: &Person, headers: &HeaderMap) -> Response {
    let origin = headers.get(header::ORIGIN).map(HeaderValue::as_bytes);
    if origin != Some(login.0.origin.as_bytes()) {
        return no(StatusCode::CONFLICT, "address");
    }
    match begin_flow(login, Some(person)) {
        Ok((url, flow)) => {
            ([(header::SET_COOKIE, flow)], Json(json!({"url": url}))).into_response()
        }
        Err(refusal) => refusal.into_response(),
    }
}

/// `DELETE /api/me/google`: only for someone who can still get in with a password.
pub async fn unlink(
    Extension(door): Extension<Door>,
    Extension(Current { person, .. }): Extension<Current>,
    State(people): State<People>,
    signed_in: Option<Extension<SignedIn>>,
) -> Response {
    let Some(Extension(session)) = signed_in else {
        return no(StatusCode::FORBIDDEN, "sign in");
    };
    if !person.password {
        return no(StatusCode::CONFLICT, "password");
    }
    if person.owner && door.login.as_ref().is_some_and(|l| l.email().is_some()) {
        return no(StatusCode::CONFLICT, "server");
    }
    match people.unlink(&person.id, &session.token_hash).await {
        Ok(()) => Json(json!({"ok": true})).into_response(),
        Err(error) => broken(&error),
    }
}
