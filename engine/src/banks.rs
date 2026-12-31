use crate::ai::personal_summary;
use crate::common::*;
use crate::domain::{access, expose, problems, safe, visible};

pub fn clean(b: &V, old: V) -> Result<V> {
    fields(b)?;
    let mut q = old;
    for (k, len) in [("stem", 50000), ("chapter", 100), ("explanation", 50000)] {
        q[k] = json!(cut(if b[k].is_null() { &q[k] } else { &b[k] }, len));
    }
    if q.s("chapter").is_empty() {
        q["chapter"] = json!("未分类")
    }
    if !b["type"].is_null() {
        q["type"] = json!(b.s("type"))
    }
    if b["options"].is_array() {
        q["options"] = V::Array(
            b.arr("options")
                .iter()
                .take(20)
                .map(|o| json!({"id":cut(&o["id"],40),"text":cut(&o["text"],50000)}))
                .collect(),
        );
    }
    if b["answer"].is_array() {
        q["answer"] = json!(unique(b.arr("answer").iter().map(|a| cut(a, 40))))
    }
    if b["media"].is_array() {
        q["media"] = V::Array(
            b.arr("media")
                .iter()
                .take(20)
                .map(|m| json!({"id":cut(&m["id"],64),"fileId":cut(&m["fileId"],40)}))
                .collect(),
        );
    }
    for k in ["answer", "options", "media"] {
        if !q[k].is_array() {
            q[k] = json!([])
        }
    }
    q["mediaRequired"] = json!(b["mediaRequired"]
        .as_bool()
        .unwrap_or_else(|| q.yes("mediaRequired")));
    Ok(q)
}
pub fn check_media(db: &Store, user: &str, q: &V, bank: &str) -> Result<()> {
    for m in q.arr("media") {
        let f = db.get("files", m.s("fileId"))?;
        if f.is_null()
            || f.parent() != bank
            || !f
                .arr("media")
                .iter()
                .any(|x| x.id() == m.id() && x.yes("supported"))
        {
            return fail("配图不存在或不属于当前题库");
        }
        access(db, user, bank, true)?;
    }
    Ok(())
}
pub fn version(db: &Store, q: &V) -> Result<()> {
    db.put(
        "versions",
        q.clone()
            .patch(json!({"id":format!("{}:{}",q.id(),q.n("version")),"questionId":q.id()})),
    )?;
    Ok(())
}
fn summaries(db: &Store, user: &str) -> Result<V> {
    let banks = visible(db, user)?;
    let mut by_bank = HashMap::<String, Vec<V>>::new();
    for q in db.catalog(&banks.iter().map(Record::id).collect::<Vec<_>>(), true)? {
        by_bank.entry(q.parent().to_string()).or_default().push(q);
    }
    let mut stmt=db.db.prepare_cached("SELECT json_extract(data,'$.question.parent') bank, count(DISTINCT json_extract(data,'$.questionId')) FROM records INDEXED BY attempts_independent WHERE kind='attempts' AND json_extract(data,'$.answered')=1 AND json_extract(data,'$.independent')=1 AND owner=? GROUP BY bank")?;
    let learned = stmt
        .query_map([user], |r| {
            Ok((
                r.get::<_, Option<String>>(0)?.unwrap_or_default(),
                r.get::<_, usize>(1)?,
            ))
        })?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;
    Ok(V::Array(
        banks
            .into_iter()
            .map(|mut bank| {
                let mut qs = by_bank.remove(bank.id()).unwrap_or_default();
                qs.sort_by(question_order);
                bank["chapters"] = json!(unique(qs.iter().map(|q| q.s("chapter").into())));
                qs.retain(|q| q["status"] == "confirmed");
                bank["activeChapters"] = json!(unique(qs.iter().map(|q| q.s("chapter").into())));
                bank["questionCount"] = json!(qs.len());
                bank["learned"] = json!(learned.get(bank.id()).copied().unwrap_or_default());
                bank["canEdit"] = json!(bank.owner() == user);
                bank
            })
            .collect(),
    ))
}
fn question(db: &Store, user: &str, id: &str, edit: bool) -> Result<V> {
    let q = db.get("questions", id)?;
    if q.is_null() {
        return Err(missing("题目不存在"));
    }
    access(db, user, q.parent(), edit)?;
    Ok(q)
}
pub fn route(db: &Store, c: &Call) -> Result<V> {
    let user = c.authenticated()?;
    let b = c.body;
    match (c.method, c.path) {
        ("GET", ["banks"]) => summaries(db, user),
        ("POST", ["banks"]) => {
            fields(b)?;
            let name = cut(&b["name"], 100);
            db.put("banks",json!({"owner":user,"name":if name.trim().is_empty(){"新题库"}else{name.trim()},"shared":[],"archived":false,"created":db.now()}))
        }
        ("PUT", ["banks", id]) => {
            let mut bank = access(db, user, id, true)?;
            fields(b)?;
            let name = cut(&b["name"], 100);
            if !name.trim().is_empty() {
                bank["name"] = json!(name.trim())
            }
            if b.has("archived") {
                bank["archived"] = json!(b.yes("archived"))
            }
            if b.has("shared") {
                if !b["shared"].is_array() {
                    return fail("分享成员格式错误");
                }
                let mut shared = vec![];
                for id in unique(strings(&b["shared"])) {
                    let other = db.get("users", &id)?;
                    if id != user && !other.is_null() && !other.yes("disabled") {
                        shared.push(id)
                    }
                }
                bank["shared"] = json!(shared);
            }
            db.put("banks", bank)
        }
        ("GET", ["banks", id, "questions"]) => {
            let can_edit = access(db, user, id, false)?.owner() == user;
            let edit = can_edit && c.query["edit"] == "1";
            let favorites = db
                .mine("personal", user)?
                .into_iter()
                .filter(|p| p.yes("favorite"))
                .map(|p| p.parent().to_owned())
                .collect::<HashSet<_>>();
            Ok(V::Array(
                db.children("questions", id)?
                    .into_iter()
                    .map(|q| {
                        let mut q = if edit { q } else { safe(q) };
                        q["favorite"] = json!(favorites.contains(q.id()));
                        q["canEdit"] = json!(can_edit);
                        q
                    })
                    .collect(),
            ))
        }
        ("POST", ["banks", id, "questions"]) => {
            access(db, user, id, true)?;
            let q = clean(
                b,
                json!({"id":uid(),"owner":user,"parent":id,"version":1,"source":[],"sourceText":"人工创建","answerSource":"manual","status":"confirmed","order":db.now(),"created":db.now()}),
            )?;
            check_media(db, user, &q, id)?;
            let issues = problems(&q);
            if !issues.is_empty() {
                return fail(issues.join("；"));
            }
            db.tx(|| {
                version(db, &q)?;
                db.put("questions", q)
            })
        }
        ("PUT", ["questions", id]) => {
            let old = question(db, user, id, true)?;
            fields(b)?;
            if b["version"] != old["version"] {
                return reject(409, "题目已被修改，请刷新后重试");
            }
            let mut q = clean(b, old)?;
            check_media(db, user, &q, q.parent())?;
            q["status"] = json!(if b["status"] == "disabled" {
                "disabled"
            } else {
                "confirmed"
            });
            let issues = problems(&q);
            if q["status"] == "confirmed" && !issues.is_empty() {
                return fail(issues.join("；"));
            }
            q["version"] = json!(q.n("version").saturating_add(1));
            q["updated"] = json!(db.now());
            q["answerSource"] = json!(if b["answerSource"] == "source" {
                "source"
            } else {
                "manual"
            });
            db.tx(|| {
                version(db, &q)?;
                db.put("questions", q)
            })
        }
        ("POST", ["questions", id, "reveal"]) => {
            let q = question(db, user, id, false)?;
            expose(db, user, id)?;
            Ok(q)
        }
        ("GET" | "PUT", ["questions", id, "personal"]) => {
            question(db, user, id, false)?;
            let key = format!("{user}:{id}");
            let mut p = db.get("personal", &key)?;
            if p.is_null() {
                p = json!({"note":"","reason":"","favorite":false})
            }
            if c.method == "PUT" {
                fields(b)?;
                for (key, len) in [("note", 20000), ("reason", 100)] {
                    if !b[key].is_null() {
                        p[key] = json!(cut(&b[key], len))
                    } else if p[key].is_null() {
                        p[key] = json!("")
                    }
                }
                p["favorite"] = json!(b["favorite"].as_bool().unwrap_or_else(|| p.yes("favorite")));
                p = db.put(
                    "personal",
                    p.patch(json!({"id":key,"owner":user,"parent":id})),
                )?;
            }
            Ok(personal_summary(p))
        }
        ("POST", ["questions", id, "feedback"]) => {
            let q = question(db, user, id, false)?;
            db.put("feedback",json!({"owner":user,"parent":q.parent(),"questionId":id,"text":cut(&b["text"],2000),"created":db.now(),"resolved":false}))
        }
        ("GET", ["feedback"]) => {
            let mut feedback = vec![];
            for f in db.all("feedback")? {
                if f.owner() == user || db.get("banks", f.parent())?.owner() == user {
                    feedback.push(f)
                }
            }
            Ok(V::Array(feedback))
        }
        ("PUT", ["feedback", id]) => {
            let f = db.get("feedback", id)?;
            if f.is_null() {
                return Err(missing("反馈不存在"));
            }
            access(db, user, f.parent(), true)?;
            db.put("feedback", f.patch(json!({"resolved":true})))
        }
        _ => Err(missing("接口不存在")),
    }
}
