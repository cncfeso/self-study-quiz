//! ZIP and JSON interchange with releases using quiz-*-v1.
//! An imported database never becomes the live database. Only checked records
//! are copied, in one transaction, into the installation's own schema.
use crate::common::*;
use crate::{banks, domain};
use rusqlite::{Connection, OpenFlags};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::io::{self, Cursor, Read};
use tempfile::TempDir;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const LIMIT: u64 = 300 * MB as u64;
const RESET:&str="DELETE FROM records WHERE kind IN ('sessions','backups') OR (kind='settings' AND id='network')";
const PERSONAL: [&str; 7] = [
    "attempts",
    "reviews",
    "personal",
    "practices",
    "exams",
    "templates",
    "exposures",
];
const ZIP: &str = "application/zip";
type Archive<'a> = ZipArchive<Cursor<&'a [u8]>>;
fn archive(bytes: &[u8]) -> Result<Archive<'_>> {
    let z = ZipArchive::new(Cursor::new(bytes)).map_err(|_| bad("无法读取备份 ZIP"))?;
    if z.len() > 50000 {
        return fail("备份项目过多");
    }
    Ok(z)
}
pub fn valid_path(s: &str, media: bool) -> bool {
    if media {
        re!(r"^media/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$").is_match(s)
    } else {
        re!(r"^files/[a-zA-Z0-9_-]+\.(docx|pdf|bin)$").is_match(s)
    }
}
pub fn is_image(m: &str) -> bool {
    matches!(m, "image/png" | "image/jpeg" | "image/webp" | "image/gif")
}
pub fn resource(db: &Store, name: &str, media: bool) -> Result<PathBuf> {
    if !valid_path(name, media) {
        return fail("题库资源路径无效");
    }
    let p = db.dir.join(name);
    if p.is_symlink() {
        return fail("题库资源路径无效");
    }
    Ok(p)
}
fn source_names(db: &Connection) -> Result<BTreeSet<String>> {
    let mut names = BTreeSet::new();
    let mut stmt = db.prepare("SELECT data FROM records WHERE kind='files'")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let f: V = row.get(0)?;
        if !valid_path(f.s("path"), false) {
            return fail("备份文件引用无效");
        }
        names.insert(f.s("path").to_owned());
        for m in f.arr("media") {
            if !valid_path(m.s("path"), true) || m.yes("supported") && !is_image(m.s("mime")) {
                return fail("备份图片引用无效");
            }
            names.insert(m.s("path").to_owned());
        }
    }
    Ok(names)
}
fn hash_file(path: &Path) -> Result<String> {
    let mut h = Sha256::new();
    io::copy(&mut fs::File::open(path)?, &mut h)?;
    Ok(hex::encode(h.finalize()))
}
fn zip_opts() -> SimpleFileOptions {
    SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o600)
}
fn read_entry(z: &mut Archive, name: &str, limit: u64, missing: &str) -> Result<Vec<u8>> {
    let e = z.by_name(name).map_err(|_| bad(missing))?;
    if e.size() > limit {
        return fail("备份文件过大");
    }
    let mut v = vec![];
    e.take(limit + 1)
        .read_to_end(&mut v)
        .map_err(|_| bad("备份读取失败"))?;
    if v.len() as u64 > limit {
        return fail("备份展开内容过大");
    }
    Ok(v)
}
pub fn backup(db: &Store, user: &str) -> Result<V> {
    let id = uid();
    let folder = db.dir.join("backups");
    let stage = tempfile::tempdir_in(&folder)?;
    let snapshot = stage.path().join("quiz.sqlite");
    db.db.backup(rusqlite::MAIN_DB, &snapshot, None)?;
    let names = {
        let conn = Connection::open(&snapshot)?;
        conn.execute_batch(&format!("PRAGMA journal_mode=DELETE;{RESET}"))?;
        source_names(&conn)?
    };
    let mut files = json!({});
    let mut total = 0u64;
    let partial = stage.path().join("backup.part");
    let mut writer = ZipWriter::new(fs::File::create(&partial)?);
    for name in std::iter::once("quiz.sqlite".to_owned()).chain(names) {
        let path = if name == "quiz.sqlite" {
            snapshot.clone()
        } else {
            resource(db, &name, name.starts_with("media/"))?
        };
        if !path.is_file() {
            return fail("题库缺少原文件或配图，无法生成完整备份");
        }
        total = total.saturating_add(path.metadata()?.len());
        if total > LIMIT {
            return fail("题库与记录超过 300 MB，请分题库导出");
        }
        files[&name] = json!(hash_file(&path)?);
        writer.start_file(name, zip_opts())?;
        io::copy(&mut fs::File::open(path)?, &mut writer)?;
    }
    writer.start_file("manifest.json", zip_opts())?;
    serde_json::to_writer(
        &mut writer,
        &json!({"format":"quiz-site-backup-v1","created":db.now(),"files":files,"secretIncluded":false}),
    )?;
    let file = writer.finish()?;
    file.sync_all()?;
    let size = file.metadata()?.len();
    drop(file);
    if size > 200 * MB as u64 {
        return fail("整站备份超过 200 MB，请分题库导出");
    }
    let target = folder.join(format!("{id}.zip"));
    fs::rename(&partial, &target)?;
    if let Err(err) = db.put(
        "backups",
        json!({"id":id,"created":db.now(),"owner":user,"size":size}),
    ) {
        let _ = fs::remove_file(target);
        return Err(err);
    }
    Ok(json!({"id":id}))
}
/// Resource files are never extracted to a path supplied by the archive.
struct Stage {
    dir: TempDir,
    files: Vec<(PathBuf, PathBuf)>,
    total: u64,
}
impl Stage {
    fn new(db: &Store) -> Result<Self> {
        Ok(Self {
            dir: tempfile::tempdir_in(db.dir.join("backups"))?,
            files: vec![],
            total: 0,
        })
    }
    fn extract(&mut self, z: &mut Archive, name: &str, limit: u64, msg: &str) -> Result<PathBuf> {
        let mut input = z.by_name(name).map_err(|_| bad(msg))?;
        let size = input.size();
        self.total = self.total.saturating_add(size);
        if self.total > LIMIT || size > limit {
            return fail("备份展开内容过大");
        }
        let dest = self.dir.path().join(uid());
        let n = io::copy(
            &mut input.by_ref().take(size + 1),
            &mut fs::File::create(&dest)?,
        )
        .map_err(|_| bad("备份校验失败"))?;
        if n != size {
            return fail("备份校验失败");
        }
        Ok(dest)
    }
    fn commit<T>(&self, apply: impl FnOnce() -> Result<T>) -> Result<T> {
        let mut created = vec![];
        let result = (|| {
            for (src, dst) in &self.files {
                if dst.exists() {
                    return fail("备份资源与现有同标识文件冲突，请先另存站点");
                }
                fs::rename(src, dst)?;
                created.push(dst);
            }
            apply()
        })();
        if result.is_err() {
            for p in created {
                let _ = fs::remove_file(p);
            }
        }
        result
    }
}
fn validate_snapshot(conn: &Connection, manifest: &V) -> Result<()> {
    conn.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    let v: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if v != 1 {
        return fail("备份数据版本不兼容");
    }
    let schema:bool=conn.query_row("SELECT count(*)=1 AND min(name)='records' AND min(type)='table' FROM sqlite_master WHERE type IN ('table','trigger','view')",[],|r|r.get(0))?;
    if !schema {
        return fail("备份数据库结构不受支持");
    }
    if conn.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? != "ok" {
        return fail("备份数据已损坏");
    }
    let admin:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM records NOT INDEXED WHERE kind='users' AND json_extract(data,'$.role')='admin' AND coalesce(json_extract(data,'$.disabled'),0)=0)",[],|r|r.get(0))?;
    if !admin {
        return fail("备份中没有管理员账号");
    }
    for name in source_names(conn)? {
        if !manifest["files"].has(&name) {
            return fail("备份文件引用无效");
        }
    }
    Ok(())
}
pub fn restore(db: &Store, bytes: &[u8]) -> Result<V> {
    let mut z = archive(bytes)?;
    let raw = read_entry(&mut z, "manifest.json", 8 * MB as u64, "备份清单无效")?;
    let manifest: V = serde_json::from_slice(&raw).map_err(|_| bad("备份清单格式错误"))?;
    if manifest["format"] != "quiz-site-backup-v1" || !manifest["files"]["quiz.sqlite"].is_string()
    {
        return fail("不是有效的整站备份");
    }
    let mut stage = Stage::new(db)?;
    let mut staged = None;
    let mut names = HashSet::new();
    for (name, expected) in manifest["files"]
        .as_object()
        .ok_or_else(|| bad("备份清单无效"))?
    {
        if !names.insert(name.to_ascii_lowercase()) {
            return fail("备份文件名称重复");
        }
        if name != "quiz.sqlite" && !valid_path(name, false) && !valid_path(name, true) {
            return fail("备份包含不允许的路径");
        }
        let path = stage.extract(&mut z, name, LIMIT, "备份缺少文件")?;
        if hash_file(&path)? != text(expected) {
            return fail("备份校验失败");
        }
        if name == "quiz.sqlite" {
            staged = Some(path);
            continue;
        }
        let target = resource(db, name, name.starts_with("media/"))?;
        if target.exists() {
            if hash_file(&target)? != text(expected) {
                return fail("备份资源与现有同标识文件冲突，请先另存站点");
            }
        } else {
            stage.files.push((path, target));
        }
    }
    let input = Connection::open_with_flags(
        staged.ok_or_else(|| bad("缺少备份数据"))?,
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .map_err(|_| bad("备份数据库损坏或结构不兼容"))?;
    validate_snapshot(&input, &manifest).map_err(|err| {
        if err.status() == 400 {
            err
        } else {
            bad("备份数据库损坏或结构不兼容")
        }
    })?;
    let mut stmt=input.prepare("SELECT kind,id,owner,parent,data,updated FROM records NOT INDEXED WHERE kind NOT IN ('sessions','backups') AND NOT(kind='settings' AND id='network') ORDER BY rowid").map_err(|_|bad("备份数据库结构不受支持"))?;
    let previous = db
        .dir
        .join("backups")
        .join(format!("replaced-{}.sqlite", now()));
    db.db.backup(rusqlite::MAIN_DB, &previous, None)?;
    let result = stage.commit(|| {
        db.tx(|| {
            db.db.execute("DELETE FROM records", [])?;
            let mut insert = db.db.prepare(
                "INSERT INTO records(kind,id,owner,parent,data,updated) VALUES(?,?,?,?,?,?)",
            )?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let kind: String = row.get(0)?;
                let id: String = row.get(1)?;
                let mut data: V = row.get(4).map_err(|_| bad("备份记录格式错误"))?;
                if !data.is_object() || data.id() != id {
                    return fail("备份记录标识无效");
                }
                if kind == "ai" && db.unseal(data.s("secret")).is_err() {
                    data["secret"] = V::Null;
                    data["tested"] = V::Null
                }
                if kind == "jobs" && data["status"] == "running" {
                    data["status"] = json!("queued")
                }
                insert.execute(rusqlite::params![
                    kind,
                    id,
                    data["owner"].as_str(),
                    data["parent"].as_str(),
                    data.to_string(),
                    row.get::<_, i64>(5)?
                ])?;
            }
            Ok(json!({"ok":true,"message":"已恢复。跨设备使用 AI 时，请重新填写密钥。"}))
        })
    });
    if result.is_err() {
        let _ = fs::remove_file(previous);
    }
    result
}
fn export_bank(db: &Store, user: &str, id: &str) -> Result<Reply> {
    let bank = domain::access(db, user, id, true)?;
    let files = db
        .children("files", id)?
        .into_iter()
        .filter(|f| f.owner() == user)
        .collect::<Vec<_>>();
    let qs = db.children("questions", id)?;
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    zip.start_file("bank.json", zip_opts())?;
    serde_json::to_writer(
        &mut zip,
        &json!({"format":"quiz-bank-v1","bank":bank,"questions":qs,"files":files}),
    )?;
    let mut added = HashSet::new();
    for f in &files {
        for (item, media) in
            std::iter::once((f, false)).chain(f.arr("media").iter().map(|m| (m, true)))
        {
            let path = item.s("path");
            if !added.insert(path) {
                continue;
            }
            let source = resource(db, path, media)?;
            if !source.is_file() {
                return fail("题库缺少原文件或配图，无法生成完整备份");
            }
            zip.start_file(path, zip_opts())?;
            io::copy(&mut fs::File::open(source)?, &mut zip)?;
        }
    }
    Ok(Reply::Blob(
        zip.finish()?.into_inner(),
        ZIP.into(),
        "question-bank.zip".into(),
    ))
}
fn import_bank(db: &Store, user: &str, input: &[u8]) -> Result<V> {
    let mut zip = archive(input)?;
    let bytes = read_entry(
        &mut zip,
        "bank.json",
        100 * MB as u64,
        "题库备份缺少bank.json",
    )?;
    let data: V = serde_json::from_slice(&bytes).map_err(|_| bad("题库备份格式错误"))?;
    if data["format"] != "quiz-bank-v1" || !data["questions"].is_array() {
        return fail("题库备份格式错误");
    }
    let bank = uid();
    let mut map = HashMap::new();
    let mut files = vec![];
    let mut stage = Stage::new(db)?;
    for f in data.arr("files") {
        fields(f)?;
        let id = uid();
        if f.id().is_empty() || map.insert(f.id(), id.clone()).is_some() {
            return fail("文件标识无效");
        }
        let ext = match f.s("format") {
            "docx" => "docx",
            "pdf" => "pdf",
            _ => "bin",
        };
        let target = format!("files/{id}.{ext}");
        let raw = stage.extract(&mut zip, f.s("path"), 100 * MB as u64, "备份缺少原文件")?;
        stage.files.push((raw, resource(db, &target, false)?));
        let mut media = vec![];
        for m in f.arr("media") {
            if !re!(r"^[a-zA-Z0-9_-]{1,64}$").is_match(m.id()) {
                return fail("图片标识无效");
            }
            if !is_image(m.s("mime"))
                && (m.yes("supported") || m["mime"] != "application/octet-stream")
            {
                return fail("备份包含不支持的图片类型");
            }
            let path = format!("media/{id}-{}.bin", m.id());
            let image = stage.extract(&mut zip, m.s("path"), 100 * MB as u64, "备份缺少图片")?;
            stage.files.push((image, resource(db, &path, true)?));
            media.push(m.clone().patch(json!({"path":path})));
        }
        let blocks = f
            .arr("blocks")
            .iter()
            .map(|b| {
                b.clone()
                    .patch(json!({"locator":b["locator"].clone().patch(json!({"fileId":id}))}))
            })
            .collect::<Vec<_>>();
        files.push(f.clone().patch(
            json!({"id":id,"owner":user,"parent":bank,"path":target,"media":media,"blocks":blocks}),
        ));
    }
    let name = cut(&data["bank"]["name"], 100);
    stage.commit(||db.tx(||{
        let b=db.put("banks",json!({"id":bank,"owner":user,"name":if name.is_empty(){"恢复的题库"}else{&name},"shared":[],"archived":false,"created":db.now()}))?;
        for f in files{db.put("files",f)?;}
        for old in data.arr("questions"){
            let mut q=banks::clean(old,old.clone().patch(json!({"id":uid(),"owner":user,"parent":bank,"version":1})))?;
            for key in ["source","media"]{
                let mut items=vec![];
                for item in q.arr(key){
                    let file=map.get(item.s("fileId")).ok_or_else(||bad(if key=="source"{"来源引用不在当前备份中"}else{"图片引用不在当前备份中"}))?;
                    items.push(item.clone().patch(json!({"fileId":file})));
                }
                q[key]=V::Array(items);
            }
            banks::check_media(db,user,&q,&bank)?;
            q=q.without(&["fileId"]);
            if let Some(file)=map.get(old.s("fileId")){q["fileId"]=json!(file)}
            q["status"]=json!(if domain::problems(&q).is_empty(){"confirmed"}else{"disabled"});
            banks::version(db,&q)?;db.put("questions",q)?;
        }
        Ok(b)
    }))
}

pub fn trusted_media(db: &Store, user: &str) -> Result<HashSet<(String, String)>> {
    let mut trusted = HashSet::new();
    let mut add = |q: &V| {
        for m in q.arr("media") {
            trusted.insert((m.s("fileId").to_owned(), m.id().to_owned()));
        }
    };
    for kind in ["attempts", "practices", "exams"] {
        for row in db.mine(kind, user)? {
            if kind == "attempts" {
                add(&row["question"])
            } else {
                for q in row.arr("questions") {
                    add(q)
                }
            }
        }
    }
    Ok(trusted)
}
fn sanitize(v: &mut V, permitted: &HashSet<(String, String)>, depth: usize) -> Result<()> {
    if depth > 30 {
        return fail("学习记录结构过深");
    }
    match v {
        V::Array(a) => {
            for item in a {
                sanitize(item, permitted, depth + 1)?
            }
        }
        V::Object(o) => {
            for value in o.values_mut() {
                sanitize(value, permitted, depth + 1)?
            }
            if let Some(V::Array(media)) = o.get_mut("media") {
                let count = media.len();
                media
                    .retain(|m| permitted.contains(&(m.s("fileId").to_owned(), m.id().to_owned())));
                if count != media.len() {
                    o.insert("mediaMissing".into(), json!(true));
                }
            }
        }
        _ => {}
    }
    Ok(())
}
fn reassign(v: &mut V, user: &str) -> Result<()> {
    let rest = v
        .id()
        .strip_prefix(v.owner())
        .and_then(|s| s.strip_prefix(':'))
        .ok_or_else(|| bad("记录标识格式不正确"))?;
    v["id"] = json!(format!("{user}:{rest}"));
    v["owner"] = json!(user);
    Ok(())
}
fn import_personal(db: &Store, user: &str, input: &[u8]) -> Result<V> {
    let mut data: V = serde_json::from_slice(input).map_err(|_| bad("个人记录JSON格式错误"))?;
    if data["format"] != "quiz-personal-v1" || !data["records"].is_object() {
        return fail("不是有效的个人学习记录");
    }
    let mut trusted = trusted_media(db, user)?;
    for bank in domain::visible(db, user)? {
        for f in db.children("files", bank.id())? {
            for m in f.arr("media").iter().filter(|m| m.yes("supported")) {
                trusted.insert((f.id().to_owned(), m.id().to_owned()));
            }
        }
    }
    sanitize(&mut data["records"], &trusted, 0)?;
    db.tx(||{
        let mut count=0;
        for kind in PERSONAL{
            let Some(items)=data["records"].get_mut(kind)else{continue};
            for row in items.as_array_mut().ok_or_else(||bad("记录列表结构不正确"))?{
                if row.id().is_empty()||row.owner().is_empty(){return fail("记录结构不正确")}
                if matches!(kind,"attempts"|"reviews"|"personal"|"exposures"){reassign(row,user)?;}
                else{
                    if row.owner()!=user{row["id"]=json!(&hash(format!("{user}:{}",row.id()))[..32]);}
                    row["owner"]=json!(user);
                }
                if matches!(kind,"practices"|"exams"){
                    if kind=="exams"{row["status"]=json!("submitted")}
                    match &mut row["results"]{
                        V::Array(a)=>for v in a{reassign(v,user)?},
                        V::Object(o)=>for v in o.values_mut(){reassign(v,user)?},
                        V::Null=>{},
                        _=>return fail("记录结构不正确")
                    }
                }
                if db.get(kind,row.id())?.is_null(){
                    db.put(kind,row.take())?;count+=1;
                }
            }
        }
        Ok(json!({"count":count,"message":"记录已合并；缺少题库或访问权的复习题会暂停，历史快照仍可查看。"}))
    })
}
pub fn route(db: &Store, c: &Call) -> Result<Reply> {
    let user = c.authenticated()?;
    match (c.method, c.path) {
        ("GET", ["export", "personal"]) => {
            let mut records = json!({});
            for kind in PERSONAL {
                records[kind] = V::Array(db.mine(kind, user)?)
            }
            let out = json!({"format":"quiz-personal-v1","exported":db.now(),"username":c.user["username"],"records":records});
            Ok(Reply::Blob(
                serde_json::to_vec(&out)?,
                "application/json".into(),
                "quiz-learning-records.json".into(),
            ))
        }
        ("POST", ["restore", "personal"]) => {
            Ok(import_personal(db, user, &c.file()?.bytes)?.into())
        }
        ("GET", ["banks", id, "export"]) => export_bank(db, user, id),
        ("POST", ["banks", "restore"]) => Ok(import_bank(db, user, &c.file()?.bytes)?.into()),
        ("POST", ["admin", "backups"]) => Ok(backup(db, c.admin()?)?.into()),
        ("GET", ["admin", "backups"]) => {
            c.admin()?;
            Ok(Reply::Json(V::Array(db.all("backups")?)))
        }
        ("GET", ["admin", "backups", id]) => {
            c.admin()?;
            if !re!(r"^[a-zA-Z0-9_-]+$").is_match(id) || db.get("backups", id)?.is_null() {
                return Err(missing("备份不存在"));
            }
            Ok(Reply::File(
                db.dir.join("backups").join(format!("{id}.zip")),
                ZIP.into(),
                Some(format!("attachment; filename=\"quiz-backup-{id}.zip\"")),
            ))
        }
        ("POST", ["admin", "restore"]) => {
            c.admin()?;
            if !c.local {
                return reject(403, "整站恢复只能在主机本地执行");
            }
            if c.query["confirm"] != "RESTORE" {
                return fail("恢复会替换当前站点数据，请确认操作");
            }
            if db.all("jobs")?.iter().any(|j| j["status"] == "running") {
                return reject(409, "请先等待导入任务结束再恢复");
            }
            Ok(restore(db, &c.file()?.bytes)?.into())
        }
        _ => Err(missing("接口不存在")),
    }
}
