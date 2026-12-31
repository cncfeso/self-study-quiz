pub(crate) use crate::store::Store;
pub(crate) use indexmap::IndexSet;
use rand::RngCore;
pub(crate) use serde_json::{json, Value as V};
use sha2::{Digest, Sha256};
pub(crate) use std::collections::{HashMap, HashSet};
pub(crate) use std::fs;
pub(crate) use std::path::{Path, PathBuf};

pub type Result<T> = std::result::Result<T, Error>;
#[derive(thiserror::Error, Debug)]
pub enum Error {
    #[error("{1}")]
    Public(u16, String),
    #[error("database: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("I/O: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("ZIP: {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("internal: {0}")]
    Internal(&'static str),
}
impl Error {
    pub fn status(&self) -> u16 {
        match self {
            Self::Public(n, _) => *n,
            _ => 500,
        }
    }
    pub fn message(&self) -> &str {
        match self {
            Self::Public(_, msg) => msg,
            _ => "操作失败，请重试并检查运行日志",
        }
    }
}
pub fn bad(msg: impl Into<String>) -> Error {
    Error::Public(400, msg.into())
}
pub fn fail<T>(msg: impl Into<String>) -> Result<T> {
    Err(bad(msg))
}
pub fn reject<T>(code: u16, msg: impl Into<String>) -> Result<T> {
    Err(Error::Public(code, msg.into()))
}
pub fn missing(msg: &str) -> Error {
    Error::Public(404, msg.into())
}
pub fn uid() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub fn bytes<const N: usize>() -> [u8; N] {
    let mut v = [0; N];
    rand::rngs::OsRng.fill_bytes(&mut v);
    v
}
pub fn hash(data: impl AsRef<[u8]>) -> String {
    hex::encode(Sha256::digest(data))
}
pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
pub const MB: usize = 1024 * 1024;
pub const WEEK: i64 = 7 * 86400000;
pub fn ok() -> V {
    json!({"ok":true})
}
pub fn fields(v: &V) -> Result<&V> {
    if v.is_object() {
        Ok(v)
    } else {
        fail("请求内容格式不正确")
    }
}
pub fn text(v: &V) -> &str {
    v.as_str().unwrap_or("")
}
pub fn cut(v: &V, max: usize) -> String {
    text(v).chars().take(max).collect()
}
pub fn list(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
pub fn number(v: &V, default: f64) -> f64 {
    v.as_f64()
        .or_else(|| text(v).trim().parse().ok())
        .filter(|n| n.is_finite() && *n != 0.)
        .unwrap_or(default)
}
// An inserted duplicate has order N + 0.01 until the next reorder.
pub fn question_order(a: &V, b: &V) -> std::cmp::Ordering {
    number(&a["order"], 0.).total_cmp(&number(&b["order"], 0.))
}
pub fn num(n: f64) -> V {
    if n.fract() == 0. && n.abs() <= i64::MAX as f64 {
        json!(n as i64)
    } else {
        json!(n)
    }
}
pub fn unique(items: impl IntoIterator<Item = String>) -> Vec<String> {
    items
        .into_iter()
        .collect::<IndexSet<_>>()
        .into_iter()
        .collect()
}
pub fn strings(items: &V) -> Vec<String> {
    list(items)
        .iter()
        .filter_map(|x| x.as_str().map(String::from))
        .collect()
}
pub trait Record {
    fn s(&self, key: &str) -> &str;
    fn has(&self, key: &str) -> bool;
    fn yes(&self, key: &str) -> bool;
    fn n(&self, key: &str) -> i64;
    fn arr(&self, key: &str) -> &[V];
    fn id(&self) -> &str {
        self.s("id")
    }
    fn owner(&self) -> &str {
        self.s("owner")
    }
    fn parent(&self) -> &str {
        self.s("parent")
    }
    fn patch(self, changes: V) -> V;
    fn without(self, keys: &[&str]) -> V;
    fn pick(&self, keys: &[&str]) -> V;
}
impl Record for V {
    fn s(&self, k: &str) -> &str {
        text(&self[k])
    }
    fn has(&self, k: &str) -> bool {
        self.get(k).is_some()
    }
    fn yes(&self, k: &str) -> bool {
        self[k].as_bool() == Some(true)
    }
    fn n(&self, k: &str) -> i64 {
        self[k]
            .as_i64()
            .unwrap_or_else(|| self[k].as_f64().unwrap_or(0.) as i64)
    }
    fn arr(&self, k: &str) -> &[V] {
        list(&self[k])
    }
    fn patch(mut self, changes: V) -> V {
        if !self.is_object() {
            self = json!({})
        }
        if let (Some(dst), V::Object(src)) = (self.as_object_mut(), changes) {
            dst.extend(src);
        }
        self
    }
    fn without(mut self, keys: &[&str]) -> V {
        if let Some(map) = self.as_object_mut() {
            for key in keys {
                map.shift_remove(*key);
            }
        }
        self
    }
    fn pick(&self, keys: &[&str]) -> V {
        let mut obj = json!({});
        for &k in keys {
            if let Some(x) = self.get(k) {
                obj[k] = x.clone()
            }
        }
        obj
    }
}

#[macro_export]
macro_rules! re {
    ($pat:literal) => {{
        static RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
            regex::Regex::new($pat).expect("literal regular expression")
        });
        &*RE
    }};
}
pub(crate) use crate::re;

pub fn private_write(path: &Path, buf: &[u8]) -> Result<()> {
    use std::io::Write;
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path)?.write_all(buf)?;
    Ok(())
}

pub struct Upload {
    pub name: String,
    pub bytes: Vec<u8>,
}
pub struct Call<'a> {
    pub method: &'a str,
    pub path: &'a [&'a str],
    pub body: &'a V,
    pub query: &'a V,
    pub user: &'a V,
    pub session: &'a str,
    pub native: bool,
    pub local: bool,
    pub tls: bool,
    pub upload: Option<&'a Upload>,
}
impl Call<'_> {
    pub fn authenticated(&self) -> Result<&str> {
        if self.user.id().is_empty() {
            return reject(401, "请先登录");
        }
        Ok(self.user.id())
    }
    pub fn admin(&self) -> Result<&str> {
        let id = self.authenticated()?;
        if self.user["role"] != "admin" {
            return reject(403, "仅管理员可执行");
        }
        Ok(id)
    }
    pub fn file(&self) -> Result<&Upload> {
        self.upload.ok_or_else(|| bad("请选择文件"))
    }
}
pub enum Reply {
    Json(V),
    Cookie(V, String),
    File(PathBuf, String, Option<String>),
    Blob(Vec<u8>, String, String),
    Model(crate::ai::Task),
}
impl From<V> for Reply {
    fn from(v: V) -> Self {
        Self::Json(v)
    }
}
