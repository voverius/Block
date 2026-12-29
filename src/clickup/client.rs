use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::StatusCode;
use serde_json::Value;

/// Async sleep, injectable so tests never wait for real.
pub type Sleeper = Arc<dyn Fn(Duration) -> Pin<Box<dyn Future<Output = ()> + Send>> + Send + Sync>;
/// Wall clock in milliseconds since the epoch, injectable for the rate-limit reset maths.
pub type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;

const RATE_LIMIT_WAITS: u32 = 20;
const DEFAULT_RATE_LIMIT_WAIT: Duration = Duration::from_secs(60);

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("ClickUp answered {status} for {url}: {body}")]
    Status {
        status: u16,
        url: String,
        body: String,
    },
    #[error("request to {url} failed: {message}")]
    Transport { url: String, message: String },
    #[error("invalid JSON from {url}: {message}")]
    Json { url: String, message: String },
}

#[derive(Debug, Clone)]
pub struct ClientConfig {
    pub base_url: String,
    pub token: String,
    /// Requests per minute the client spaces itself to; 0 disables the throttle.
    pub rate_per_minute: u32,
    /// Retries after a 5xx or network error (a 429 waits and retries on its own budget).
    pub max_retries: u32,
    pub backoff_base: Duration,
    pub max_rate_limit_wait: Duration,
}

impl ClientConfig {
    pub fn new(base_url: &str, token: &str) -> Self {
        Self {
            base_url: base_url.trim_end_matches('/').to_string(),
            token: token.to_string(),
            rate_per_minute: 100,
            max_retries: 4,
            backoff_base: Duration::from_millis(500),
            max_rate_limit_wait: Duration::from_secs(300),
        }
    }
}

pub struct Client {
    http: reqwest::Client,
    config: ClientConfig,
    sleeper: Sleeper,
    clock: Clock,
    last_request: Mutex<Option<Instant>>,
}

impl Client {
    pub fn new(config: ClientConfig) -> Result<Self, reqwest::Error> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(60))
            .build()?;
        let sleeper: Sleeper = Arc::new(|duration| Box::pin(tokio::time::sleep(duration)));
        let clock: Clock = Arc::new(|| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |elapsed| elapsed.as_millis() as i64)
        });
        Ok(Self {
            http,
            config,
            sleeper,
            clock,
            last_request: Mutex::new(None),
        })
    }

    pub fn with_sleeper(mut self, sleeper: Sleeper) -> Self {
        self.sleeper = sleeper;
        self
    }

    pub fn with_clock(mut self, clock: Clock) -> Self {
        self.clock = clock;
        self
    }

    /// GET `path` (starting with `/v2/...`) with query parameters, returning the JSON body.
    pub async fn get(&self, path: &str, query: &[(&str, String)]) -> Result<Value, ApiError> {
        let url = format!("{}{}", self.config.base_url, path);
        let mut retries = 0;
        let mut rate_waits = 0;
        loop {
            self.throttle().await;
            let sent = self
                .http
                .get(&url)
                .header("Authorization", &self.config.token)
                .query(query)
                .send()
                .await;
            let response = match sent {
                Ok(response) => response,
                Err(error) => {
                    if retries >= self.config.max_retries {
                        return Err(ApiError::Transport {
                            url,
                            message: error.to_string(),
                        });
                    }
                    self.back_off(&mut retries, &url, &error.to_string()).await;
                    continue;
                }
            };
            let status = response.status();
            if status == StatusCode::TOO_MANY_REQUESTS && rate_waits < RATE_LIMIT_WAITS {
                rate_waits += 1;
                let wait = self.rate_limit_wait(&response);
                tracing::warn!(%url, ?wait, "rate limited, waiting for reset");
                (self.sleeper)(wait).await;
                continue;
            }
            if status.is_server_error() && retries < self.config.max_retries {
                self.back_off(&mut retries, &url, status.as_str()).await;
                continue;
            }
            if !status.is_success() {
                return Err(ApiError::Status {
                    status: status.as_u16(),
                    url,
                    body: response.text().await.unwrap_or_default(),
                });
            }
            return response.json().await.map_err(|error| ApiError::Json {
                url,
                message: error.to_string(),
            });
        }
    }

    async fn back_off(&self, retries: &mut u32, url: &str, reason: &str) {
        let wait = self.config.backoff_base * 2u32.pow(*retries);
        *retries += 1;
        tracing::warn!(%url, reason, attempt = *retries, ?wait, "retrying");
        (self.sleeper)(wait).await;
    }

    fn rate_limit_wait(&self, response: &reqwest::Response) -> Duration {
        let reset_seconds = response
            .headers()
            .get("X-RateLimit-Reset")
            .and_then(|value| value.to_str().ok())
            .and_then(|text| text.trim().parse::<f64>().ok());
        let wait = match reset_seconds {
            Some(reset) => {
                let millis = (reset * 1000.0) as i64 - (self.clock)();
                Duration::from_millis(millis.max(0) as u64)
            }
            None => DEFAULT_RATE_LIMIT_WAIT,
        };
        wait.min(self.config.max_rate_limit_wait)
    }

    async fn throttle(&self) {
        if self.config.rate_per_minute == 0 {
            return;
        }
        let interval = Duration::from_millis(60_000 / u64::from(self.config.rate_per_minute));
        let wait = {
            let last = self.last_request.lock().expect("throttle lock");
            last.map(|at| interval.saturating_sub(at.elapsed()))
                .filter(|wait| !wait.is_zero())
        };
        if let Some(wait) = wait {
            (self.sleeper)(wait).await;
        }
        *self.last_request.lock().expect("throttle lock") = Some(Instant::now());
    }
}
