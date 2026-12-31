//! Who a request is for: the guard over `/api`, Google sign-in (the OAuth code flow), the browser
//! sessions and the choice of person. Passwords are in `account`. Login is off until Google is
//! configured or the owner has a password, and then only the person is chosen.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, bail};
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, Version, header};
use axum::middleware::{self, Next};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::routing::{get, post, put};
use axum::{Extension, Json, Router};
use base64ct::{Base64UrlUnpadded, Encoding};
use reqwest::Url;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

use crate::password::Brake;
use crate::people::{People, Person};
use crate::push::now_ms;

mod account;
mod device;
mod google_picture;
pub mod visitor;

pub const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";

const LOGIN_PATH: &str = "/api/auth/login";
const GOOGLE_PATH: &str = "/api/auth/google";
/// Starts the names that browsers take only over https, and from this very host.
const SECURE: &str = "__Host-";
const SESSION_COOKIE: &str = "__Host-block_session";
const FLOW_COOKIE: &str = "__Host-block_login";
const FLOW_SECONDS: i64 = 600;
const DAY_MS: i64 = 86_400_000;
const SESSION_DAYS: i64 = 400;
const TOKEN_TIMEOUT: Duration = Duration::from_secs(10);
/// Header naming the person a request is for, where no session says it.
pub const PERSON_HEADER: &str = "x-block-person";
/// Headers that proxies add: a request with any of them did not come straight from home.
const PROXY_HEADERS: [&str; 8] = [
    "cf-connecting-ip",
    "cf-ray",
    "cf-visitor",
    "cdn-loop",
    "forwarded",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-real-ip",
];

/// The settings as they arrive from the environment; an empty string counts as unset.
#[derive(Default)]
pub struct Values {
    pub public_url: Option<String>,
    pub client_id: Option<String>,
    pub client_secret: Option<String>,
    pub email: Option<String>,
    pub open_hosts: Option<String>,
}

/// Google's addresses, replaceable so that tests can stand in for Google.
pub struct Endpoints {
    pub auth: String,
    pub token: String,
    /// What the address of an account's picture starts with, where that is not Google's.
    pub pictures: Option<String>,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            auth: GOOGLE_AUTH_URL.into(),
            token: GOOGLE_TOKEN_URL.into(),
            pictures: None,
        }
    }
}

/// A complete login configuration.
#[derive(Clone)]
pub struct Login(Arc<Config>);

struct Config {
    origin: String,
    client_id: String,
    client_secret: String,
    /// `BLOCK_LOGIN_EMAIL`, when set.
    email: Option<String>,
    /// Home addresses that need no session, in the normal form of `Host`.
    open_hosts: Vec<String>,
    auth_url: Url,
    token_url: String,
    pictures: Option<String>,
    http: reqwest::Client,
}

/// An empty setting counts as unset.
fn set(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// `BLOCK_LOGIN_REQUIRED`, where a typing mistake must not leave a public install open.
pub fn is_required(value: Option<String>) -> anyhow::Result<bool> {
    match set(value).as_deref() {
        None | Some("false") => Ok(false),
        Some("true") => Ok(true),
        Some(_) => bail!("BLOCK_LOGIN_REQUIRED must be true or false"),
    }
}

/// Whether Block asks to sign in. Read for every request, so a password set from the shell counts
/// at once.
fn is_on(login: Option<&Login>, everyone: &[Person]) -> bool {
    login.is_some()
        || everyone
            .iter()
            .any(|person| person.owner && person.password)
}

impl Login {
    /// `None` when nothing is set. A partial configuration is an error. Only the email may be
    /// missing: `people` can hold it instead, which is for the caller to check.
    pub fn configure(values: Values, endpoints: Endpoints) -> anyhow::Result<Option<Self>> {
        let all = [
            ("BLOCK_PUBLIC_URL", set(values.public_url)),
            ("BLOCK_GOOGLE_CLIENT_ID", set(values.client_id)),
            ("BLOCK_GOOGLE_CLIENT_SECRET", set(values.client_secret)),
            ("BLOCK_LOGIN_EMAIL", set(values.email)),
        ];
        if all.iter().all(|(_, value)| value.is_none()) {
            return Ok(None);
        }
        let missing: Vec<&str> = all
            .iter()
            .filter(|(_, value)| value.is_none())
            .map(|(name, _)| *name)
            .collect();
        if !matches!(missing[..], [] | ["BLOCK_LOGIN_EMAIL"]) {
            bail!(
                "Google sign-in is only partly configured, missing: {}",
                missing.join(", ")
            );
        }
        let [public_url, client_id, client_secret, email] = all.map(|(_, value)| value);
        let [public_url, client_id, client_secret] =
            [public_url, client_id, client_secret].map(Option::unwrap_or_default);
        let auth_url = Url::parse(&endpoints.auth)
            .map_err(|_| anyhow!("the Google authorization URL is invalid"))?;
        let http = reqwest::Client::builder()
            .timeout(TOKEN_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Some(Self(Arc::new(Config {
            origin: origin(&public_url)?,
            client_id,
            client_secret,
            email,
            open_hosts: open_hosts(&set(values.open_hosts).unwrap_or_default())?,
            auth_url,
            token_url: endpoints.token,
            pictures: endpoints.pictures,
            http,
        }))))
    }

    /// `BLOCK_LOGIN_EMAIL`, when set: the owner's email.
    pub fn email(&self) -> Option<&str> {
        self.0.email.as_deref()
    }

    fn redirect_uri(&self) -> String {
        format!("{}/api/auth/callback", self.0.origin)
    }

    /// The origin of a request that needs no session: it names a listed host exactly and shows no
    /// sign of a proxy. Anything in doubt gives `None`.
    fn open_origin(&self, request: &Request) -> Option<String> {
        let headers = request.headers();
        if is_proxied(headers) {
            return None;
        }
        let authority = request.uri().authority().map(|a| a.as_str());
        let mut hosts = headers.get_all(header::HOST).iter();
        let host = match (hosts.next(), hosts.next()) {
            (Some(host), None) => Host::parse(host.to_str().ok()?)?,
            (None, _) if request.version() == Version::HTTP_2 => Host::parse(authority?)?,
            _ => return None,
        };
        let agrees = authority.is_none_or(|a| Host::parse(a).is_some_and(|a| a == host));
        (agrees && self.0.open_hosts.contains(&host.normal))
            .then(|| format!("http://{}", host.normal))
    }
}

fn is_proxied(headers: &HeaderMap) -> bool {
    PROXY_HEADERS.iter().any(|name| headers.contains_key(*name))
}

/// Whether the page that sent this request came from the very address it is sent to. Plain http
/// counts only straight from the network, never through a proxy.
fn from_itself(headers: &HeaderMap) -> bool {
    let text = |name| headers.get(name).and_then(|value| value.to_str().ok());
    let (Some(origin), Some(host)) = (text(header::ORIGIN), text(header::HOST)) else {
        return false;
    };
    let from = match origin.strip_prefix("https://") {
        Some(from) => Some(from),
        None => origin
            .strip_prefix("http://")
            .filter(|_| !is_proxied(headers)),
    };
    from.is_some_and(|from| from.eq_ignore_ascii_case(host))
}

/// `localhost` or an IP literal, with an optional port.
#[derive(PartialEq)]
struct Host {
    /// `None` for `localhost`.
    ip: Option<IpAddr>,
    /// The one form hosts are compared in: as a browser writes it, without port 80.
    normal: String,
}

impl Host {
    fn parse(text: &str) -> Option<Self> {
        let (name, port) = match text.rsplit_once(':') {
            Some((name, port)) if !port.contains(']') => (name, Some(port)),
            _ => (text, None),
        };
        let port = match port {
            None => 80,
            Some(digits) if digits.bytes().all(|b| b.is_ascii_digit()) => {
                digits.parse::<u16>().ok().filter(|port| *port != 0)?
            }
            Some(_) => return None,
        };
        let v6 = name.strip_prefix('[').and_then(|n| n.strip_suffix(']'));
        let (ip, name) = if name.eq_ignore_ascii_case("localhost") {
            (None, "localhost".to_string())
        } else if let Some(v6) = v6 {
            let ip = v6.parse::<Ipv6Addr>().ok()?;
            (Some(IpAddr::V6(ip)), format!("[{ip}]"))
        } else {
            let ip = name.parse::<Ipv4Addr>().ok()?;
            (Some(IpAddr::V4(ip)), ip.to_string())
        };
        let normal = if port == 80 {
            name
        } else {
            format!("{name}:{port}")
        };
        Some(Self { ip, normal })
    }

    /// Whether only this machine or a private network can be meant.
    fn is_home(&self) -> bool {
        match self.ip {
            None => true,
            Some(IpAddr::V4(ip)) => ip.is_loopback() || ip.is_private(),
            Some(IpAddr::V6(ip)) => ip.is_loopback() || ip.is_unique_local(),
        }
    }
}

/// The entries of `BLOCK_OPEN_HOSTS` in normal form. An IPv6 address without a port may be written
/// without brackets.
fn open_hosts(list: &str) -> anyhow::Result<Vec<String>> {
    list.split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(|entry| {
            let host = match entry.parse::<Ipv6Addr>() {
                Ok(ip) => Host::parse(&format!("[{ip}]")),
                Err(_) => Host::parse(entry),
            };
            host.filter(Host::is_home)
                .map(|host| host.normal)
                .ok_or_else(|| {
                    anyhow!(
                        "BLOCK_OPEN_HOSTS has a bad entry \"{entry}\": use localhost or a \
                         loopback or private IP address, with an optional port"
                    )
                })
        })
        .collect()
}

/// The origin of the public address, which must be nothing but an origin.
fn origin(public_url: &str) -> anyhow::Result<String> {
    let refuse = || {
        anyhow!(
            "BLOCK_PUBLIC_URL must be an https address without a path, like \
             https://block.example.com (http://localhost:8080 works for development)"
        )
    };
    let url = Url::parse(public_url).map_err(|_| refuse())?;
    let secure =
        url.scheme() == "https" || (url.scheme() == "http" && url.host_str() == Some("localhost"));
    let bare = url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none()
        && url.username().is_empty()
        && url.password().is_none();
    if !secure || !bare {
        return Err(refuse());
    }
    Ok(url.origin().ascii_serialization())
}

/// The routes under `/api/auth/`, of which only the session answer exists while login is off, and
/// those that change how one signs in.
pub fn routes(login: Option<Login>) -> Router<People> {
    Router::new()
        .route(LOGIN_PATH, get(account::page).post(account::sign_in))
        .route(GOOGLE_PATH, get(start))
        .route("/api/auth/callback", get(callback))
        .route("/api/auth/session", get(session))
        .route("/api/auth/logout", post(logout))
        .route("/api/me/password", put(account::change_password))
        .route(
            "/api/me/google",
            post(account::link).delete(account::unlink),
        )
        .route("/api/me/google/picture", post(account::google_picture))
        .layer(DefaultBodyLimit::max(account::MAX_BODY))
        .layer(Extension(Door {
            login,
            brake: Arc::default(),
        }))
        .layer(middleware::map_response(no_store))
}

/// The ways in, for the handlers.
#[derive(Clone)]
struct Door {
    login: Option<Login>,
    brake: Arc<Brake>,
}

/// A person as the session answer shows them; `null` while the owner has no name, which is an
/// install that one person uses and that never asks who is there.
pub fn shown(person: &Person) -> Value {
    match person.name.as_str() {
        "" => Value::Null,
        name => json!({
            "id": person.id, "name": name, "owner": person.owner, "color": person.color,
            "picture": person.picture,
        }),
    }
}

/// The name of each person by id: whoever is signed in sees who added what they share.
fn names(everyone: &[Person]) -> Value {
    let named = everyone.iter().filter(|person| !person.name.is_empty());
    named
        .map(|person| (person.id.clone(), json!(person.name)))
        .collect::<serde_json::Map<_, _>>()
        .into()
}

/// What the session route says where nothing needs a sign-in: everyone, and the one named.
fn no_login(everyone: &[Person], headers: &HeaderMap) -> Response {
    let person = named(headers)
        .ok()
        .flatten()
        .and_then(|id| everyone.iter().find(|person| person.id == id))
        .map_or(Value::Null, shown);
    let everyone: Vec<Value> = everyone
        .iter()
        .map(shown)
        .filter(|person| !person.is_null())
        .collect();
    let body = json!({"login": false, "signed_in": false, "person": person, "people": everyone});
    Json(body).into_response()
}

/// The id in the person header: `Err` when there is more than one or it is unreadable.
fn named(headers: &HeaderMap) -> Result<Option<&str>, ()> {
    let mut values = headers.get_all(PERSON_HEADER).iter();
    match (values.next(), values.next()) {
        (None, _) => Ok(None),
        (Some(value), None) => value.to_str().map(Some).map_err(|_| ()),
        _ => Err(()),
    }
}

/// The person a request is for, by the id it names. With a session that is the signed-in one and
/// the id can only agree. `None` when it is not certain.
fn chosen(
    mut everyone: Vec<Person>,
    signed_in: Option<&Person>,
    named: Result<Option<&str>, ()>,
) -> Option<Person> {
    match named.ok()? {
        None if everyone.len() == 1 => everyone.pop(),
        None => None,
        Some(id) => everyone
            .into_iter()
            .find(|person| person.id == id)
            .filter(|person| signed_in.is_none_or(|own| own == person)),
    }
}

/// The person of a data request, for its handler, which only touches rows of theirs.
#[derive(Clone)]
pub struct Current {
    pub pool: SqlitePool,
    pub person: Person,
}

/// The session a request came with, for the handlers that change how one signs in.
#[derive(Clone)]
struct SignedIn {
    token_hash: Vec<u8>,
}

/// Marks a request that the guard let in because of its host.
#[derive(Clone)]
struct OpenHost;

async fn no_store(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// Deny by default: everything under the router it is layered on, except the health check and the
/// sign-in routes, is for one person, and with login on needs a session. State-changing requests
/// from another origin are refused, because sibling subdomains count as the same site for
/// `SameSite` cookies: the origin has to be the public one or the address itself. A request to a
/// listed home address needs no session, and its own `http` origin takes the public one's place.
pub async fn guard(State(state): State<Guarded>, request: Request, next: Next) -> Response {
    admit(state, For::Named(None), request, next).await
}

/// The same for the picture in `/api/people/{id}/picture`. An `<img>` cannot send the person
/// header, so the address names the person: anyone where nobody signs in, else only oneself.
pub async fn picture_guard(
    State(state): State<Guarded>,
    Path(id): Path<String>,
    request: Request,
    next: Next,
) -> Response {
    admit(state, For::Named(Some(&id)), request, next).await
}

/// The guard of the agents' routes where they have no token: an agent is no browser that knows
/// who it is for, so one that names nobody is for whoever is signed in, else the owner.
pub async fn agent_guard(State(state): State<Guarded>, request: Request, next: Next) -> Response {
    admit(state, For::Agent, request, next).await
}

/// The guard of the exercise drawings, which are the same for everyone: they ask for a session
/// where the other routes do, but an `<img>` cannot send the person header, so they ask for no name.
pub async fn drawing_guard(State(state): State<Guarded>, request: Request, next: Next) -> Response {
    admit(state, For::Agent, request, next).await
}

/// Who a request can be for.
enum For<'a> {
    /// The person the address names, else the one of its header.
    Named(Option<&'a str>),
    /// The person of its header, else the signed-in one, else the owner.
    Agent,
}

/// What the guards know: how to sign in, when that is on, and who there is.
pub type Guarded = (Option<Login>, People);

/// Lets a request through for its person.
async fn admit(
    (login, people): Guarded,
    whom: For<'_>,
    mut request: Request,
    next: Next,
) -> Response {
    let path = request.uri().path();
    let public = ["/api/health", "/api/open"].contains(&path) || path.starts_with("/api/auth/");
    let mut everyone = Vec::new();
    if path != "/api/health" {
        everyone = match people.all().await {
            Ok(everyone) => everyone,
            Err(error) => return internal(error),
        };
    }
    let mut signed_in = None;
    let mut renewal = None;
    if is_on(login.as_ref(), &everyone) {
        let open_origin = login.as_ref().and_then(|l| l.open_origin(&request));
        if !public && open_origin.is_none() {
            match authenticate(&people.pool, &everyone, request.headers()).await {
                Ok(Some(session)) => {
                    request.extensions_mut().insert(SignedIn {
                        token_hash: session.token_hash,
                    });
                    signed_in = Some(session.person);
                    renewal = session.renewal;
                }
                Ok(None) => {
                    let login_url = login_url(login.as_ref(), &everyone);
                    let body = json!({"error": "sign in required", "login_url": login_url});
                    return (StatusCode::UNAUTHORIZED, Json(body)).into_response();
                }
                Err(error) => return internal(error),
            }
        }
        let safe = matches!(
            *request.method(),
            Method::GET | Method::HEAD | Method::OPTIONS
        );
        let is_own = |origin: &HeaderValue| match &open_origin {
            Some(own) => origin.as_bytes() == own.as_bytes(),
            None => {
                let public = login.as_ref().map(|login| login.0.origin.as_bytes());
                public == Some(origin.as_bytes()) || from_itself(request.headers())
            }
        };
        if !safe && !request.headers().get(header::ORIGIN).is_none_or(is_own) {
            let body = json!({"error": "request from another origin"});
            return (StatusCode::FORBIDDEN, Json(body)).into_response();
        }
        if open_origin.is_some() {
            request.extensions_mut().insert(OpenHost);
        }
    }
    let in_address = match whom {
        For::Named(id) => id,
        For::Agent => None,
    };
    let named = match in_address {
        Some(id) => Ok(Some(id)),
        None => named(request.headers()),
    };
    let mut response = if public {
        next.run(request).await
    } else if let Some(person) = match (whom, named) {
        (For::Agent, Ok(None)) => signed_in.or_else(|| everyone.into_iter().find(|p| p.owner)),
        (_, named) => chosen(everyone, signed_in.as_ref(), named),
    } {
        let pool = people.pool.clone();
        request.extensions_mut().insert(Current { pool, person });
        next.run(request).await
    } else if in_address.is_some() {
        (StatusCode::NOT_FOUND, Json(json!({"error": "not found"}))).into_response()
    } else {
        (StatusCode::CONFLICT, Json(json!({"error": "person"}))).into_response()
    };
    if let Some(cookie) = renewal {
        response.headers_mut().append(header::SET_COOKIE, cookie);
    }
    response
}

fn internal(error: sqlx::Error) -> Response {
    tracing::error!("database error: {error}");
    let body = json!({"error": "internal error"});
    (StatusCode::INTERNAL_SERVER_ERROR, Json(body)).into_response()
}

struct Session {
    person: Person,
    token_hash: Vec<u8>,
    /// A fresh cookie, when the session's expiry was just pushed back.
    renewal: Option<HeaderValue>,
    cookie_name: String,
}

/// Where to sign in: a password works at any address, Google only at the public one.
fn login_url(login: Option<&Login>, everyone: &[Person]) -> String {
    let public = login.filter(|_| !has_password(everyone));
    let origin = public.map_or("", |login| &login.0.origin);
    format!("{origin}{LOGIN_PATH}")
}

/// Whether anyone signs in with a password.
fn has_password(everyone: &[Person]) -> bool {
    everyone.iter().any(|person| person.password)
}

/// The live session of this request, renewing it at most once a day. One that began with a Google
/// account ends when its email is nobody's any more.
async fn authenticate(
    pool: &SqlitePool,
    everyone: &[Person],
    headers: &HeaderMap,
) -> Result<Option<Session>, sqlx::Error> {
    let names = [Some(SESSION_COOKIE.to_string()), plain_cookie(headers)];
    for name in names.into_iter().flatten() {
        if let Some(token) = read_cookie(headers, &name)
            && let Some(session) = live(pool, everyone, &name, token).await?
        {
            return Ok(Some(session));
        }
    }
    Ok(None)
}

async fn live(
    pool: &SqlitePool,
    everyone: &[Person],
    cookie_name: &str,
    token: &str,
) -> Result<Option<Session>, sqlx::Error> {
    let token_hash = Sha256::digest(token.as_bytes()).to_vec();
    let now = now_ms();
    let found: Option<(Option<String>, Option<String>, i64)> = sqlx::query_as(
        "SELECT email, person_id, expires_at FROM login_sessions WHERE token_hash = ?",
    )
    .bind(&token_hash)
    .fetch_optional(pool)
    .await?;
    let Some((email, id, expires_at)) = found else {
        return Ok(None);
    };
    let person = match &email {
        Some(email) => with_email(everyone, email),
        None => everyone.iter().find(|p| Some(&p.id) == id.as_ref()),
    };
    let Some(person) = person.filter(|_| expires_at > now).cloned() else {
        return Ok(None);
    };
    let mut renewal = None;
    if expires_at - now < (SESSION_DAYS - 1) * DAY_MS {
        sqlx::query("UPDATE login_sessions SET expires_at = ? WHERE token_hash = ?")
            .bind(now + SESSION_DAYS * DAY_MS)
            .bind(&token_hash)
            .execute(pool)
            .await?;
        renewal = Some(session_cookie(cookie_name, token));
    }
    Ok(Some(Session {
        person,
        token_hash,
        renewal,
        cookie_name: cookie_name.into(),
    }))
}

/// How a session begins.
enum Began<'a> {
    /// With this Google account.
    Google(&'a str),
    /// With the password of the person with this id.
    Password(&'a str),
}

/// Stores a new session and gives its token.
async fn begin_session(pool: &SqlitePool, began: Began<'_>) -> Result<String, Refusal> {
    let (email, id) = match began {
        Began::Google(email) => (Some(email), None),
        Began::Password(id) => (None, Some(id)),
    };
    let token = random()?;
    let now = now_ms();
    let stored = async {
        sqlx::query("DELETE FROM login_sessions WHERE expires_at <= ?")
            .bind(now)
            .execute(pool)
            .await?;
        sqlx::query(
            "INSERT INTO login_sessions (token_hash, email, person_id, created_at, expires_at) \
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(Sha256::digest(token.as_bytes()).to_vec())
        .bind(email)
        .bind(id)
        .bind(now)
        .bind(now + SESSION_DAYS * DAY_MS)
        .execute(pool)
        .await
    };
    stored.await.map_err(unreadable)?;
    Ok(token)
}

fn unreadable(error: sqlx::Error) -> Refusal {
    tracing::error!("database error: {error}");
    Refusal::Internal
}

/// Whose email this is, in lower case.
fn with_email<'a>(everyone: &'a [Person], email: &str) -> Option<&'a Person> {
    everyone
        .iter()
        .find(|person| person.email.as_deref() == Some(email))
}

fn read_cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(key, value)| *key == name && !value.is_empty())
        .map(|(_, value)| value)
}

/// A cookie. The values are base64url, ids and dots only, always valid in a header.
fn cookie(name: &str, value: &str, max_age: i64) -> HeaderValue {
    let secure = if name.starts_with(SECURE) {
        " Secure;"
    } else {
        ""
    };
    let set = format!("{name}={value}; Path=/; Max-Age={max_age}; HttpOnly;{secure} SameSite=Lax");
    HeaderValue::from_str(&set).unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn session_cookie(name: &str, token: &str) -> HeaderValue {
    cookie(name, token, SESSION_DAYS * 86_400)
}

/// The name of the session cookie at an address without https, such as one at home, where a
/// browser takes no secure one. None through a proxy: https ends there, and a sibling domain could
/// slip in a session of its own. Cookies do not tell ports apart, so the name does.
fn plain_cookie(headers: &HeaderMap) -> Option<String> {
    let host = headers.get(header::HOST)?.to_str().ok()?;
    let port = host.rsplit_once(':').map_or("80", |(_, port)| port);
    let port = if port.bytes().all(|b| b.is_ascii_digit()) {
        port
    } else {
        "80"
    };
    (!is_proxied(headers)).then(|| format!("block_session_{port}"))
}

/// The session cookie to set at the address of this request; none where the password would have
/// crossed the internet in the clear.
fn cookie_here(headers: &HeaderMap) -> Option<String> {
    let secure = match headers.get(header::ORIGIN) {
        Some(origin) => origin.as_bytes().starts_with(b"https://"),
        None => is_proxied(headers),
    };
    if secure {
        Some(SESSION_COOKIE.into())
    } else {
        plain_cookie(headers)
    }
}

/// 32 random bytes as base64url.
fn random() -> Result<String, Refusal> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| Refusal::Internal)?;
    Ok(Base64UrlUnpadded::encode_string(&bytes))
}

/// Google's address for a new flow, and the cookie that remembers it. With `link` it ends in
/// linking the account to that person, who is signed in, or in taking the picture of the account
/// they have linked already.
fn begin_flow(login: &Login, link: Option<&Person>) -> Result<(String, HeaderValue), Refusal> {
    let (state, nonce, verifier) = (random()?, random()?, random()?);
    let challenge = Base64UrlUnpadded::encode_string(&Sha256::digest(verifier.as_bytes()));
    let mut url = login.0.auth_url.clone();
    url.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", &login.0.client_id)
        .append_pair("redirect_uri", &login.redirect_uri())
        // The profile is for the picture.
        .append_pair("scope", "openid email profile")
        .append_pair("state", &state)
        .append_pair("nonce", &nonce)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256");
    match link.and_then(|person| person.email.as_deref()) {
        Some(email) => url.query_pairs_mut().append_pair("login_hint", email),
        // Offers the choice of account also while one is signed in at Google.
        None => url
            .query_pairs_mut()
            .append_pair("prompt", "select_account"),
    };
    let link = link.map_or("", |person| &person.id);
    let flow = format!("{state}.{nonce}.{verifier}.{link}");
    Ok((url.into(), cookie(FLOW_COOKIE, &flow, FLOW_SECONDS)))
}

async fn start(Extension(door): Extension<Door>) -> Response {
    let Some(login) = &door.login else {
        return missing();
    };
    match begin_flow(login, None) {
        Ok((url, flow)) => ([(header::SET_COOKIE, flow)], Redirect::to(&url)).into_response(),
        Err(refusal) => refusal.into_response(),
    }
}

fn missing() -> Response {
    (StatusCode::NOT_FOUND, Json(json!({"error": "not found"}))).into_response()
}

/// Why a sign-in did not happen. The pages are fixed text: nothing from the request or from
/// Google is ever shown.
#[derive(Debug, Clone, Copy)]
enum Refusal {
    Expired,
    Denied,
    WrongAccount,
    Taken,
    OtherAccount,
    NoPicture,
    Google,
    Internal,
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            Self::Expired => (
                StatusCode::BAD_REQUEST,
                "This sign-in took too long or did not start here.",
            ),
            Self::Denied => (StatusCode::FORBIDDEN, "Google did not sign you in."),
            Self::WrongAccount => (
                StatusCode::FORBIDDEN,
                "This Google account is not allowed to open Block. If you have a password, sign \
                 in with it and link the account in Settings.",
            ),
            Self::Taken => (
                StatusCode::CONFLICT,
                "This Google account could not be linked: someone else here uses it.",
            ),
            Self::OtherAccount => (
                StatusCode::CONFLICT,
                "This is not the Google account that is linked to yours in Block.",
            ),
            Self::NoPicture => (
                StatusCode::BAD_GATEWAY,
                "Google gave no picture that Block can use.",
            ),
            Self::Google => (
                StatusCode::BAD_GATEWAY,
                "Google could not be reached or gave an unusable answer.",
            ),
            Self::Internal => (
                StatusCode::INTERNAL_SERVER_ERROR,
                "Something went wrong on the server.",
            ),
        };
        let (title, again, label) = match self {
            Self::Taken => ("Not linked", "/#/settings/account", "Back to Settings"),
            Self::OtherAccount | Self::NoPicture => (
                "Picture not changed",
                "/#/settings/account",
                "Back to Settings",
            ),
            _ => ("Not signed in", LOGIN_PATH, "Try again"),
        };
        let page = format!(
            "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">\
             <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\
             <meta name=\"color-scheme\" content=\"dark\"><title>Block sign-in</title>\
             <style>body{{font:16px/1.5 system-ui,sans-serif;max-width:28rem;margin:20vh auto;\
             padding:0 1rem;background:#111;color:#eee}}a{{color:inherit}}</style></head><body>\
             <h1>{title}</h1><p>{message}</p>\
             <p><a href=\"{again}\">{label}</a></p></body></html>"
        );
        (status, Html(page)).into_response()
    }
}

async fn callback(
    Extension(door): Extension<Door>,
    State(people): State<People>,
    Query(params): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    let Some(login) = &door.login else {
        return missing();
    };
    let mut response = match finish(login, &people, &params, &headers).await {
        Ok(Some(token)) => (
            [(header::SET_COOKIE, session_cookie(SESSION_COOKIE, &token))],
            Redirect::to("/"),
        )
            .into_response(),
        Ok(None) => Redirect::to("/#/settings/account").into_response(),
        Err(refusal) => {
            tracing::warn!("sign-in refused: {refusal:?}");
            refusal.into_response()
        }
    };
    response
        .headers_mut()
        .append(header::SET_COOKIE, cookie(FLOW_COOKIE, "", 0));
    response
}

/// Checks the answer from Google and creates the session, giving its token, or links the account
/// to who is signed in, giving none. The database is only touched after Google has answered: the
/// pool holds a single connection.
async fn finish(
    login: &Login,
    people: &People,
    params: &HashMap<String, String>,
    headers: &HeaderMap,
) -> Result<Option<String>, Refusal> {
    let flow = read_cookie(headers, FLOW_COOKIE).ok_or(Refusal::Expired)?;
    let [state, nonce, verifier, link] = flow.split('.').collect::<Vec<_>>()[..] else {
        return Err(Refusal::Expired);
    };
    if state.is_empty() || params.get("state").map(String::as_str) != Some(state) {
        return Err(Refusal::Expired);
    }
    if params.contains_key("error") {
        return Err(Refusal::Denied);
    }
    let code = params.get("code").ok_or(Refusal::Expired)?;
    let claims = exchange(login, code, verifier).await?;
    let email = check(login, &claims, nonce)?;
    let everyone = people.all().await.map_err(unreadable)?;
    if link.is_empty() {
        let person = with_email(&everyone, &email).ok_or(Refusal::WrongAccount)?;
        let token = begin_session(&people.pool, Began::Google(&email)).await?;
        google_picture::follow(login, people, person, &claims).await;
        return Ok(Some(token));
    }
    // Whoever started this must still be the one signed in.
    let session = authenticate(&people.pool, &everyone, headers).await;
    let session = session.map_err(unreadable)?.ok_or(Refusal::Expired)?;
    if session.person.id != link {
        return Err(Refusal::Expired);
    }
    if let Some(linked) = &session.person.email {
        if *linked != email {
            return Err(Refusal::OtherAccount);
        }
        google_picture::take(login, people, link, &claims, true).await?;
        return Ok(None);
    }
    people
        .set_email(link, Some(&email))
        .await
        .map_err(|error| {
            tracing::warn!("linking a Google account: {error:#}");
            Refusal::Taken
        })?;
    google_picture::follow(login, people, &session.person, &claims).await;
    Ok(None)
}

#[derive(Deserialize)]
struct TokenAnswer {
    id_token: String,
}

/// Trades the code for the ID token and gives its claims. The token comes straight from Google's
/// token endpoint over TLS, in answer to our own request with the client secret, so its signature
/// need not be verified (OpenID Connect Core 3.1.3.7).
async fn exchange(login: &Login, code: &str, verifier: &str) -> Result<Value, Refusal> {
    let redirect_uri = login.redirect_uri();
    let form = [
        ("grant_type", "authorization_code"),
        ("code", code),
        ("code_verifier", verifier),
        ("client_id", &login.0.client_id),
        ("client_secret", &login.0.client_secret),
        ("redirect_uri", &redirect_uri),
    ];
    let response = login
        .0
        .http
        .post(&login.0.token_url)
        .form(&form)
        .send()
        .await
        .map_err(|error| {
            tracing::warn!("Google token request failed: {}", error.without_url());
            Refusal::Google
        })?;
    if !response.status().is_success() {
        tracing::warn!("Google token request answered {}", response.status());
        return Err(Refusal::Google);
    }
    let answer: TokenAnswer = response.json().await.map_err(|_| Refusal::Google)?;
    let payload = answer.id_token.split('.').nth(1).ok_or(Refusal::Google)?;
    let bytes = Base64UrlUnpadded::decode_vec(payload).map_err(|_| Refusal::Google)?;
    serde_json::from_slice(&bytes).map_err(|_| Refusal::Google)
}

/// The verified email of Google's claims, in lower case.
fn check(login: &Login, claims: &Value, nonce: &str) -> Result<String, Refusal> {
    let text = |name: &str| claims[name].as_str().unwrap_or_default();
    let email = text("email").to_lowercase();
    let valid = matches!(
        text("iss"),
        "https://accounts.google.com" | "accounts.google.com"
    ) && text("aud") == login.0.client_id
        && claims["exp"]
            .as_i64()
            .is_some_and(|exp| exp > now_ms() / 1000)
        && text("nonce") == nonce
        && claims["email_verified"] == Value::Bool(true);
    if valid {
        Ok(email)
    } else {
        Err(Refusal::WrongAccount)
    }
}

async fn session(
    Extension(door): Extension<Door>,
    State(people): State<People>,
    open: Option<Extension<OpenHost>>,
    headers: HeaderMap,
) -> Response {
    let everyone = match people.all().await {
        Ok(everyone) => everyone,
        Err(error) => return internal(error),
    };
    if open.is_some() || !is_on(door.login.as_ref(), &everyone) {
        return no_login(&everyone, &headers);
    }
    match authenticate(&people.pool, &everyone, &headers).await {
        Ok(Some(session)) => {
            let person = shown(&session.person);
            let own: Vec<&Value> = Some(&person).filter(|p| !p.is_null()).into_iter().collect();
            let google = door.login.as_ref().map(|login| {
                let fixed = session.person.owner && login.email().is_some();
                json!({"url": login.0.origin, "fixed": fixed})
            });
            let body = json!({"login": true, "signed_in": true, "email": session.person.email,
                "password": session.person.password, "google": google,
                "person": person, "people": own, "names": names(&everyone)});
            let mut response = Json(body).into_response();
            let renewed = session.renewal.is_some();
            let (name, id) = (&session.cookie_name, &session.person.id);
            // The app asks this whenever it opens, after either way of signing in.
            let mark = device::remember(&people.pool, &headers, name, id, renewed).await;
            // Whoever is signed in stays so, also when this fails; it is logged.
            for cookie in session.renewal.into_iter().chain(mark.ok().flatten()) {
                response.headers_mut().append(header::SET_COOKIE, cookie);
            }
            response
        }
        Ok(None) => {
            let login_url = login_url(door.login.as_ref(), &everyone);
            let body = json!({"login": true, "signed_in": false, "login_url": login_url,
                "person": null, "people": []});
            Json(body).into_response()
        }
        Err(error) => internal(error),
    }
}

async fn logout(
    Extension(door): Extension<Door>,
    State(people): State<People>,
    headers: HeaderMap,
) -> Response {
    match people.all().await {
        Ok(everyone) if !is_on(door.login.as_ref(), &everyone) => return missing(),
        Ok(_) => {}
        Err(error) => return internal(error),
    }
    let mut response = Json(json!({"ok": true})).into_response();
    let names = [Some(SESSION_COOKIE.to_string()), plain_cookie(&headers)];
    for name in names.into_iter().flatten() {
        let Some(token) = read_cookie(&headers, &name) else {
            continue;
        };
        let deleted = sqlx::query("DELETE FROM login_sessions WHERE token_hash = ?")
            .bind(Sha256::digest(token.as_bytes()).to_vec())
            .execute(&people.pool)
            .await;
        if let Err(error) = deleted {
            return internal(error);
        }
        response
            .headers_mut()
            .append(header::SET_COOKIE, cookie(&name, "", 0));
    }
    response
}
