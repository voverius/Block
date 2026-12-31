//! The drawing route: only known pictures, fetched once, recoloured and kept.

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use block::drawings::{self, Drawings, recolour};
use http_body_util::BodyExt;
use tower::ServiceExt;
use wiremock::matchers::method;
use wiremock::{Mock, MockServer, ResponseTemplate};

const ID: &str = "Pull-Up";

/// A square of the muscle colour on a clear ground.
fn original() -> Vec<u8> {
    let picture = image::RgbaImage::from_fn(600, 600, |x, y| {
        if (100..500).contains(&x) && (100..300).contains(&y) {
            image::Rgba([237, 86, 111, 255])
        } else {
            image::Rgba([255, 255, 255, 0])
        }
    });
    let mut file = std::io::Cursor::new(Vec::new());
    picture
        .write_to(&mut file, image::ImageFormat::Png)
        .unwrap();
    file.into_inner()
}

async fn maker(times: u64) -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(original()))
        .expect(times)
        .mount(&server)
        .await;
    server
}

fn app(store: Arc<Drawings>) -> Router {
    drawings::routes(store)
}

async fn ask(app: Router, path: &str) -> (StatusCode, String, Vec<u8>) {
    let request = Request::get(path).body(Body::empty()).unwrap();
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let cache = response.headers()[header::CACHE_CONTROL]
        .to_str()
        .unwrap()
        .to_owned();
    let body = response.into_body().collect().await.unwrap().to_bytes();
    (status, cache, body.to_vec())
}

#[tokio::test]
async fn anything_not_in_the_list_is_refused_without_fetching() {
    let dir = tempfile::tempdir().unwrap();
    let server = maker(0).await;
    let store = Drawings::new(dir.path().into(), format!("{}/", server.uri()));
    for path in [
        "/api/drawings/1/violet/m/nothing",
        "/api/drawings/1/violet/m/https%3A%2F%2Fexample.org%2Fa.png",
        "/api/drawings/1/violet/m/..%2F..%2Fblock.db",
        "/api/drawings/1/mauve/m/Pull-Up",
        "/api/drawings/1/violet/xl/Pull-Up",
        "/api/drawings/0/violet/m/Pull-Up",
    ] {
        let (status, cache, _) = ask(app(store.clone()), path).await;
        assert_eq!(
            (status, cache.as_str()),
            (StatusCode::NOT_FOUND, "no-store"),
            "{path}"
        );
    }
}

#[tokio::test]
async fn a_known_one_is_fetched_once_and_served_recoloured_for_good() {
    let dir = tempfile::tempdir().unwrap();
    let server = maker(1).await;
    let store = Drawings::new(dir.path().into(), format!("{}/", server.uri()));
    let path = format!("/api/drawings/1/violet/m/{ID}");
    let (both, other) = tokio::join!(
        ask(app(store.clone()), &path),
        ask(app(store.clone()), &path)
    );
    assert_eq!(both.0, StatusCode::OK);
    assert_eq!(both.2, other.2);
    assert!(both.1.contains("immutable"), "{}", both.1);
    let picture = image::load_from_memory(&both.2).unwrap().into_rgba8();
    assert_eq!(picture.dimensions(), (400, 200));
    assert_eq!(picture.get_pixel(200, 100).0, [124, 92, 219, 255]);
    let small = store.get("violet", "s", ID).await.unwrap();
    let small = image::load_from_memory(&small).unwrap().into_rgba8();
    assert_eq!(small.dimensions(), (240, 120));
    store.get("teal", "s", ID).await.unwrap();
}

#[tokio::test]
async fn without_the_maker_it_says_so_and_tries_again_later() {
    let dir = tempfile::tempdir().unwrap();
    let store = Drawings::new(dir.path().into(), "http://127.0.0.1:1/");
    let path = format!("/api/drawings/1/violet/s/{ID}");
    let (status, cache, body) = ask(app(store), &path).await;
    assert_eq!(
        (status, cache.as_str()),
        (StatusCode::SERVICE_UNAVAILABLE, "no-store")
    );
    assert!(
        String::from_utf8(body)
            .unwrap()
            .contains("could not be fetched")
    );
    let server = maker(1).await;
    let online = Drawings::new(dir.path().into(), format!("{}/", server.uri()));
    assert_eq!(ask(app(online), &path).await.0, StatusCode::OK);
}

#[tokio::test]
async fn the_accents_are_the_web_apps() {
    let web = include_str!("../web/src/lib/accent.ts").to_lowercase();
    for (id, swatch) in drawings::ACCENTS {
        let line = format!("{{ id: '{id}', label: '{id}', swatch: '{swatch}' }}");
        assert!(web.contains(&line), "{line}");
    }
}

/// Vertical 9 px wide bands, so each colour has flat pixels.
fn bands(colours: &[[u8; 4]], accent: &str) -> (Option<drawings::Crop>, Vec<[u8; 4]>) {
    let (w, h) = (colours.len() * 9, 9);
    let mut data: Vec<u8> = (0..w * h).flat_map(|i| colours[i % w / 9]).collect();
    let crop = recolour(&mut data, w, h, accent);
    let middle = (0..colours.len())
        .map(|band| {
            let q = (4 * w + band * 9 + 4) * 4;
            data[q..q + 4].try_into().unwrap()
        })
        .collect();
    (crop, middle)
}

#[test]
fn recolouring_matches_what_the_browser_did() {
    let clear = [0, 0, 0, 0];
    let solid = |r, g, b| [r, g, b, 255];
    let (_, all) = bands(
        &[
            clear,
            solid(15, 16, 48),
            solid(255, 255, 255),
            solid(15, 39, 82),
            solid(204, 204, 204),
            solid(237, 86, 111),
            solid(177, 177, 177),
            solid(0, 0, 0),
        ],
        "#7c5cdb",
    );
    assert_eq!(all[0][3], 0);
    assert_eq!(all[1], solid(198, 198, 204));
    assert_eq!(all[2], solid(38, 38, 42));
    assert_eq!(all[3], solid(87, 87, 95));
    assert_eq!(all[4], solid(91, 91, 98));
    assert_eq!(all[5], solid(124, 92, 219));
    assert_eq!(all[6], solid(91, 91, 98));
    assert_eq!(all[7], solid(71, 71, 77));

    let (shadow, rim) = ([0, 0, 0, 26], [20, 20, 49, 26]);
    let (crop, middle) = bands(&[shadow, rim, solid(255, 255, 255), shadow], "#7c5cdb");
    assert_eq!((middle[0][3], middle[1][3]), (0, 0));
    let crop = crop.unwrap();
    assert_eq!((crop.x, crop.width, crop.height), (18, 9, 9));
    assert_eq!(bands(&[clear], "#7c5cdb").0, None);

    // a thin black stroke stays light
    let mut data = vec![255u8; 40 * 40 * 4];
    for y in 0..40 {
        data[(y * 40 + 20) * 4..][..3].copy_from_slice(&[0, 0, 0]);
    }
    recolour(&mut data, 40, 40, "#7c5cdb");
    assert!(data[(20 * 40 + 20) * 4] > 150);
}
