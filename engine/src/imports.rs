//! Durable job queue. Parsing never holds the SQLite lock.
use crate::common::*;
use crate::documents::DocumentData;
use crate::{archives, banks, domain};
use parking_lot::Mutex;
use std::{sync::Arc, time::Instant};
use tokio::sync::Notify;

fn enqueue(db: &Store, c: &Call, user: &str) -> Result<V> {
    let upload = c.file()?;
    let name = upload.name.rsplit(['\\', '/']).next().unwrap_or_default();
    let (base, ext) = name.rsplit_once('.').unwrap_or(("", ""));
    let format = ext.to_ascii_lowercase();
    let input = &upload.bytes;
    if input.len() > 20 * MB {
        return fail("文件超过20MB限制");
    }
    if !match format.as_str() {
        "docx" => input.starts_with(b"PK"),
        "pdf" => input.starts_with(b"%PDF-"),
        _ => false,
    } {
        return fail("只支持真实的DOCX和文字型PDF文件");
    }
    let digest = hash(input);
    if c.query["force"] != "1" {
        if let Some(f) = db.mine("files", user)?.iter().find(|f| f["hash"] == digest) {
            let mut out = json!({"duplicate":true,"bankId":f.parent()});
            if let Some(j) = db
                .mine("jobs", user)?
                .iter()
                .find(|j| j["fileId"] == f["id"])
            {
                out["id"] = j["id"].clone()
            }
            return Ok(out);
        }
    }
    let id = uid();
    let rel = format!("files/{id}.{format}");
    let path = archives::resource(db, &rel, false)?;
    private_write(&path, input)?;
    let result=db.tx(||{
        let bank=db.put("banks",json!({"owner":user,"name":base,"shared":[],"archived":false,"created":db.now()}))?;
        db.put("files",json!({"id":id,"owner":user,"parent":bank.id(),"name":name,"format":format,"hash":digest,"path":rel,"media":[]}))?;
        db.put("jobs",json!({"owner":user,"parent":bank.id(),"fileId":id,"name":name,"status":"queued","created":db.now(),"count":0}))
    });
    if result.is_err() {
        let _ = fs::remove_file(path);
    }
    result
}
fn signature(q: &V) -> String {
    let mut s = q.s("type").to_owned();
    s.extend(q.s("stem").chars().filter(|ch| !ch.is_whitespace()));
    s
}
fn finish(db: &Store, j: &V, f: V, result: DocumentData) -> Result<()> {
    let mut media = vec![];
    let mut ids = HashSet::new();
    for (m, bytes) in result.media {
        let path = format!("media/{}-{}.bin", f.id(), m.id());
        private_write(&archives::resource(db, &path, true)?, &bytes)?;
        ids.insert(m.id().to_string());
        media.push(m.patch(json!({"path":path})));
    }
    media.extend(
        f.arr("media")
            .iter()
            .filter(|m| !ids.contains(m.id()))
            .cloned(),
    );
    let prev = db
        .children("candidates", j.id())?
        .into_iter()
        .filter(|q| q.owner() == j.owner())
        .map(|q| (q["order"].to_string(), q))
        .collect::<HashMap<_, _>>();
    let mut seen = db
        .mine("questions", j.owner())?
        .iter()
        .map(signature)
        .collect::<HashSet<_>>();
    let count = result.candidates.len();
    db.tx(||{
        db.put("files",f.patch(json!({"blocks":result.blocks,"media":media,"pageCount":result.pages,"warnings":result.warnings})))?;
        for mut q in result.candidates{
            if !seen.insert(signature(&q)){
                if let Some(issues)=q["issues"].as_array_mut(){issues.push(json!("疑似重复题，请对照后决定保留或跳过"))}
            }
            if let Some(old)=prev.get(&q["order"].to_string()){
                if old.yes("edited")||old.yes("reviewed")||!old["published"].is_null(){continue}
                q["id"]=old["id"].clone();
            }
            db.put("candidates",q.patch(json!({"owner":j.owner(),"parent":j.id(),"bankId":j.parent()})))?;
        }
        db.put("jobs",j.clone().patch(json!({"status":"review","count":count,"unassigned":result.unassigned,"warnings":result.warnings,"completed":db.now()})))?;
        Ok(())
    })
}
pub fn resume(db: &Store) -> Result<()> {
    db.db.execute("UPDATE records SET data=json_set(data,'$.status','queued') WHERE kind='jobs' AND json_extract(data,'$.status')='running'",[])?;
    Ok(())
}
fn next(store: &Mutex<Store>, library: &Path) -> Result<bool> {
    let (j, f, source) = {
        let db = store.lock();
        let Some(job) = db
            .all("jobs")?
            .into_iter()
            .find(|j| j["status"] == "queued")
        else {
            return Ok(false);
        };
        let f = db.get("files", job.s("fileId"))?;
        let path = archives::resource(&db, f.s("path"), false);
        let j = db.put("jobs", job.patch(json!({"status":"running","error":null})))?;
        (j, f, path)
    };
    let started = Instant::now();
    let cancelled = || {
        started.elapsed().as_secs() >= 120
            || store
                .lock()
                .get("jobs", j.id())
                .is_ok_and(|v| v["status"] != "running")
    };
    let parsed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let input = fs::read(source?).map_err(|_| bad("找不到导入原文件，请重新导入"))?;
        crate::documents::extract(&input, f.s("format"), f.id(), library, &cancelled)
    }))
    .unwrap_or_else(|_| fail("解析超时或中断，请重试"));
    let db = store.lock();
    if db.get("jobs", j.id())?["status"] != "running" {
        return Ok(true);
    }
    let saved = parsed.and_then(|r| finish(&db, &j, f, r));
    if let Err(err) = saved {
        db.put(
            "jobs",
            j.patch(json!({"status":"failed","error":err.message()})),
        )?;
    }
    Ok(true)
}
pub async fn worker(store: Arc<Mutex<Store>>, signal: Arc<Notify>, library: PathBuf) {
    loop {
        let db = store.clone();
        let path = library.clone();
        match tokio::task::spawn_blocking(move || next(&db, &path)).await {
            Ok(Ok(true)) => continue,
            Ok(Ok(false)) => {}
            _ => eprintln!("导入队列异常，请重试"),
        }
        signal.notified().await;
    }
}
fn add_media(db: &Store, j: &V, file: &Upload) -> Result<V> {
    let raw = &file.bytes;
    if raw.len() > 5 * MB {
        return fail("图片最多5MB");
    }
    let mime = if raw.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if raw.starts_with(b"\xff\xd8") {
        "image/jpeg"
    } else if raw.starts_with(b"RIFF") && raw.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else {
        return fail("请上传PNG、JPEG或WebP图片");
    };
    let mut f = db.owned("files", j.s("fileId"), j.owner())?;
    let id = uid();
    let path = format!("media/{}-{id}.bin", f.id());
    private_write(&archives::resource(db, &path, true)?, raw)?;
    let media = json!({"id":id,"mime":mime,"path":path,"supported":true,"originalName":file.name.chars().take(200).collect::<String>()});
    if !f["media"].is_array() {
        f["media"] = json!([])
    }
    f["media"].as_array_mut().unwrap().push(media.clone());
    let f = db.put("files", f)?;
    Ok(media.patch(json!({"fileId":f.id()})))
}
fn read_file(db: &Store, c: &Call, file: &str, media: Option<&str>) -> Result<Reply> {
    let user = c.authenticated()?;
    let f = db.get("files", file)?;
    if f.is_null() {
        return Err(missing("文件不存在"));
    }
    let allowed = domain::can_access(&db.get("banks", f.parent())?, user, media.is_none());
    if !allowed
        && (media.is_none()
            || !archives::trusted_media(db, user)?
                .contains(&(file.into(), media.unwrap_or("").into())))
    {
        return reject(403, "没有文件访问权限");
    }
    if let Some(id) = media {
        let m = f
            .arr("media")
            .iter()
            .find(|m| m.id() == id && m.yes("supported") && archives::is_image(m.s("mime")))
            .ok_or_else(|| missing("图片不存在或需要转换格式"))?;
        return Ok(Reply::File(
            archives::resource(db, m.s("path"), true)?,
            m.s("mime").into(),
            None,
        ));
    }
    let mime = if f["format"] == "pdf" {
        "application/pdf"
    } else {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    };
    let mode = if c.query["download"] == "1" {
        "attachment"
    } else {
        "inline"
    };
    let encoded =
        percent_encoding::utf8_percent_encode(f.s("name"), percent_encoding::NON_ALPHANUMERIC);
    Ok(Reply::File(
        archives::resource(db, f.s("path"), false)?,
        mime.into(),
        Some(format!("{mode}; filename*=UTF-8''{encoded}")),
    ))
}
fn selected(db: &Store, user: &str, j: &V, b: &V, publish: bool) -> Result<V> {
    domain::access(db, user, j.parent(), true)?;
    if publish {
        if b.arr("ids").is_empty() {
            return fail("请先选择已经校对的题目");
        }
    } else if !b.yes("ack") || !b["ids"].is_array() {
        return fail("请确认已抽查所选候选题");
    }
    let ids = strings(&b["ids"]).into_iter().collect::<HashSet<_>>();
    let candidates = db
        .children("candidates", j.id())?
        .into_iter()
        .filter(|v| v.owner() == user && ids.contains(v.id()))
        .collect::<Vec<_>>();
    if candidates.len() != ids.len() {
        return fail("候选题范围不正确");
    }
    db.tx(||{
        let mut count=0;
        for c in candidates{
            if !c["published"].is_null(){continue}
            if publish{
                if !c.yes("reviewed")||c.yes("skipped")||!domain::problems(&c).is_empty(){return fail("所选题目仍有未确认内容")}
                banks::check_media(db,user,&c,j.parent())?;
                let q=c.clone().without(&["reviewed","skipped","published"]).patch(json!({"id":uid(),"parent":j.parent(),"owner":user,"status":"confirmed","version":1,"created":db.now()}));
                banks::version(db,&q)?;
                let q=db.put("questions",q)?;
                db.put("candidates",c.patch(json!({"published":q.id()})))?;
            }else{
                if c.yes("skipped")||!c.arr("issues").is_empty()||!domain::problems(&c).is_empty(){continue}
                banks::check_media(db,user,&c,j.parent())?;
                db.put("candidates",c.patch(json!({"reviewed":true})))?;
            }
            count+=1;
        }
        Ok(if publish{json!({"ok":true,"count":count,"bankId":j.parent()})}else{json!({"count":count})})
    })
}
pub fn route(db: &Store, c: &Call) -> Result<Reply> {
    let user = c.authenticated()?;
    let b = c.body;
    Ok(match (c.method, c.path) {
        ("GET", ["files", id, "content"]) => return read_file(db, c, id, None),
        ("GET", ["files", id, "media", mid]) => return read_file(db, c, id, Some(mid)),
        ("GET", ["imports"]) => {
            let mut counts = HashMap::new();
            for q in db.mine("candidates", user)? {
                let row = counts
                    .entry(q.parent().to_owned())
                    .or_insert_with(|| json!({"pending":0,"ready":0,"published":0,"skipped":0}));
                let key = if !q["published"].is_null() {
                    "published"
                } else if q.yes("skipped") {
                    "skipped"
                } else if q.yes("reviewed") {
                    "ready"
                } else {
                    "pending"
                };
                row[key] = json!(row.n(key) + 1)
            }
            V::Array(
                db.mine("jobs", user)?
                    .into_iter()
                    .map(|j| {
                        let summary = counts.remove(j.id()).unwrap_or_default();
                        j.patch(summary)
                    })
                    .collect(),
            )
        }
        ("POST", ["imports"]) => enqueue(db, c, user)?,
        ("GET", ["imports", id]) => {
            let mut job = db.owned("jobs", id, user)?;
            job["candidates"] = V::Array(
                db.children("candidates", id)?
                    .into_iter()
                    .filter(|q| q.owner() == user)
                    .collect(),
            );
            job["file"] = db.get("files", job.s("fileId"))?;
            job
        }
        ("POST", ["imports", id, action]) => {
            let job = db.owned("jobs", id, user)?;
            match *action {
                "confirm-clean" | "publish" => {
                    selected(db, user, &job, fields(b)?, *action == "publish")?
                }
                "retry" if matches!(job.s("status"), "queued" | "running") => job,
                "retry" => {
                    db.put("jobs", job.patch(json!({"status":"queued","error":null})))?;
                    ok()
                }
                "cancel" => {
                    db.put("jobs", job.patch(json!({"status":"cancelled"})))?;
                    ok()
                }
                "media" => add_media(db, &job, c.file()?)?,
                _ => return Err(missing("接口不存在")),
            }
        }
        ("PUT", ["candidates", id]) => {
            let old = db.owned("candidates", id, user)?;
            if !old["published"].is_null() {
                return fail("本题已入库，请在题库中修改版本");
            }
            let mut q = banks::clean(b, old)?;
            banks::check_media(db, user, &q, q.s("bankId"))?;
            q["issues"] = json!(domain::problems(&q));
            q["reviewed"] = json!(b.yes("reviewed") && q.arr("issues").is_empty());
            q["skipped"] = json!(b.yes("skipped"));
            q["edited"] = json!(true);
            q["answerSource"] = json!(b["answerSource"].as_str().unwrap_or("manual"));
            db.put("candidates", q)?
        }
        ("POST", ["candidates", id, "duplicate"]) => {
            let mut q = db.owned("candidates", id, user)?;
            q["order"] = json!(number(&q["order"], 0.) + 0.01);
            q["stem"] = json!(format!("{}（请改写为独立完整题）", q.s("stem")));
            db.put(
                "candidates",
                q.patch(json!({"id":uid(),"published":null,"reviewed":false,"edited":true})),
            )?
        }
        _ => return Err(missing("接口不存在")),
    }
    .into())
}
