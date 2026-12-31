//! Optional LAN listener. It never receives a native device identity.
use crate::common::*;
use axum_server::{tls_rustls::RustlsConfig, Handle};
use parking_lot::Mutex;
use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener},
    sync::Arc,
};
use x509_parser::{extensions::GeneralName, pem::parse_x509_pem};

struct Active {
    ip: Ipv4Addr,
    fingerprint: String,
    handle: Handle<SocketAddr>,
}
pub struct Network {
    port: u16,
    active: Mutex<Option<Active>>,
}
fn interfaces() -> Vec<V> {
    let mut rows = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.ip() {
            IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_unspecified() => {
                let wired = re!(r"(?i)WLAN|Ethernet|以太网|Wi-Fi|^en\d+$").is_match(&i.name);
                Some((
                    u8::from(wired) * 4 + u8::from(ip.is_private()) * 2,
                    json!({"name":i.name,"ip":ip.to_string()}),
                ))
            }
            _ => None,
        })
        .collect::<Vec<_>>();
    rows.sort_by_key(|(rank, _)| std::cmp::Reverse(*rank));
    rows.into_iter().map(|(_, v)| v).collect()
}
fn fingerprint(der: &[u8]) -> String {
    hash(der)
        .as_bytes()
        .chunks(2)
        .map(|v| String::from_utf8_lossy(v).to_ascii_uppercase())
        .collect::<Vec<_>>()
        .join(":")
}
fn existing(cert: &[u8], ip: Ipv4Addr) -> Option<String> {
    let (_, pem) = parse_x509_pem(cert).ok()?;
    let x = pem.parse_x509().ok()?;
    if x.validity().not_after.timestamp() < now() / 1000 + 86400 {
        return None;
    }
    let san = x.subject_alternative_name().ok()??;
    if !san
        .value
        .general_names
        .iter()
        .any(|n| matches!(n,GeneralName::IPAddress(bytes) if *bytes==ip.octets()))
    {
        return None;
    }
    Some(fingerprint(&pem.contents))
}
fn tls(root: &Path, ip: Ipv4Addr) -> Result<(RustlsConfig, String)> {
    let cert_file = root.join(".private/server-cert.pem");
    let key_file = root.join(".private/server-key.pem");
    let rt = tokio::runtime::Handle::current();
    if let (Ok(cert), Ok(key)) = (fs::read(&cert_file), fs::read(&key_file)) {
        if let Some(fp) = existing(&cert, ip) {
            if let Ok(config) = rt.block_on(RustlsConfig::from_pem(cert, key)) {
                return Ok((config, fp));
            }
        }
    }
    let pair = rcgen::generate_simple_self_signed(vec![
        "localhost".into(),
        "127.0.0.1".into(),
        ip.to_string(),
    ])
    .map_err(|_| bad("无法生成局域网证书"))?;
    let cert = pair.cert.pem().into_bytes();
    let key = pair.signing_key.serialize_pem().into_bytes();
    private_write(&cert_file, &cert)?;
    private_write(&key_file, &key)?;
    Ok((
        rt.block_on(RustlsConfig::from_pem(cert, key))?,
        fingerprint(pair.cert.der().as_ref()),
    ))
}
impl Network {
    pub fn new(port: u16) -> Self {
        Self {
            port,
            active: Mutex::new(None),
        }
    }
    pub fn stop(&self) {
        if let Some(previous) = self.active.lock().take() {
            previous.handle.shutdown();
        }
    }
    pub fn ip(&self) -> Option<String> {
        self.active.lock().as_ref().map(|a| a.ip.to_string())
    }
    pub fn info(&self) -> V {
        let current = self.active.lock();
        let ip = current.as_ref().map(|a| a.ip.to_string());
        json!({"enabled":current.is_some(),"ip":ip,"port":self.port,
            "url":ip.map(|v|format!("https://{v}:{}",self.port)),
            "interfaces":interfaces(),"fingerprint":current.as_ref().map(|a|&a.fingerprint)})
    }
    // The caller validates the selected interface and binds it before
    // replacing a live listener. Tests can supply an ephemeral loopback socket.
    pub(super) fn listen(
        &self,
        app: &Arc<crate::http::Engine>,
        db: &Store,
        ip: Ipv4Addr,
        socket: TcpListener,
    ) -> Result<()> {
        socket.set_nonblocking(true)?;
        let (config, fingerprint) = tls(&db.dir, ip)?;
        let handle = Handle::new();
        let server = axum_server::from_tcp_rustls(socket, config)?.handle(handle.clone());
        let router = crate::http::router(app.clone(), true);
        db.put(
            "settings",
            json!({"id":"network","enabled":true,"ip":ip.to_string()}),
        )?;
        self.stop();
        *self.active.lock() = Some(Active {
            ip,
            fingerprint,
            handle,
        });
        tokio::spawn(async move {
            if server
                .serve(router.into_make_service_with_connect_info::<SocketAddr>())
                .await
                .is_err()
            {
                eprintln!("局域网服务已停止")
            }
        });
        Ok(())
    }
    pub fn configure(&self, app: &Arc<crate::http::Engine>, db: &Store, b: &V) -> Result<V> {
        if b.yes("enabled") {
            let ip = b
                .s("ip")
                .parse::<Ipv4Addr>()
                .map_err(|_| bad("请选择当前主机的有效网卡地址"))?;
            if !interfaces().iter().any(|i| i["ip"] == b["ip"]) {
                return fail("请选择当前主机的有效网卡地址");
            }
            if self.ip().as_deref() == Some(b.s("ip")) {
                return Ok(self.info());
            }
            let socket = TcpListener::bind((ip, self.port))
                .map_err(|_| bad("无法开启局域网服务，请检查网卡和端口是否可用"))?;
            self.listen(app, db, ip, socket)?;
        } else {
            self.stop();
            db.put(
                "settings",
                json!({"id":"network","enabled":false,"ip":null}),
            )?;
        }
        Ok(self.info())
    }
}
pub fn route(app: &Arc<crate::http::Engine>, db: &Store, c: &Call) -> Result<Reply> {
    c.admin()?;
    match (c.method, c.path) {
        ("GET", ["system", "network"]) => Ok(app.lan.info().into()),
        ("PUT", ["system", "network"]) => {
            if !c.local || c.tls {
                return reject(403, "请在主机本地管理局域网开关");
            }
            Ok(app.lan.configure(app, db, fields(c.body)?)?.into())
        }
        ("GET", ["system", "certificate"]) => {
            let path = db.dir.join(".private/server-cert.pem");
            if !path.is_file() {
                return fail("请先开启局域网模式");
            }
            Ok(Reply::File(
                path,
                "application/x-x509-ca-cert".into(),
                Some("attachment; filename=\"quiz-local.cer\"".into()),
            ))
        }
        _ => Err(missing("接口不存在")),
    }
}
