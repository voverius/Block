use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use tower::ServiceExt;

async fn fetch(static_dir: Option<&std::path::Path>, uri: &str) -> (StatusCode, String) {
    let dir = tempfile::tempdir().unwrap();
    let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
    let router = block::server::router(pool, static_dir.map(Into::into));
    let response = router
        .oneshot(Request::get(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8_lossy(&bytes).into_owned())
}

fn site() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("index.html"), "<h1>spa</h1>").unwrap();
    std::fs::write(dir.path().join("app.js"), "console.log(1)").unwrap();
    dir
}

#[tokio::test]
async fn serves_files_and_falls_back_to_index_for_spa_routes() {
    let dir = site();
    let (status, body) = fetch(Some(dir.path()), "/app.js").await;
    assert_eq!((status, body.as_str()), (StatusCode::OK, "console.log(1)"));
    let (status, body) = fetch(Some(dir.path()), "/calendar/2026-12-18").await;
    assert_eq!((status, body.as_str()), (StatusCode::OK, "<h1>spa</h1>"));
    let (status, body) = fetch(Some(dir.path()), "/").await;
    assert_eq!((status, body.as_str()), (StatusCode::OK, "<h1>spa</h1>"));
}

#[tokio::test]
async fn api_still_wins_over_the_fallback() {
    let dir = site();
    let (status, body) = fetch(Some(dir.path()), "/api/health").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains(r#""ok":true"#), "{body}");
}

#[tokio::test]
async fn a_missing_static_dir_serves_no_site() {
    let (status, _) = fetch(None, "/").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let gone = std::path::Path::new("/definitely/not/here");
    let (status, _) = fetch(Some(gone), "/anything").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

async fn cache_control(dir: &std::path::Path, uri: &str) -> Option<String> {
    let db = tempfile::tempdir().unwrap();
    let pool = block::db::open(&db.path().join("block.db")).await.unwrap();
    let response = block::server::router(pool, Some(dir.into()))
        .oneshot(Request::get(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    response
        .headers()
        .get("cache-control")
        .map(|v| v.to_str().unwrap().to_owned())
}

#[tokio::test]
async fn the_shell_and_service_worker_are_never_cached() {
    let dir = site();
    std::fs::write(dir.path().join("sw.js"), "self").unwrap();
    for uri in ["/", "/index.html", "/calendar/2026-12-18", "/sw.js"] {
        assert_eq!(
            cache_control(dir.path(), uri).await.as_deref(),
            Some("no-cache"),
            "{uri}"
        );
    }
}

#[tokio::test]
async fn hashed_assets_are_cached_for_a_year() {
    let dir = site();
    std::fs::create_dir(dir.path().join("assets")).unwrap();
    std::fs::write(dir.path().join("assets/index-abc123.js"), "1").unwrap();
    assert_eq!(
        cache_control(dir.path(), "/assets/index-abc123.js")
            .await
            .as_deref(),
        Some("public, max-age=31536000, immutable")
    );
}

#[tokio::test]
async fn the_sign_in_address_leads_back_into_the_app_only() {
    for (at, to) in [
        ("?at=%23%2Flibrary%2Ftv", "/#/library/tv"),
        ("", "/"),
        ("?at=%2F%2Fevil.example", "/"),
        ("?at=%23%2Fa%0D%0Ab", "/"),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let pool = block::db::open(&dir.path().join("block.db")).await.unwrap();
        let request = Request::get(format!("/api/open{at}")).body(Body::empty());
        let response = block::server::router(pool, None)
            .oneshot(request.unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SEE_OTHER);
        assert_eq!(response.headers()["location"], to);
    }
}
