//! Who a request is for: the guard over `/api`, Google sign-in (the OAuth code flow and the
//! browser sessions) and the choice of person. Login is off unless configured, and then only the
//! person is chosen.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, bail};
use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, Version, header};
use axum::middleware::{self, Next};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use base64ct::{Base64UrlUnpadded, Encoding};
use reqwest::Url;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

use crate::people::{People, Person};
use crate::push::now_ms;

pub const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";

const LOGIN_PATH: &str = "/api/auth/login";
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
    pub required: Option<String>,
    pub open_hosts: Option<String>,
}

/// Google's addresses, replaceable so that tests can stand in for Google.
pub struct Endpoints {
    pub auth: String,
    pub token: String,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            auth: GOOGLE_AUTH_URL.into(),
            token: GOOGLE_TOKEN_URL.into(),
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
    http: reqwest::Client,
}

impl Login {
    /// `None` when nothing is set. A partial configuration is an error, and so is a required
    /// login that is off. Only the email may be missing: `people` can hold it instead, which is
    /// for the caller to check.
    pub fn configure(values: Values, endpoints: Endpoints) -> anyhow::Result<Option<Self>> {
        let set = |value: Option<String>| {
            value
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let required = match set(values.required).as_deref() {
            None | Some("false") => false,
            Some("true") => true,
            Some(_) => bail!("BLOCK_LOGIN_REQUIRED must be true or false"),
        };
        let all = [
            ("BLOCK_PUBLIC_URL", set(values.public_url)),
            ("BLOCK_GOOGLE_CLIENT_ID", set(values.client_id)),
            ("BLOCK_GOOGLE_CLIENT_SECRET", set(values.client_secret)),
            ("BLOCK_LOGIN_EMAIL", set(values.email)),
        ];
        if all.iter().all(|(_, value)| value.is_none()) {
            if required {
                bail!(
                    "BLOCK_LOGIN_REQUIRED is true but Google sign-in is off: set {}",
                    all.map(|(name, _)| name).join(", ")
                );
            }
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
        if PROXY_HEADERS.iter().any(|name| headers.contains_key(*name)) {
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

/// The routes under `/api/auth/`. With login off only the session answer exists.
pub fn routes(login: Option<Login>) -> Router<People> {
    let routes = match login {
        Some(login) => Router::new()
            .route(LOGIN_PATH, get(start))
            .route("/api/auth/callback", get(callback))
            .route("/api/auth/session", get(session))
            .route("/api/auth/logout", post(logout))
            .layer(Extension(login)),
        None => Router::new().route(
            "/api/auth/session",
            get(
                |State(people): State<People>, headers: HeaderMap| async move {
                    no_login(&people, &headers).await
                },
            ),
        ),
    };
    routes.layer(middleware::map_response(no_store))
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

/// What the session route says where nothing needs a sign-in: everyone, and the one named.
async fn no_login(people: &People, headers: &HeaderMap) -> Response {
    let everyone = match people.all().await {
        Ok(everyone) => everyone,
        Err(error) => return internal(error),
    };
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
/// `SameSite` cookies. A request to a listed home address needs no session, and its own `http`
/// origin takes the public one's place.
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
    if !public {
        everyone = match people.all().await {
            Ok(everyone) => everyone,
            Err(error) => return internal(error),
        };
    }
    let mut signed_in = None;
    let mut renewal = None;
    if let Some(login) = &login {
        let open_origin = login.open_origin(&request);
        if !public && open_origin.is_none() {
            match authenticate(&people.pool, &everyone, request.headers()).await {
                Ok(Some(session)) => {
                    signed_in = Some(session.person);
                    renewal = session.renewal;
                }
                Ok(None) => {
                    let login_url = format!("{}{LOGIN_PATH}", login.0.origin);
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
        let origin = request.headers().get(header::ORIGIN);
        let own = open_origin.as_deref().unwrap_or(&login.0.origin);
        if !safe && origin.is_some_and(|o| o.as_bytes() != own.as_bytes()) {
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
    email: String,
    /// A fresh cookie, when the session's expiry was just pushed back.
    renewal: Option<HeaderValue>,
}

/// The live session of this request, renewing it at most once a day. It ends when its email is
/// nobody's any more.
async fn authenticate(
    pool: &SqlitePool,
    everyone: &[Person],
    headers: &HeaderMap,
) -> Result<Option<Session>, sqlx::Error> {
    let Some(token) = read_cookie(headers, SESSION_COOKIE) else {
        return Ok(None);
    };
    let hash = Sha256::digest(token.as_bytes()).to_vec();
    let now = now_ms();
    let found: Option<(String, i64)> =
        sqlx::query_as("SELECT email, expires_at FROM login_sessions WHERE token_hash = ?")
            .bind(&hash)
            .fetch_optional(pool)
            .await?;
    let Some((email, expires_at)) = found else {
        return Ok(None);
    };
    let person = with_email(everyone, &email).filter(|_| expires_at > now);
    let Some(person) = person.cloned() else {
        return Ok(None);
    };
    let mut renewal = None;
    if expires_at - now < (SESSION_DAYS - 1) * DAY_MS {
        sqlx::query("UPDATE login_sessions SET expires_at = ? WHERE token_hash = ?")
            .bind(now + SESSION_DAYS * DAY_MS)
            .bind(&hash)
            .execute(pool)
            .await?;
        renewal = Some(session_cookie(token));
    }
    Ok(Some(Session {
        person,
        email,
        renewal,
    }))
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

/// A `__Host-` cookie. The values are base64url and dots only, always valid in a header.
fn cookie(name: &str, value: &str, max_age: i64) -> HeaderValue {
    let set = format!("{name}={value}; Path=/; Max-Age={max_age}; HttpOnly; Secure; SameSite=Lax");
    HeaderValue::from_str(&set).unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn session_cookie(token: &str) -> HeaderValue {
    cookie(SESSION_COOKIE, token, SESSION_DAYS * 86_400)
}

/// 32 random bytes as base64url.
fn random() -> Result<String, Refusal> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| Refusal::Internal)?;
    Ok(Base64UrlUnpadded::encode_string(&bytes))
}

async fn start(Extension(login): Extension<Login>) -> Response {
    let (Ok(state), Ok(nonce), Ok(verifier)) = (random(), random(), random()) else {
        return Refusal::Internal.into_response();
    };
    let challenge = Base64UrlUnpadded::encode_string(&Sha256::digest(verifier.as_bytes()));
    let mut url = login.0.auth_url.clone();
    url.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", &login.0.client_id)
        .append_pair("redirect_uri", &login.redirect_uri())
        .append_pair("scope", "openid email")
        // Offers the choice of account also while one is signed in at Google.
        .append_pair("prompt", "select_account")
        .append_pair("state", &state)
        .append_pair("nonce", &nonce)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256");
    let flow = format!("{state}.{nonce}.{verifier}");
    let mut response = Redirect::to(url.as_str()).into_response();
    response
        .headers_mut()
        .append(header::SET_COOKIE, cookie(FLOW_COOKIE, &flow, FLOW_SECONDS));
    response
}

/// Why a sign-in did not happen. The pages are fixed text: nothing from the request or from
/// Google is ever shown.
#[derive(Debug, Clone, Copy)]
enum Refusal {
    Expired,
    Denied,
    WrongAccount,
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
                "This Google account is not allowed to open Block.",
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
        let page = format!(
            "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">\
             <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\
             <meta name=\"color-scheme\" content=\"dark\"><title>Block sign-in</title>\
             <style>body{{font:16px/1.5 system-ui,sans-serif;max-width:28rem;margin:20vh auto;\
             padding:0 1rem;background:#111;color:#eee}}a{{color:inherit}}</style></head><body>\
             <h1>Not signed in</h1><p>{message}</p>\
             <p><a href=\"{LOGIN_PATH}\">Try again</a></p></body></html>"
        );
        (status, Html(page)).into_response()
    }
}

async fn callback(
    Extension(login): Extension<Login>,
    State(people): State<People>,
    Query(params): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    let mut response = match finish(&login, &people, &params, &headers).await {
        Ok(token) => {
            let mut response = Redirect::to("/").into_response();
            response
                .headers_mut()
                .append(header::SET_COOKIE, session_cookie(&token));
            response
        }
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

/// Checks the answer from Google and creates the session, giving its token. The database is only
/// touched after Google has answered: the pool holds a single connection.
async fn finish(
    login: &Login,
    people: &People,
    params: &HashMap<String, String>,
    headers: &HeaderMap,
) -> Result<String, Refusal> {
    let flow = read_cookie(headers, FLOW_COOKIE).ok_or(Refusal::Expired)?;
    let [state, nonce, verifier] = flow.split('.').collect::<Vec<_>>()[..] else {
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
    let internal = |error: sqlx::Error| {
        tracing::error!("database error: {error}");
        Refusal::Internal
    };
    let everyone = people.all().await.map_err(internal)?;
    with_email(&everyone, &email).ok_or(Refusal::WrongAccount)?;

    let pool = &people.pool;
    let token = random()?;
    let hash = Sha256::digest(token.as_bytes()).to_vec();
    let now = now_ms();
    let stored = async {
        sqlx::query("DELETE FROM login_sessions WHERE expires_at <= ?")
            .bind(now)
            .execute(pool)
            .await?;
        sqlx::query(
            "INSERT INTO login_sessions (token_hash, email, created_at, expires_at) \
             VALUES (?, ?, ?, ?)",
        )
        .bind(&hash)
        .bind(&email)
        .bind(now)
        .bind(now + SESSION_DAYS * DAY_MS)
        .execute(pool)
        .await
    };
    stored.await.map_err(internal)?;
    Ok(token)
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
    State(people): State<People>,
    open: Option<Extension<OpenHost>>,
    headers: HeaderMap,
) -> Response {
    if open.is_some() {
        return no_login(&people, &headers).await;
    }
    let session = match people.all().await {
        Ok(everyone) => authenticate(&people.pool, &everyone, &headers).await,
        Err(error) => Err(error),
    };
    match session {
        Ok(Some(session)) => {
            let person = shown(&session.person);
            let own: Vec<&Value> = Some(&person).filter(|p| !p.is_null()).into_iter().collect();
            let body = json!({"login": true, "signed_in": true, "email": session.email,
                "person": person, "people": own});
            let mut response = Json(body).into_response();
            if let Some(cookie) = session.renewal {
                response.headers_mut().append(header::SET_COOKIE, cookie);
            }
            response
        }
        Ok(None) => {
            let body = json!({"login": true, "signed_in": false, "person": null, "people": []});
            Json(body).into_response()
        }
        Err(error) => internal(error),
    }
}

async fn logout(State(people): State<People>, headers: HeaderMap) -> Response {
    if let Some(token) = read_cookie(&headers, SESSION_COOKIE) {
        let deleted = sqlx::query("DELETE FROM login_sessions WHERE token_hash = ?")
            .bind(Sha256::digest(token.as_bytes()).to_vec())
            .execute(&people.pool)
            .await;
        if let Err(error) = deleted {
            return internal(error);
        }
    }
    let mut response = Json(json!({"ok": true})).into_response();
    response
        .headers_mut()
        .append(header::SET_COOKIE, cookie(SESSION_COOKIE, "", 0));
    response
}
