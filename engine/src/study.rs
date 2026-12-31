use crate::common::*;
use crate::domain::{attempt, available, build_exam, confidence, day, review, safe, select, TYPES};
use indexmap::IndexMap;
use rusqlite::OptionalExtension;

fn public_practice(mut p: V) -> V {
    let graded = p["status"] == "completed" || p["feedback"] == "each";
    if !graded {
        p["results"] = json!({})
    }
    let mut questions = p["questions"].take();
    if let Some(qs) = questions.as_array_mut() {
        for q in qs {
            if !graded || p["results"][q.id()].is_null() {
                *q = safe(q.take())
            }
        }
    }
    p["questions"] = questions;
    p
}
fn summary(p: &V) -> V {
    let qs = p.arr("questions");
    let results = &p["results"];
    let done = results.as_object().map_or(0, |m| m.len());
    let correct = results
        .as_object()
        .map_or(0, |m| m.values().filter(|r| r.yes("correct")).count());
    let answered = qs
        .iter()
        .filter(|q| {
            let attempt = results.get(q.id()).unwrap_or(&p["drafts"][q.id()]);
            !attempt.arr("selected").is_empty()
        })
        .count();
    let chapters = qs
        .first()
        .map(|q| q.s("chapter"))
        .filter(|chapter| qs.iter().all(|q| q.s("chapter") == *chapter));
    json!({"id":p.id(),"total":qs.len(),"done":done,"answered":answered,"correct":correct,
        "bankIds":unique(qs.iter().map(|q|q.parent().into())),"chapter":chapters,
        "filter":p["filter"].as_str().unwrap_or("all"),"feedback":p["feedback"],
        "updated":p.get("updated").unwrap_or(&p["created"]),"status":p["status"],"created":p["created"]})
}
fn practice_submit(db: &Store, user: &str, id: &str, b: &V) -> Result<V> {
    let mut p = db.owned("practices", id, user)?;
    if p["feedback"] == "group" && !b.yes("finish") {
        return fail("整组模式请完成后统一提交");
    }
    db.tx(|| {
        let mut results = p["results"].take();
        let mut found = false;
        for q in p
            .arr("questions")
            .iter()
            .filter(|q| b.yes("finish") || q["id"] == b["questionId"])
        {
            found = true;
            if results[q.id()].is_null() {
                let draft = &p["drafts"][q.id()];
                results[q.id()] =
                    attempt(db, user, q, draft, "practice", &format!("{id}:{}", q.id()))?;
            }
        }
        if !found {
            return fail("请选择当前题目");
        }
        if b.yes("finish")
            || results
                .as_object()
                .is_some_and(|m| m.len() == p.arr("questions").len())
        {
            p["status"] = json!("completed")
        }
        p["results"] = results;
        p["updated"] = json!(db.now());
        Ok(public_practice(db.put("practices", p)?))
    })
}
fn save(db: &Store, user: &str, id: &str, b: &V, exam: bool) -> Result<V> {
    let (kind, drafts) = if exam {
        ("exams", "answers")
    } else {
        ("practices", "drafts")
    };
    let mut p = db.owned(kind, id, user)?;
    let time = db.now();
    if exam && (p["status"] != "active" || p.n("deadline") <= time) {
        finalize(db, p)?;
        return reject(409, "考试已结束，截止后的修改不计入成绩");
    }
    if p["status"] != "active" {
        return fail("练习已结束");
    }
    let q = b.s("questionId");
    if !p.arr("questions").iter().any(|item| item.id() == q) {
        return fail(if exam {
            "试卷中没有此题"
        } else {
            "题目不在当前练习中"
        });
    }
    let old = &p[drafts][q];
    let revision = number(&b["revision"], 0.);
    let mut response = json!({"saved":true,"serverTime":time});
    if exam {
        response["deadline"] = p["deadline"].clone()
    }
    if (old.is_null() || revision > number(&old["revision"], 0.))
        && (exam || p["results"][q].is_null())
    {
        let selected = b
            .arr("selected")
            .iter()
            .take(20)
            .filter_map(|x| x.as_str())
            .collect::<Vec<_>>();
        let mut draft = json!({"marked":b.yes("marked"),"selected":selected,"confidence":confidence(b),"revision":num(revision)});
        if exam {
            draft["saved"] = json!(time)
        } else {
            p["updated"] = json!(time);
            draft["duration"] = num(number(&b["duration"], 0.).clamp(0., 86400.))
        }
        p[drafts][q] = draft;
        db.put(kind, p)?;
    }
    Ok(response)
}
fn exam_start(db: &Store, user: &str, b: &V) -> Result<V> {
    let mutation = cut(&b["mutationId"], 100);
    if mutation.is_empty() {
        return fail("缺少开考请求标识");
    }
    let key = format!("{user}:{mutation}");
    let old = db.get("examRequests", &key)?;
    if !old.is_null() {
        return Ok(json!({"id":old["examId"]}));
    }
    let result = build_exam(db, user, b, false)?;
    if !result.yes("ok") {
        let reasons = result
            .arr("shortages")
            .iter()
            .map(|s| {
                format!(
                    "{}需要{}，可用{}",
                    s.s("type"),
                    s.n("required"),
                    s.n("available")
                )
            })
            .collect::<Vec<_>>();
        return fail(format!("题量不足，请调整条件：{}", reasons.join("；")));
    }
    let now = db.now();
    let deadline = now + (number(&result["minutes"], 30.) * 60000.) as i64;
    let name = cut(&b["name"], 100);
    db.tx(||{
        let exam=db.put("exams",result.patch(json!({"owner":user,"name":if name.is_empty(){"计时模拟考试"}else{&name},"status":"active","start":now,"deadline":deadline,"answers":{},"passScore":num(number(&b["passScore"],60.))})))?;
        db.put("examRequests",json!({"id":key,"owner":user,"examId":exam.id()}))?;
        Ok(json!({"id":exam.id()}))
    })
}
pub fn finalize(db: &Store, exam: V) -> Result<V> {
    if exam["status"] == "submitted" {
        return Ok(exam);
    }
    db.tx(||{
        let current=db.get("exams",exam.id())?;
        if current.is_null(){return Err(missing("考试不存在"))}
        if current["status"]=="submitted"{return Ok(current)}
        let mut results=vec![];let mut score=0.;
        for q in current.arr("questions"){
            let a=attempt(db,current.owner(),q,&current["answers"][q.id()],"exam",&format!("{}:{}",current.id(),q.id()))?;
            if a.yes("correct"){score+=number(&current["points"][q.s("type")],0.)}
            results.push(a)
        }
        let now=db.now();
        let deadline=current.n("deadline");
        db.put("exams",current.patch(json!({"status":"submitted","results":results,"score":num(score),"submitted":now.min(deadline),"networkLate":now>deadline})))
    })
}
pub fn expire(db: &Store) -> Result<()> {
    for exam in db.records("SELECT data FROM records INDEXED BY exams_due WHERE kind='exams' AND json_extract(data,'$.status')='active' AND json_extract(data,'$.deadline')<=? ORDER BY updated DESC",[db.now()])?{
        finalize(db,exam)?;
    }
    Ok(())
}
fn review_lists(db: &Store, user: &str, overview: bool, only_unanswered: bool) -> Result<V> {
    // Keep only the newest snapshot and ten small metadata records per question.
    let mut recent = IndexMap::<String, (V, Vec<V>)>::new();
    let mut stmt = db.db.prepare_cached(
        "SELECT data FROM records WHERE kind='attempts' AND owner=? ORDER BY updated DESC",
    )?;
    let mut rows = stmt.query([user])?;
    while let Some(row) = rows.next()? {
        let a: V = row.get(0)?;
        let history = a.pick(&[
            "id",
            "answered",
            "correct",
            "confidence",
            "created",
            "independent",
        ]);
        let entry = recent
            .entry(a.s("questionId").to_owned())
            .or_insert_with(|| (a, vec![]));
        if entry.1.len() < 10 {
            entry.1.push(history)
        }
    }
    let mut unanswered = vec![];
    if overview || only_unanswered {
        for (id, (a, _)) in &recent {
            if a.yes("answered") {
                continue;
            }
            let mut q = db.get("questions", id)?;
            if q.is_null() {
                q = a["question"].clone()
            }
            unanswered.push(a.clone().patch(
                json!({"question":safe(a["question"].clone()),"paused":!available(db,user,&q)?}),
            ));
        }
    }
    if only_unanswered {
        return Ok(V::Array(unanswered));
    }
    let mut reviews = vec![];
    for mut r in db.mine("reviews", user)? {
        let mut q = db.get("questions", r.parent())?;
        let previous = recent.get(r.parent());
        if q.is_null() {
            if let Some((a, _)) = previous {
                q = a["question"].clone()
            }
        }
        let p = db.get("personal", &format!("{user}:{}", r.parent()))?;
        r["personal"] = crate::ai::personal_summary(p);
        r["paused"] = json!(!available(db, user, &q)?);
        r["question"] = safe(q);
        r["history"] = previous.map(|(_, h)| json!(h)).unwrap_or_else(|| json!([]));
        reviews.push(r)
    }
    Ok(if overview {
        json!({"reviews":reviews,"today":day(db.now()),"unanswered":unanswered})
    } else {
        V::Array(reviews)
    })
}
fn stats(db: &Store, user: &V, today_only: bool) -> Result<V> {
    let id = user.id();
    let today = day(db.now());
    let mut qs = select(db, id, &json!({}), true)?;
    let reviews = db.mine("reviews", id)?;
    let ids = qs.iter().map(Record::id).collect::<HashSet<_>>();
    let active = reviews
        .iter()
        .filter(|r| ids.contains(r.parent()))
        .collect::<Vec<_>>();
    let done:i64=db.db.query_row("SELECT count(*) FROM records INDEXED BY attempts_by_day WHERE kind='attempts' AND json_extract(data,'$.answered')=1 AND owner=? AND json_extract(data,'$.date')=?",[id,&today],|r|r.get(0))?;
    let exam:Option<V>=db.db.query_row("SELECT json_object('id',id,'name',json_extract(data,'$.name'),'deadline',json_extract(data,'$.deadline')) FROM records INDEXED BY exams_due WHERE kind='exams' AND json_extract(data,'$.status')='active' AND owner=? AND json_extract(data,'$.deadline')>? ORDER BY updated DESC LIMIT 1",rusqlite::params![id,db.now()],|r|r.get(0)).optional()?;
    let count: i64 = db.db.query_row(
        "SELECT count(*) FROM records WHERE kind='exams' AND owner=?",
        [id],
        |r| r.get(0),
    )?;
    let base = json!({"today":today,"todayDone":done,"goal":num(number(&user["dailyGoal"],20.)),
        "due":active.iter().filter(|r|r.s("due")<=today.as_str()).count(),"exams":count,"activeExam":exam});
    if today_only {
        return Ok(base);
    }
    let mut chapters = IndexMap::new();
    let mut learned = HashSet::new();
    let mut days = HashSet::new();
    let mut first = [0u64; 2];
    let mut review = [0u64; 2];
    let mut duration = 0.;
    qs.sort_by(question_order);
    for q in &qs {
        chapters
            .entry(q.s("chapter").to_owned())
            .or_insert([0u64; 3])[0] += 1;
    }
    let mut stmt=db.db.prepare_cached("SELECT json_extract(data,'$.questionId'),json_extract(data,'$.question.chapter'),json_extract(data,'$.date'),json_extract(data,'$.answered'),json_extract(data,'$.first'),json_extract(data,'$.independent'),json_extract(data,'$.correct'), CASE WHEN json_extract(data,'$.mode')='practice' THEN json_extract(data,'$.duration') ELSE 0 END FROM records WHERE kind='attempts' AND owner=?")?;
    let mut rows = stmt.query([id])?;
    while let Some(r) = rows.next()? {
        duration += r.get::<_, f64>(7).unwrap_or(0.);
        if !r.get::<_, bool>(3).unwrap_or(false) {
            continue;
        }
        days.insert(r.get::<_, String>(2).unwrap_or_default());
        let independent = r.get::<_, bool>(5).unwrap_or(false);
        let correct = r.get::<_, bool>(6).unwrap_or(false) as u64;
        if independent {
            learned.insert(r.get::<_, String>(0).unwrap_or_default());
        }
        if r.get::<_, bool>(4).unwrap_or(false) {
            first[0] += 1;
            first[1] += correct;
            if let Some(stat) = chapters.get_mut(&r.get::<_, String>(1).unwrap_or_default()) {
                stat[1] += 1;
                stat[2] += correct
            }
        } else if independent {
            review[0] += 1;
            review[1] += correct
        }
    }
    let chapter_rows=chapters.into_iter().map(|(name,[count,attempted,correct])|json!({"chapter":name,"count":count,"attempted":attempted,"correct":correct})).collect::<Vec<_>>();
    Ok(base.patch(json!({"overdue":active.iter().filter(|r|r.s("due")<today.as_str()).count(),"paused":reviews.len()-active.len(),
        "wrong":active.iter().filter(|r|r.yes("wrongActive")).count(),"uncertain":active.iter().filter(|r|r.yes("uncertain")).count(),
        "total":qs.len(),"learned":qs.iter().filter(|q|learned.contains(q.id())).count(),"first":{"total":first[0],"correct":first[1]},
        "review":{"total":review[0],"correct":review[1]},"duration":num(duration),"days":days.len(),"chapters":chapter_rows})))
}
pub fn route(db: &Store, c: &Call) -> Result<V> {
    let user = c.authenticated()?;
    let b = c.body;
    let active = c.query["active"] == "1";
    match (c.method, c.path) {
        ("POST", ["practices", "preview"]) => {
            let qs = select(db, user, fields(b)?, true)?;
            let mut counts = json!({});
            for t in TYPES {
                counts[t] = json!(qs.iter().filter(|q| q["type"] == t).count())
            }
            Ok(json!({"total":qs.len(),"counts":counts}))
        }
        ("POST", ["practices"]) => {
            let mut qs = select(db, user, fields(b)?, false)?;
            if qs.is_empty() {
                return fail("当前条件下没有可用题目");
            }
            qs.truncate(number(&b["count"], 20.).clamp(1., 300.) as usize);
            let filter = match b.s("filter") {
                f @ ("new" | "favorite" | "wrong" | "uncertain" | "due") => f,
                _ => "all",
            };
            let practice=db.put("practices",json!({"owner":user,"questions":qs,"filter":filter,"feedback":if b["feedback"]=="group"{"group"}else{"each"},
                "results":{},"drafts":{},"created":db.now(),"status":"active"}))?;
            Ok(json!(practice.id()))
        }
        ("GET", ["practices"]) => {
            let ps = if active {
                db.records("SELECT data FROM records WHERE kind='practices' AND json_extract(data,'$.status')='active' AND owner=? ORDER BY updated DESC",[user])?
            } else {
                db.mine("practices", user)?
            };
            Ok(V::Array(ps.iter().map(summary).collect()))
        }
        ("GET", ["practices", id]) => Ok(public_practice(db.owned("practices", id, user)?)),
        ("PUT", ["practices", id, "draft"]) => save(db, user, id, fields(b)?, false),
        ("POST", ["practices", id, "submit"]) => practice_submit(db, user, id, fields(b)?),
        ("POST", ["questions", id, "consolidate"]) => {
            if !available(db, user, &db.get("questions", id)?)? {
                return fail("题目暂不可用");
            }
            let old = db.get("reviews", &format!("{user}:{id}"))?;
            let date = day(db.now());
            db.put(
                "reviews",
                review(user, id, &date)
                    .patch(old)
                    .patch(json!({"uncertain":true,"due":date,"archived":false})),
            )
        }
        ("GET", ["unanswered"]) => review_lists(db, user, false, true),
        ("GET", ["reviews"]) => review_lists(db, user, c.query["overview"] == "1", false),
        ("PUT", ["reviews", id]) => {
            let r = db.get("reviews", &format!("{user}:{id}"))?;
            if r.is_null() {
                return Err(missing("复习记录不存在"));
            }
            let archived = fields(b)?["archived"]
                .as_bool()
                .unwrap_or_else(|| r.yes("archived"));
            let wrong =
                !archived && (r.yes("wrongActive") || r.yes("archived") && r.n("wrongCount") > 0);
            db.put(
                "reviews",
                r.patch(json!({"archived":archived,"wrongActive":wrong})),
            )
        }
        ("GET", ["stats"]) => stats(db, c.user, c.query["today"] == "1"),
        ("POST", ["exams", "preview"]) => build_exam(db, user, fields(b)?, true),
        ("POST", ["exams"]) => exam_start(db, user, fields(b)?),
        ("GET", ["exams"]) => {
            let exams = if active {
                db.records("SELECT data FROM records INDEXED BY exams_due WHERE kind='exams' AND json_extract(data,'$.status')='active' AND owner=? ORDER BY updated DESC",[user])?
            } else {
                db.mine("exams", user)?
            };
            Ok(V::Array(
                exams
                    .iter()
                    .map(|e| {
                        let mut o = e.pick(&[
                            "id",
                            "name",
                            "status",
                            "start",
                            "deadline",
                            "total",
                            "score",
                            "maxScore",
                            "submitted",
                        ]);
                        o["answered"] =
                            json!(e["answers"].as_object().map_or(0, |answers| answers
                                .values()
                                .filter(|d| !d.arr("selected").is_empty())
                                .count()));
                        o
                    })
                    .collect(),
            ))
        }
        ("GET", ["exams", id]) => {
            let mut e = db.owned("exams", id, user)?;
            if e["status"] == "active" && e.n("deadline") <= db.now() {
                e = finalize(db, e)?
            }
            if e["status"] != "submitted" {
                if let Some(qs) = e["questions"].as_array_mut() {
                    for q in qs {
                        *q = safe(q.take())
                    }
                }
            }
            e["serverTime"] = json!(db.now());
            Ok(e)
        }
        ("PUT", ["exams", id, "answers"]) => save(db, user, id, fields(b)?, true),
        ("POST", ["exams", id, "submit"]) => finalize(db, db.owned("exams", id, user)?),
        ("GET", ["templates"]) => Ok(V::Array(db.mine("templates", user)?)),
        ("POST", ["templates"]) => db.put(
            "templates",
            fields(b)?.clone().patch(json!({"id":uid(),"owner":user})),
        ),
        ("DELETE", ["templates", id]) => {
            db.owned("templates", id, user)?;
            db.del("templates", id)?;
            Ok(ok())
        }
        _ => Err(missing("接口不存在")),
    }
}
