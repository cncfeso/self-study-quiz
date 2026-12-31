//! Run the real HTTPS listener, authorization middleware and SQLite store on a
//! temporary loopback socket. No network interface is shared outside this host.
use super::*;
use std::net::{Ipv4Addr, TcpListener};

fn start(app: &Arc<Engine>) -> (String, Vec<u8>, V) {
    let db = app.store.lock();
    let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let addr = socket.local_addr().unwrap();
    app.lan
        .listen(app, &db, Ipv4Addr::LOCALHOST, socket)
        .unwrap();
    let cert = fs::read(db.dir.join(".private/server-cert.pem")).unwrap();
    (format!("https://{addr}/api/v1"), cert, app.lan.info())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn lan_tls_certificate_and_identity_are_separate_from_native_login() {
    install_tls();
    let tmp = tempfile::tempdir().unwrap();
    let db = Store::open(tmp.path()).unwrap();
    accounts::initialize(&db).unwrap();
    let invite = uid();
    db.put(
        "invites",
        json!({"id":invite,"owner":"test","expires":db.now()+60_000}),
    )
    .unwrap();
    let app = Arc::new(Engine {
        store: Arc::new(Mutex::new(db)),
        dist: tmp.path().join("dist"),
        key: Some(uid()),
        instance: uid(),
        limits: Mutex::new(HashMap::new()),
        lan: network::Network::new(0),
        timer: Notify::new(),
        queue: Arc::new(Notify::new()),
        archive: Mutex::new(()),
    });
    let cloned = app.clone();
    let (base, cert, status) = tokio::task::spawn_blocking(move || start(&cloned))
        .await
        .unwrap();
    assert!(status.yes("enabled"));
    assert_eq!(status.s("fingerprint").len(), 95);
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(12))
        .add_root_certificate(reqwest::Certificate::from_pem(&cert).unwrap())
        .build()
        .unwrap();
    let r = client
        .get(format!("{base}/me"))
        .header(
            "cookie",
            format!("quiz_device={}", app.key.as_deref().unwrap()),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
    assert!(r.json::<V>().await.unwrap()["user"].is_null());
    let data = json!({"username":"来访成员","password":uid(),"token":invite});
    let invalid = client
        .post(format!("{base}/register"))
        .json(&data)
        .send()
        .await
        .unwrap();
    assert_eq!(invalid.status(), 403);
    let invalid = client
        .post(format!("{base}/register"))
        .header("x-quiz-request", "1")
        .header("origin", "https://example.invalid")
        .json(&data)
        .send()
        .await
        .unwrap();
    assert_eq!(invalid.status(), 403);
    let registered = client
        .post(format!("{base}/register"))
        .header("x-quiz-request", "1")
        .json(&data)
        .send()
        .await
        .unwrap();
    assert_eq!(registered.status(), 200);
    let cookie = registered.headers()["set-cookie"].to_str().unwrap();
    assert!(cookie.contains("HttpOnly") && cookie.contains("Secure"));
    let session = cookie.split(';').next().unwrap().to_owned();
    assert_eq!(
        registered.json::<V>().await.unwrap()["user"]["role"],
        "member"
    );
    let account = client
        .get(format!("{base}/me"))
        .header("cookie", &session)
        .send()
        .await
        .unwrap()
        .json::<V>()
        .await
        .unwrap();
    assert_eq!(account["user"]["username"], "来访成员");
    let denied = client
        .get(format!("{base}/admin/users"))
        .header("cookie", &session)
        .send()
        .await
        .unwrap();
    assert_eq!(denied.status(), 403);
    app.lan.stop();
    assert!(!app.lan.info().yes("enabled"));
    let cloned = app.clone();
    let (_, second, again) = tokio::task::spawn_blocking(move || start(&cloned))
        .await
        .unwrap();
    assert_eq!(cert, second);
    assert_eq!(status["fingerprint"], again["fingerprint"]);
    app.lan.stop();
}

#[test]
fn spa_fallback_is_limited_to_relative_application_routes() {
    let tmp = tempfile::tempdir().unwrap();
    fs::write(tmp.path().join("index.html"), "app").unwrap();
    assert!(matches!(
        static_asset(tmp.path(), "/records"),
        Ok(Reply::File(..))
    ));
    assert!(static_asset(tmp.path(), "//outside").is_err());
    assert!(static_asset(tmp.path(), "/pdf-cmaps/unknown.bcmap").is_err());
    assert!(static_asset(tmp.path(), "/assets/missing.wasm").is_err());
}
