//! Keep v1 SQLite records, key format and partial indexes compatible with v2.
use crate::common::*;
use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit, Nonce};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rusqlite::{params, Connection, OptionalExtension, Params};
use std::sync::Arc;
use subtle::ConstantTimeEq;

pub struct Store {
    pub dir: PathBuf,
    pub db: Connection,
    key: [u8; 32],
    clock: Arc<dyn Fn() -> i64 + Send + Sync>,
}

fn derive(password: &str, salt: &str) -> Result<[u8; 64]> {
    let mut digest = [0u8; 64];
    // v2 used Node's scrypt defaults (N = 16384, r = 8, p = 1).
    let p = scrypt::Params::new(14, 8, 1, 64).map_err(|_| Error::Internal("scrypt parameters"))?;
    scrypt::scrypt(password.as_bytes(), salt.as_bytes(), &p, &mut digest)
        .map_err(|_| Error::Internal("scrypt"))?;
    Ok(digest)
}
pub fn password_hash(value: &str) -> Result<String> {
    let salt = hex::encode(bytes::<16>());
    Ok(format!("{}:{}", salt, hex::encode(derive(value, &salt)?)))
}
pub fn password_ok(input: &str, encoded: &str) -> bool {
    let Some((salt, digest)) = encoded.split_once(':') else {
        return false;
    };
    let (Ok(a), Ok(b)) = (hex::decode(digest), derive(input, salt)) else {
        return false;
    };
    bool::from(a.as_slice().ct_eq(&b))
}
impl Store {
    pub fn open(dir: impl AsRef<Path>) -> Result<Self> {
        let dir = std::path::absolute(dir)?;
        for sub in ["files", "media", "backups", ".private"] {
            fs::create_dir_all(dir.join(sub))?;
        }
        let p = dir.join(".private/master.key");
        if !p.exists() {
            private_write(&p, &bytes::<32>())?;
        }
        let key = fs::read(p)?
            .try_into()
            .map_err(|_| Error::Internal("invalid installation key"))?;
        let db = Self::connect(&dir)?;
        Ok(Self {
            dir,
            db,
            key,
            clock: Arc::new(now),
        })
    }
    pub fn connect(dir: &Path) -> Result<Connection> {
        let db = Connection::open(dir.join("quiz.sqlite"))?;
        let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version > 1 {
            return fail("数据来自更高版本，请先更新应用");
        }
        db.execute_batch(include_str!("schema.sql"))?;
        Ok(db)
    }
    pub fn now(&self) -> i64 {
        (self.clock)()
    }
    #[cfg(test)]
    pub fn set_time(&mut self, t: i64) {
        self.clock = Arc::new(move || t);
    }
    pub fn seal(&self, value: &str) -> Result<String> {
        let iv = bytes::<12>();
        let cipher = Aes256Gcm::new((&self.key).into());
        let mut msg = cipher
            .encrypt(Nonce::from_slice(&iv), value.as_bytes())
            .map_err(|_| Error::Internal("key storage"))?;
        let tag = msg.split_off(msg.len() - 16);
        Ok(format!(
            "{}.{}.{}",
            B64.encode(iv),
            B64.encode(tag),
            B64.encode(msg)
        ))
    }
    pub fn unseal(&self, value: &str) -> Result<String> {
        let invalid = || bad("密钥无法解密，请重新填写");
        let mut fields = value.split('.');
        let mut read = || {
            B64.decode(fields.next().ok_or_else(invalid)?)
                .map_err(|_| invalid())
        };
        let iv = read()?;
        let tag = read()?;
        let mut msg = read()?;
        if iv.len() != 12 || tag.len() != 16 || fields.next().is_some() {
            return Err(invalid());
        }
        msg.extend(tag);
        let data = Aes256Gcm::new((&self.key).into())
            .decrypt(Nonce::from_slice(&iv), msg.as_slice())
            .map_err(|_| invalid())?;
        String::from_utf8(data).map_err(|_| invalid())
    }
    pub fn tx<T>(&self, f: impl FnOnce() -> Result<T>) -> Result<T> {
        let tx = rusqlite::Transaction::new_unchecked(
            &self.db,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let v = f()?;
        tx.commit()?;
        Ok(v)
    }
    pub fn records(&self, sql: &str, p: impl Params) -> Result<Vec<V>> {
        let mut stmt = self.db.prepare_cached(sql)?;
        let rows = stmt
            .query_map(p, |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<V>>>()?;
        Ok(rows)
    }
    pub fn get(&self, kind: &str, id: &str) -> Result<V> {
        Ok(self
            .db
            .prepare_cached("SELECT data FROM records WHERE kind=? AND id=?")?
            .query_row([kind, id], |r| r.get(0))
            .optional()?
            .unwrap_or(V::Null))
    }
    pub fn owned(&self, kind: &str, id: &str, owner: &str) -> Result<V> {
        let row = self.get(kind, id)?;
        if owner.is_empty() || row.owner() != owner {
            return Err(missing("记录不存在或无访问权限"));
        }
        Ok(row)
    }
    pub fn all(&self, kind: &str) -> Result<Vec<V>> {
        self.records(
            "SELECT data FROM records WHERE kind=? ORDER BY updated DESC",
            [kind],
        )
    }
    pub fn mine(&self, kind: &str, owner: &str) -> Result<Vec<V>> {
        self.records(
            "SELECT data FROM records WHERE kind=? AND owner=? ORDER BY updated DESC",
            [kind, owner],
        )
    }
    pub fn children(&self, kind: &str, parent: &str) -> Result<Vec<V>> {
        self.records(
            "SELECT data FROM records WHERE kind=? AND parent=? ORDER BY updated DESC",
            [kind, parent],
        )
    }
    pub fn put(&self, kind: &str, mut row: V) -> Result<V> {
        if !row.is_object() {
            return fail("记录格式错误");
        }
        if row.id().is_empty() {
            row["id"] = json!(uid())
        }
        self.db.prepare_cached("INSERT INTO records(kind,id,owner,parent,data,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET owner=excluded.owner,parent=excluded.parent,data=excluded.data,updated=excluded.updated")?
        .execute(params![kind,row.id(),row["owner"].as_str(),row["parent"].as_str(),row.to_string(),self.now()])?;
        Ok(row)
    }
    pub fn del(&self, kind: &str, id: &str) -> Result<()> {
        self.db
            .execute("DELETE FROM records WHERE kind=? AND id=?", [kind, id])?;
        Ok(())
    }
    pub fn has_users(&self) -> Result<bool> {
        Ok(self.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM records WHERE kind='users')",
            [],
            |r| r.get(0),
        )?)
    }
    pub fn catalog(&self, ids: &[&str], preview: bool) -> Result<Vec<V>> {
        if ids.is_empty() {
            return Ok(vec![]);
        }
        if preview {
            self.records("SELECT json_object('id',id,'parent',parent,'order',json_extract(data,'$.order'),'chapter',json_extract(data,'$.chapter'),'status',json_extract(data,'$.status'),'type',json_extract(data,'$.type'))
            FROM records INDEXED BY question_catalog WHERE kind='questions' AND parent IN (SELECT value FROM json_each(?))",[json!(ids).to_string()])
        } else {
            self.records("SELECT data FROM records WHERE kind='questions' AND parent IN (SELECT value FROM json_each(?)) ORDER BY updated DESC",[json!(ids).to_string()])
        }
    }
    pub fn answered(&self, owner: &str, q: &str) -> Result<bool> {
        Ok(self.db.prepare_cached("SELECT EXISTS(SELECT 1 FROM records INDEXED BY attempts_independent WHERE kind='attempts' AND json_extract(data,'$.answered')=1 AND json_extract(data,'$.independent')=1 AND owner=? AND json_extract(data,'$.questionId')=?)")?.query_row([owner,q],|r|r.get(0))?)
    }
    pub fn next_deadline(&self) -> Result<Option<i64>> {
        Ok(self.db.prepare_cached("SELECT json_extract(data,'$.deadline') AS deadline FROM records INDEXED BY exams_due WHERE kind='exams' AND json_extract(data,'$.status')='active' ORDER BY deadline LIMIT 1")?.query_row([],|r|r.get(0)).optional()?)
    }
}
