//! The exercise drawings, served by Block itself. Each known picture is fetched from its maker once,
//! kept beside the database, recoloured there for the dark theme and served with long caching. Only
//! the ids in `web/src/lib/drawingFiles.json` exist; no request names an address.

use std::collections::HashMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use axum::extract::Path as Address;
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Router};
use image::{ImageFormat, Rgba, Rgba32FImage, RgbaImage, imageops};
use sqlx::SqlitePool;
use tokio::sync::Semaphore;
use tokio::task::{JoinSet, spawn_blocking};

mod recolour;

pub use recolour::{Crop, recolour, recolour_within};

const MAKER: &str = "https://cdn.shopify.com/s/files/1/0269/5551/3900/files/";
/// Raised when the recolouring changes: it is part of the address, so nothing old stays cached.
pub const MADE: &str = "1";
/// The six accents of `web/src/lib/accent.ts`.
pub const ACCENTS: [(&str, &str); 6] = [
    ("blue", "#3b6fe0"),
    ("violet", "#7c5cdb"),
    ("teal", "#0f8577"),
    ("rose", "#c9447a"),
    ("orange", "#b85c1e"),
    ("graphite", "#5f6672"),
];
/// Sizes by name and the longest side in pixels: lists, cards, the exercise page.
pub const SIZES: [(&str, u32); 3] = [("s", 240), ("m", 480), ("l", 800)];
/// Pictures fetched from the maker at the same time.
const AT_ONCE: usize = 4;
const LARGEST: usize = 4 * 1024 * 1024;

/// Id to file name at the maker's: the id is the name without its ending.
static FILES: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
    let files: Vec<String> = serde_json::from_str(include_str!("../web/src/lib/drawingFiles.json"))
        .expect("drawingFiles.json is a list of names");
    files
        .into_iter()
        .map(|file| {
            (
                file.split(".png").next().unwrap_or_default().to_owned(),
                file,
            )
        })
        .collect()
});

#[derive(Debug, thiserror::Error)]
pub enum DrawingError {
    #[error("no such picture")]
    Unknown,
    #[error("the picture could not be fetched: {0}")]
    Offline(String),
    #[error("the picture could not be made: {0}")]
    Broken(String),
}

impl IntoResponse for DrawingError {
    fn into_response(self) -> Response {
        let status = match self {
            Self::Unknown => StatusCode::NOT_FOUND,
            Self::Offline(_) => StatusCode::SERVICE_UNAVAILABLE,
            Self::Broken(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        if status != StatusCode::NOT_FOUND {
            tracing::warn!("{self}");
        }
        let body = axum::Json(serde_json::json!({"error": self.to_string()}));
        (status, [(header::CACHE_CONTROL, "no-store")], body).into_response()
    }
}

fn broken(error: impl std::fmt::Display) -> DrawingError {
    DrawingError::Broken(error.to_string())
}

/// The pictures kept in one folder.
pub struct Drawings {
    dir: PathBuf,
    maker: String,
    client: reqwest::Client,
    /// One maker of a picture at a time, so it is fetched once.
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    fetches: Semaphore,
    renders: Semaphore,
}

impl Drawings {
    pub fn new(dir: PathBuf, maker: impl Into<String>) -> Arc<Self> {
        let cores = std::thread::available_parallelism().map_or(2, |n| n.get());
        Arc::new(Self {
            dir,
            maker: maker.into(),
            client: reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(5))
                .timeout(Duration::from_secs(20))
                .build()
                .unwrap_or_default(),
            locks: Mutex::default(),
            fetches: Semaphore::new(AT_ONCE),
            renders: Semaphore::new(cores),
        })
    }

    /// The folder `drawings` beside the database.
    pub fn beside(database: &Path) -> Arc<Self> {
        Self::new(database.with_file_name("drawings"), MAKER)
    }

    fn made(&self, accent: &str, size: &str, id: &str) -> PathBuf {
        self.dir
            .join(MADE)
            .join(accent)
            .join(size)
            .join(format!("{id}.webp"))
    }

    /// The recoloured file, made first when it is not there yet.
    pub async fn get(&self, accent: &str, size: &str, id: &str) -> Result<Vec<u8>, DrawingError> {
        let colour = ACCENTS.iter().find(|a| a.0 == accent);
        let file = FILES.get(id);
        let (Some(&(_, colour)), Some(file), true) =
            (colour, file, SIZES.iter().any(|s| s.0 == size))
        else {
            return Err(DrawingError::Unknown);
        };
        let wanted = self.made(accent, size, id);
        if let Ok(bytes) = read(wanted.clone()).await {
            return Ok(bytes);
        }
        let lock = self
            .locks
            .lock()
            .map_err(broken)?
            .entry(id.to_owned())
            .or_default()
            .clone();
        let _alone = lock.lock().await;
        if let Ok(bytes) = read(wanted.clone()).await {
            return Ok(bytes);
        }
        let original = self.original(id, file).await?;
        let targets = SIZES.map(|(size, side)| (side, self.made(accent, size, id)));
        let plank = id.starts_with("Plank_");
        let _turn = self.renders.acquire().await.map_err(broken)?;
        spawn_blocking(move || render(&original, colour, plank, &targets))
            .await
            .map_err(broken)??;
        read(wanted).await.map_err(broken)
    }

    async fn original(&self, id: &str, file: &str) -> Result<Vec<u8>, DrawingError> {
        let kept = self.dir.join("original").join(format!("{id}.png"));
        if let Ok(bytes) = read(kept.clone()).await {
            return Ok(bytes);
        }
        let _turn = self.fetches.acquire().await.map_err(broken)?;
        let offline = |e: reqwest::Error| DrawingError::Offline(e.without_url().to_string());
        let response = self
            .client
            .get(format!("{}{file}", self.maker))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(offline)?;
        let bytes = response.bytes().await.map_err(offline)?.to_vec();
        // never keep something that is not the picture, such as a sign-in page of a hotel network
        if bytes.len() > LARGEST || !bytes.starts_with(b"\x89PNG") {
            return Err(DrawingError::Offline("not a picture came back".into()));
        }
        let (path, copy) = (kept, bytes.clone());
        spawn_blocking(move || write(&path, &copy))
            .await
            .map_err(broken)?
            .map_err(broken)?;
        Ok(bytes)
    }
}

async fn read(path: PathBuf) -> std::io::Result<Vec<u8>> {
    spawn_blocking(move || std::fs::read(path))
        .await
        .map_err(std::io::Error::other)?
}

/// Whole or not at all: the server and the warm command may run at the same time.
fn write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let folder = path.parent().unwrap_or(Path::new("."));
    std::fs::create_dir_all(folder)?;
    let part = path.with_extension(format!("part{}", std::process::id()));
    std::fs::write(&part, bytes)?;
    std::fs::rename(part, path)
}

/// Recolours once at full size, crops to the drawing and shrinks it to each size.
fn render(
    original: &[u8],
    accent: &str,
    plank: bool,
    targets: &[(u32, PathBuf)],
) -> Result<(), DrawingError> {
    let mut picture = image::load_from_memory_with_format(original, ImageFormat::Png)
        .map_err(broken)?
        .into_rgba8();
    let (w, h) = (picture.width() as usize, picture.height() as usize);
    // the plank's drawing marks arms and legs as well: only the belly keeps its colour
    let crop = if plank {
        recolour_within(&mut picture, w, h, accent, [0.565, 0.455, 0.665, 0.53])
    } else {
        recolour(&mut picture, w, h, accent)
    };
    let crop = crop.ok_or_else(|| DrawingError::Broken("nothing in the picture".into()))?;
    let cut = imageops::crop_imm(&picture, crop.x, crop.y, crop.width, crop.height).to_image();
    for (side, path) in targets {
        let sized = shrink(&cut, *side);
        let mut file = Cursor::new(Vec::new());
        sized
            .write_to(&mut file, ImageFormat::WebP)
            .map_err(broken)?;
        write(path, &file.into_inner()).map_err(broken)?;
    }
    Ok(())
}

/// Fits the picture in a square of `side`, never enlarging. Colours are weighed by how opaque they
/// are, so what lies under a transparent pixel cannot leave a halo.
fn shrink(picture: &RgbaImage, side: u32) -> RgbaImage {
    let (w, h) = picture.dimensions();
    let longest = w.max(h);
    if longest <= side {
        return picture.clone();
    }
    let scaled = |v: u32| ((v * side + longest / 2) / longest).max(1);
    let weighed = Rgba32FImage::from_fn(w, h, |x, y| {
        let [r, g, b, a] = picture.get_pixel(x, y).0.map(|v| f32::from(v) / 255.0);
        Rgba([r * a, g * a, b * a, a])
    });
    let small = imageops::resize(
        &weighed,
        scaled(w),
        scaled(h),
        imageops::FilterType::CatmullRom,
    );
    RgbaImage::from_fn(small.width(), small.height(), |x, y| {
        let [r, g, b, a] = small.get_pixel(x, y).0;
        let a = a.clamp(0.0, 1.0);
        let byte = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
        if byte(a) == 0 {
            return Rgba([0; 4]);
        }
        Rgba([byte(r / a), byte(g / a), byte(b / a), byte(a)])
    })
}

/// `GET /api/drawings/{version}/{accent}/{size}/{id}`. The pictures are the same for everyone, and
/// an `<img>` cannot send the person header: see `login::drawing_guard`.
pub fn routes<S: Clone + Send + Sync + 'static>(drawings: Arc<Drawings>) -> Router<S> {
    Router::new()
        .route("/api/drawings/{version}/{accent}/{size}/{id}", get(serve))
        .layer(Extension(drawings))
}

async fn serve(
    Extension(drawings): Extension<Arc<Drawings>>,
    Address((version, accent, size, id)): Address<(String, String, String, String)>,
) -> Result<Response, DrawingError> {
    if version != MADE {
        return Err(DrawingError::Unknown);
    }
    let bytes = drawings.get(&accent, &size, &id).await?;
    let headers = [
        (header::CONTENT_TYPE, "image/webp"),
        (
            header::CACHE_CONTROL,
            "private, max-age=31536000, immutable",
        ),
    ];
    Ok((headers, bytes).into_response())
}

/// The accent the owner chose in Settings, else the web app's default.
pub async fn chosen_accent(pool: &SqlitePool) -> String {
    let value: Option<String> = sqlx::query_scalar(
        "SELECT s.value FROM settings s JOIN people p ON p.id = s.person_id
         WHERE p.is_owner = 1 AND s.id = 'accent' AND s.deleted_at IS NULL",
    )
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();
    value
        .and_then(|text| serde_json::from_str::<String>(&text).ok())
        .filter(|accent| ACCENTS.iter().any(|a| a.0 == accent))
        .unwrap_or_else(|| "blue".into())
}

/// Fills the folder with every known picture in one accent; returns how many and what failed.
pub async fn warm(drawings: Arc<Drawings>, accent: &str) -> (usize, Vec<String>) {
    let mut jobs = JoinSet::new();
    for id in FILES.keys() {
        let (drawings, accent, id) = (drawings.clone(), accent.to_owned(), id.clone());
        jobs.spawn(async move {
            let mut result = Ok(Vec::new());
            // one call makes all sizes; the others only check they are there
            for (size, _) in SIZES {
                result = drawings.get(&accent, size, &id).await;
                if result.is_err() {
                    break;
                }
            }
            result.map(|_| ()).map_err(|e| format!("{id}: {e}"))
        });
    }
    let results = jobs.join_all().await;
    let total = results.len();
    let failed: Vec<String> = results.into_iter().filter_map(Result::err).collect();
    (total - failed.len(), failed)
}
