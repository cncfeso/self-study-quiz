use crate::common::*;
use crate::{accounts, ai, archives, banks, imports, network, study};
use axum::{
    body::{to_bytes, Body},
    extract::{ConnectInfo, DefaultBodyLimit, FromRequest, Multipart, Request, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json, Router,
};
use parking_lot::Mutex;
use std::{
    env,
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::Notify;
use tokio_util::io::ReaderStream;

type RateLimits = HashMap<(IpAddr, &'static str), (Instant, u32)>;
pub struct Engine {
    store: Arc<Mutex<Store>>,
    dist: PathBuf,
    key: Option<String>,
    instance: String,
    limits: Mutex<RateLimits>,
    pub lan: network::Network,
    timer: Notify,
    queue: Arc<Notify>,
    archive: Mutex<()>,
}
#[derive(Clone)]
struct Endpoint {
    app: Arc<Engine>,
    tls: bool,
}
pub fn router(app: Arc<Engine>, tls: bool) -> Router {
    Router::new()
        .fallback(handle)
        .layer(DefaultBodyLimit::max(201 * MB))
        .with_state(Endpoint { app, tls })
}
fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find_map(|(k, v)| (k == name).then_some(v))
        .unwrap_or("")
}
fn h<'a>(headers: &'a HeaderMap, k: &str) -> &'a str {
    headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or("")
}
fn validate(req: &Request, addr: SocketAddr, ep: &Endpoint) -> Result<()> {
    let path = req.uri().path();
    let headers = req.headers();
    if !ep.tls
        && path != "/api/health"
        && ep
            .app
            .key
            .as_ref()
            .is_some_and(|k| cookie(headers, "quiz_device") != k)
    {
        return reject(403, "请从自主刷题应用打开");
    }
    let host = h(headers, "host");
    let authority = host
        .parse::<axum::http::uri::Authority>()
        .map_err(|_| Error::Public(403, "不允许的访问地址".into()))?;
    let plain = authority.host();
    if host.contains('@')
        || !(matches!(plain, "127.0.0.1" | "localhost" | "[::1]" | "::1")
            || ep.tls && ep.app.lan.ip().as_deref() == Some(plain))
    {
        return reject(403, "不允许的访问地址");
    }
    if !matches!(req.method().as_str(), "GET" | "HEAD" | "OPTIONS") {
        if h(headers, "x-quiz-request") != "1" {
            return reject(403, "缺少请求校验标记");
        }
        let scheme = if ep.tls { "https" } else { "http" };
        if headers.contains_key(header::ORIGIN)
            && h(headers, "origin") != format!("{scheme}://{host}")
        {
            return reject(403, "请求来源不匹配");
        }
    }
    if path.starts_with("/api/") && path != "/api/health" {
        let (bucket, max) = match path {
            "/api/v1/setup" => ("setup", 5),
            "/api/v1/login" => ("login", 10),
            "/api/v1/register" => ("register", 10),
            "/api/v1/ai/test" => ("test", 6),
            "/api/v1/ai/explain" => ("explain", 12),
            _ => ("all", 300),
        };
        let mut limits = ep.app.limits.lock();
        if limits.len() > 2048 {
            limits.retain(|_, (t, _)| t.elapsed() < Duration::from_secs(60))
        }
        let entry = limits
            .entry((addr.ip(), bucket))
            .or_insert((Instant::now(), 0));
        if entry.0.elapsed() >= Duration::from_secs(60) {
            *entry = (Instant::now(), 0)
        }
        entry.1 = entry.1.saturating_add(1);
        if entry.1 > max {
            return reject(429, "操作过于频繁，请稍后再试");
        }
    }
    Ok(())
}
fn static_asset(dist: &Path, path: &str) -> Result<Reply> {
    if let Some(file) = path.strip_prefix("/pdf-cmaps/") {
        if !re!(r"^[a-zA-Z0-9_-]+\.bcmap$").is_match(file) {
            return Err(missing("字符表不存在"));
        }
    }
    let name = path.strip_prefix('/').unwrap_or("");
    if name.starts_with('/')
        || name
            .split('/')
            .any(|part| part.starts_with('.') || part.contains(['\\', ':', '%']))
    {
        return Err(missing("资源不存在"));
    }
    let mut file = dist.join(name);
    if !file.is_file() {
        if path.starts_with("/assets/") || path.starts_with("/pdf-cmaps/") || name.contains('.') {
            return Err(missing("资源不存在"));
        }
        file = dist.join("index.html");
    }
    let mime = mime_guess::from_path(&file).first_or_octet_stream();
    Ok(Reply::File(file, mime.to_string(), None))
}
async fn body(req: Request, limit: usize) -> Result<(V, Option<Upload>)> {
    if h(req.headers(), "content-type").starts_with("multipart/form-data") {
        let mut parts = Multipart::from_request(req, &())
            .await
            .map_err(|_| bad("文件上传格式错误"))?;
        let mut upload = None;
        let mut count = 0;
        while let Some(mut field) = parts
            .next_field()
            .await
            .map_err(|_| bad("无法读取上传文件"))?
        {
            count += 1;
            if count > 5 {
                return fail("上传项目过多");
            }
            let Some(name) = field.file_name().map(str::to_owned) else {
                continue;
            };
            if upload.is_some() {
                return fail("每次只能上传一个文件");
            }
            let mut bytes = Vec::new();
            while let Some(chunk) = field
                .chunk()
                .await
                .map_err(|_| bad("上传文件过大或不完整"))?
            {
                if bytes.len() + chunk.len() > limit {
                    return reject(413, format!("文件超过{}MB限制", limit / MB));
                }
                bytes.extend_from_slice(&chunk);
            }
            upload = Some(Upload { name, bytes });
        }
        return Ok((V::Null, upload));
    }
    let bytes = to_bytes(req.into_body(), 2 * MB)
        .await
        .map_err(|_| Error::Public(413, "请求过大".into()))?;
    if bytes.is_empty() {
        return Ok((V::Null, None));
    }
    Ok((
        serde_json::from_slice(&bytes).map_err(|_| bad("请求内容格式不正确"))?,
        None,
    ))
}
fn dispatch(app: &Arc<Engine>, db: &Store, c: &Call) -> Result<Reply> {
    match c.path {
        ["me" | "setup" | "login" | "logout" | "register" | "members" | "invites", ..]
        | ["admin", "users", ..] => accounts::route(db, c),
        ["admin", "backups" | "restore", ..]
        | ["export" | "restore", "personal"]
        | ["banks", _, "export"]
        | ["banks", "restore"] => archives::route(db, c),
        ["system", ..] => network::route(app, db, c),
        ["ai", ..] | ["questions", _, "ai-explanations", ..] => ai::route(db, c),
        ["imports" | "candidates" | "files", ..] => imports::route(db, c),
        ["practices" | "exams" | "reviews" | "stats" | "templates" | "unanswered", ..]
        | ["questions", _, "consolidate"] => Ok(study::route(db, c)?.into()),
        ["banks" | "questions" | "feedback", ..] => Ok(banks::route(db, c)?.into()),
        _ => Err(missing("接口不存在")),
    }
}

async fn request(req: Request, addr: SocketAddr, ep: Endpoint) -> Result<Reply> {
    validate(&req, addr, &ep)?;
    let app = ep.app;
    let path = req.uri().path().to_owned();
    let method = req.method().as_str().to_owned();
    if !path.starts_with("/api/") {
        if !matches!(method.as_str(), "GET" | "HEAD") {
            return Err(missing("接口不存在"));
        }
        return static_asset(&app.dist, &path);
    }
    let query: V = url::form_urlencoded::parse(req.uri().query().unwrap_or("").as_bytes())
        .into_owned()
        .map(|(k, v)| (k, json!(v)))
        .collect::<serde_json::Map<_, _>>()
        .into();
    let token = cookie(req.headers(), "quiz_session").to_owned();
    let limit = if path == "/api/v1/admin/restore" {
        200 * MB
    } else if path == "/api/v1/banks/restore" {
        100 * MB
    } else {
        20 * MB
    };
    let (payload, upload) = body(req, limit).await?;
    tokio::task::spawn_blocking(move||{
        let _archive=if method=="POST" && matches!(path.as_str(),"/api/v1/admin/restore"|"/api/v1/admin/backups"){
            Some(app.archive.try_lock().ok_or_else(||Error::Public(409,"请等待上一次备份或恢复完成".into()))?)
        }else{None};
        let db=app.store.lock();
        if path=="/api/health" && matches!(method.as_str(),"GET"|"HEAD"){
            return Ok(Reply::Json(json!({"app":"quiz-site","version":env!("CARGO_PKG_VERSION"),"instance":app.instance,"setup":!db.has_users()?})))
        }
        let Some(suffix)=path.strip_prefix("/api/v1/")else{return Err(missing("接口不存在"))};
        let decoded=suffix.split('/').map(|s|percent_encoding::percent_decode_str(s).decode_utf8().map_err(|_|bad("地址格式错误"))).collect::<Result<Vec<_>>>()?;
        let parts=decoded.iter().map(|s|s.as_ref()).collect::<Vec<&str>>();
        let native=!ep.tls&&app.key.is_some();
        if db.next_deadline()?.is_some_and(|t|t<=db.now()){study::expire(&db)?;}
        let user=accounts::identity(&db,native,&token)?;
        let call=Call{method:if method=="HEAD"{"GET"}else{&method},path:&parts,body:&payload,query:&query,user:&user,session:&token,native,local:addr.ip().is_loopback()&&!ep.tls,tls:ep.tls,upload:upload.as_ref()};
        let reply=dispatch(&app,&db,&call)?;
        let restored=parts==["admin","restore"];
        if restored{app.lan.stop();}
        if restored||matches!(parts.as_slice(),["imports"]|["imports",_,"retry"]){app.queue.notify_one();}
        if restored||method=="POST"&&matches!(parts.as_slice(),["exams"]|["exams",_,"submit"]){app.timer.notify_one();}
        drop(db);
        if let Reply::Model(task)=reply{
            let result=task.send()?;
            return Ok(Reply::Json(task.finish(&app.store.lock(),result)?))
        }
        Ok(reply)
    }).await.map_err(|_|Error::Internal("request worker"))?
}
async fn response(reply: Reply) -> Result<Response> {
    let (body, mime, disposition) = match reply {
        Reply::Json(data) => return Ok(Json(data).into_response()),
        Reply::Cookie(data, cookie) => {
            let mut r = Json(data).into_response();
            r.headers_mut().insert(
                header::SET_COOKIE,
                HeaderValue::from_str(&cookie).map_err(|_| bad("会话格式错误"))?,
            );
            return Ok(r);
        }
        Reply::File(path, mime, disposition) => {
            let f = tokio::fs::File::open(path)
                .await
                .map_err(|_| missing("文件不存在"))?;
            let len = f.metadata().await?.len();
            let mut r = Body::from_stream(ReaderStream::new(f)).into_response();
            r.headers_mut().insert(header::CONTENT_LENGTH, len.into());
            (r, mime, disposition)
        }
        Reply::Blob(bytes, mime, name) => (
            Body::from(bytes).into_response(),
            mime,
            Some(format!("attachment; filename=\"{name}\"")),
        ),
        Reply::Model(_) => return Err(Error::Internal("unhandled model response")),
    };
    let mut r = body;
    r.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&mime).map_err(|_| bad("文件类型错误"))?,
    );
    if let Some(value) = disposition {
        r.headers_mut().insert(
            header::CONTENT_DISPOSITION,
            HeaderValue::from_str(&value).map_err(|_| bad("文件名称错误"))?,
        );
    }
    Ok(r)
}
async fn handle(
    State(ep): State<Endpoint>,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    let cached =
        req.uri().path().starts_with("/assets/") || req.uri().path().starts_with("/pdf-cmaps/");
    let result = async { response(request(req, remote, ep).await?).await }.await;
    let mut out = match result {
        Ok(r) => r,
        Err(e) => {
            if e.status() >= 500 {
                eprintln!("本机服务操作失败 ({})", e.status())
            }
            (
                StatusCode::from_u16(e.status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
                Json(json!({"error":e.message()})),
            )
                .into_response()
        }
    };
    let cache = if cached && out.status().is_success() {
        "private, max-age=86400"
    } else {
        "no-store"
    };
    for (k,v) in [
        ("x-content-type-options","nosniff"),("referrer-policy","same-origin"),("x-frame-options","SAMEORIGIN"),
        ("cache-control",cache),
        ("content-security-policy","default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'")
    ]{out.headers_mut().insert(k,HeaderValue::from_static(v));}
    out
}

async fn deadlines(app: Arc<Engine>) {
    loop {
        let state = app.clone();
        let next = tokio::task::spawn_blocking(move || -> Result<Option<i64>> {
            let db = state.store.lock();
            study::expire(&db)?;
            Ok(db.next_deadline()?.map(|d| d.saturating_sub(db.now())))
        })
        .await;
        match next {
            Ok(Ok(None)) => app.timer.notified().await,
            due => {
                let ms = match due {
                    Ok(Ok(Some(d))) => d.clamp(50, 60000) as u64,
                    _ => 5000,
                };
                tokio::select! {_=app.timer.notified()=>{},_=tokio::time::sleep(Duration::from_millis(ms))=>{}}
            }
        }
    }
}
struct Config {
    root: PathBuf,
    dir: PathBuf,
    library: PathBuf,
    native: bool,
    desktop: bool,
    port: u16,
    lan_port: u16,
}
async fn serve(config: Config) -> Result<()> {
    let store = Store::open(&config.dir)?;
    if config.native {
        accounts::initialize(&store)?;
    }
    imports::resume(&store)?;
    study::expire(&store)?;
    let key = config.native.then(|| hex::encode(bytes::<32>()));
    let ready = store.dir.join(".private/native.json");
    let preferred = store.dir.join(".private/port");
    let mut port = config.port;
    if config.native && port == 0 {
        port = fs::read_to_string(&preferred)
            .ok()
            .and_then(|s| s.trim().parse().ok())
            .filter(|n| *n >= 1024)
            .unwrap_or(0);
    }
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
        Ok(l) => l,
        Err(e) if config.port == 0 && e.kind() == std::io::ErrorKind::AddrInUse => {
            tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?
        }
        Err(e) => return Err(e.into()),
    };
    let port = listener.local_addr()?.port();
    let identity = hash(store.dir.to_string_lossy().to_lowercase());
    let saved = store.get("settings", "network")?;
    let app = Arc::new(Engine {
        store: Arc::new(Mutex::new(store)),
        dist: config.root.join("dist"),
        key,
        instance: identity,
        limits: Mutex::new(HashMap::new()),
        lan: network::Network::new(config.lan_port),
        timer: Notify::new(),
        queue: Arc::new(Notify::new()),
        archive: Mutex::new(()),
    });
    if let Some(ref key) = app.key {
        private_write(&preferred, port.to_string().as_bytes())?;
        let temp = ready.with_extension("tmp");
        private_write(&temp, &serde_json::to_vec(&json!({"port":port,"key":key}))?)?;
        fs::rename(temp, &ready)?;
    }
    if saved.yes("enabled") {
        let a = app.clone();
        tokio::task::spawn_blocking(move || {
            let db = a.store.lock();
            if a.lan.configure(&a, &db, &saved).is_err() {
                eprintln!("局域网地址已变化，请在本机设置页重新开启。")
            }
        });
    }
    tokio::spawn(imports::worker(
        app.store.clone(),
        app.queue.clone(),
        config.library,
    ));
    tokio::spawn(deadlines(app.clone()));
    println!("自主刷题已启动：http://127.0.0.1:{port}");
    let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
    if config.desktop {
        std::thread::spawn(move || {
            for line in std::io::stdin().lines().map_while(std::result::Result::ok) {
                if line.trim() == "quiz:shutdown" {
                    break;
                }
            }
            let _ = stop_tx.send(());
        });
    } else {
        #[cfg(not(target_os = "android"))]
        tokio::spawn(async move {
            let _ = tokio::signal::ctrl_c().await;
            let _ = stop_tx.send(());
        });
        #[cfg(target_os = "android")]
        tokio::spawn(async move {
            let _tx = stop_tx;
            std::future::pending::<()>().await;
        });
    }
    let result = axum::serve(
        listener,
        router(app.clone(), false).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        let _ = stop_rx.await;
    })
    .await;
    app.lan.stop();
    if config.native {
        let _ = fs::remove_file(ready);
    }
    result?;
    Ok(())
}
fn install_tls() {
    // Use the provider shared by reqwest and rcgen on all supported targets,
    // including Android ARMv7. The rustls feature set contains only ring.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
}
fn execute(config: Config) -> Result<()> {
    install_tls();
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(3)
        .thread_stack_size(4 * 1024 * 1024)
        .enable_all()
        .build()?;
    let result = runtime.block_on(serve(config));
    runtime.shutdown_timeout(Duration::from_secs(2));
    result
}
pub fn run() -> Result<()> {
    let root = env::current_dir()?;
    let dir = env::var_os("QUIZ_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| root.join("data"));
    let library = env::var_os("QUIZ_PDFIUM")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            root.join(if cfg!(windows) {
                "pdfium.dll"
            } else {
                "libpdfium.dylib"
            })
        });
    let port = |name: &str, default| {
        env::var(name)
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(default)
    };
    execute(Config {
        root,
        dir,
        library,
        native: env::var("QUIZ_NATIVE").as_deref() == Ok("1"),
        desktop: env::var("QUIZ_DESKTOP").as_deref() == Ok("1"),
        port: port("QUIZ_PORT", 3210),
        lan_port: port("QUIZ_LAN_PORT", 3443),
    })
}

#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_com_cncfeso_selfstudyquiz_LearningHost_run(
    mut env: jni::JNIEnv,
    _class: jni::objects::JClass,
    root: jni::objects::JString,
    data: jni::objects::JString,
    _cache: jni::objects::JString,
) -> jni::sys::jint {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<()> {
        let root: String = env
            .get_string(&root)
            .map_err(|_| bad("资源目录无效"))?
            .into();
        let dir: String = env
            .get_string(&data)
            .map_err(|_| bad("数据目录无效"))?
            .into();
        execute(Config {
            root: root.into(),
            dir: dir.into(),
            library: "libpdfium.so".into(),
            native: true,
            desktop: false,
            port: 0,
            lan_port: 3443,
        })
    }));
    if matches!(result, Ok(Ok(()))) {
        0
    } else {
        -1
    }
}

#[cfg(test)]
#[path = "transport_tests.rs"]
mod tests;
