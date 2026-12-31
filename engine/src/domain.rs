//! Selection, exam allocation, grading and the review calendar have no HTTP dependencies.
use crate::common::*;
use chrono::{DateTime, Days, NaiveDate};
use rand::seq::SliceRandom;
const INTERVALS: [u64; 5] = [1, 3, 7, 14, 30];
pub const TYPES: [&str; 3] = ["single", "multi", "judge"];

pub fn day(time: i64) -> String {
    DateTime::from_timestamp_millis(time.saturating_add(8 * 3_600_000))
        .unwrap_or_default()
        .date_naive()
        .to_string()
}
pub fn add_days(date: &str, n: u64) -> String {
    NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .ok()
        .and_then(|d| d.checked_add_days(Days::new(n)))
        .unwrap_or_default()
        .to_string()
}
pub fn can_access(bank: &V, user: &str, edit: bool) -> bool {
    !user.is_empty()
        && (bank.owner() == user || (!edit && bank.arr("shared").iter().any(|m| m == user)))
}
pub fn visible(db: &Store, user: &str) -> Result<Vec<V>> {
    Ok(db
        .all("banks")?
        .into_iter()
        .filter(|b| can_access(b, user, false))
        .collect())
}
pub fn access(db: &Store, user: &str, bank: &str, edit: bool) -> Result<V> {
    let b = db.get("banks", bank)?;
    if !can_access(&b, user, edit) {
        return reject(403, "没有访问该题库的权限");
    }
    Ok(b)
}
pub fn available(db: &Store, user: &str, q: &V) -> Result<bool> {
    let b = db.get("banks", q.parent())?;
    Ok(q["status"] == "confirmed" && can_access(&b, user, false) && !b.yes("archived"))
}
pub fn safe(q: V) -> V {
    q.without(&["answer", "explanation", "sourceText", "issues"])
}
pub fn problems(q: &V) -> Vec<&'static str> {
    let mut v = vec![];
    let options = q.arr("options");
    let answer = q.arr("answer");
    let ids = options.iter().map(Record::id).collect::<HashSet<_>>();
    if !TYPES.contains(&q.s("type")) {
        v.push("请选择支持的题型")
    }
    if q.s("stem").trim().is_empty() {
        v.push("题干不能为空")
    }
    if q["type"] != "judge" && options.len() < 2 {
        v.push("选项至少需要两项")
    }
    if options.iter().any(|o| o.s("text").trim().is_empty()) {
        v.push("选项内容不能为空")
    }
    if ids.len() != options.len() {
        v.push("选项标识重复")
    }
    if answer.is_empty() {
        v.push("缺少确认答案")
    }
    if q["type"] == "judge" {
        if answer.iter().any(|a| a != "true" && a != "false") {
            v.push("判断题答案无效")
        }
    } else if answer.iter().any(|a| !ids.contains(text(a))) {
        v.push("答案引用不存在的选项")
    }
    if q["type"] == "single" && answer.len() != 1 {
        v.push("单选题必须只有一个正确答案")
    }
    if re!(r"[（(]\s*(?:[A-H](?:[\s,，、]*[A-H])*|[√✓×✕Xx])\s*[）)]")
        .find_iter(q.s("stem"))
        .nth(1)
        .is_some()
    {
        v.push("疑似多个作答空位，请拆题或改写后确认")
    }
    if q.yes("mediaRequired") && q.arr("media").is_empty() {
        v.push("本题需要图片，请关联必要配图或明确确认无需配图")
    }
    v
}
pub fn expose(db: &Store, user: &str, q: &str) -> Result<()> {
    let key = format!("{user}:{q}:{}", day(db.now()));
    db.put("exposures", json!({"id":key,"owner":user,"parent":q}))?;
    Ok(())
}
pub fn grade(question: &V, selected: &[String]) -> bool {
    let mut a = selected.to_vec();
    a.sort_unstable();
    a.dedup();
    let mut b = strings(&question["answer"]);
    b.sort_unstable();
    !a.is_empty() && a == b
}
pub fn confidence(v: &V) -> &str {
    match v.s("confidence") {
        "guess" => "guess",
        "uncertain" => "uncertain",
        _ => "certain",
    }
}
pub fn review(user: &str, q: &str, date: &str) -> V {
    json!({"id":format!("{user}:{q}"),"owner":user,"parent":q,"stage":0,"due":add_days(date,1),
        "wrongCount":0,"wrongActive":false,"uncertain":false,"archived":false,
        "passDates":[],"lastPromote":null,"lastFailure":null})
}

/// Called in the same transaction as the session. A retried request must not
/// count twice or mark an independent answer as having been seen previously.
pub fn attempt(db: &Store, user: &str, q: &V, draft: &V, mode: &str, mutation: &str) -> Result<V> {
    let id = format!("{user}:{mutation}");
    let existing = db.get("attempts", &id)?;
    if !existing.is_null() {
        return Ok(existing);
    }
    let date = day(db.now());
    let key = format!("{user}:{}", q.id());
    let independent = db.get("exposures", &format!("{key}:{date}"))?.is_null();
    let selected = unique(strings(&draft["selected"]));
    let certain = confidence(draft) == "certain";
    let correct = grade(q, &selected);
    let answered = !selected.is_empty();
    let previous = independent && answered && db.answered(user, q.id())?;
    let duration = if mode == "practice" {
        number(&draft["duration"], 0.).clamp(0., 86400.)
    } else {
        0.
    };
    let record=db.put("attempts",json!({
        "id":id,"owner":user,"parent":q.id(),"questionId":q.id(),"question":q,"selected":selected,
        "confidence":confidence(draft),"mode":mode,"correct":correct,"answered":answered,
        "independent":independent,"first":independent&&answered&&!previous,"created":db.now(),
        "date":date,"duration":num(duration)
    }))?;
    if answered {
        let mut r = db.get("reviews", &key)?;
        if r.is_null() {
            r = review(user, q.id(), &date);
        }
        if !correct {
            r["wrongCount"] = json!(r.n("wrongCount").saturating_add(1));
            r["wrongActive"] = json!(true);
            r["archived"] = json!(false);
            r["passDates"] = json!([]);
        }
        if !certain {
            r["uncertain"] = json!(true);
            r["archived"] = json!(false);
        }
        if independent {
            if !correct {
                r["stage"] = json!(0);
                r["due"] = json!(add_days(&date, 1));
                r["lastFailure"] = json!(date);
            } else if !certain {
                r["due"] = json!(add_days(&date, 1));
            } else {
                let mut stage = r.n("stage").clamp(0, 4) as usize;
                if previous && r["lastPromote"] != date && r["lastFailure"] != date {
                    stage = (stage + 1).min(4);
                    r["stage"] = json!(stage);
                    r["lastPromote"] = json!(date);
                }
                r["due"] = json!(add_days(&date, INTERVALS[stage]));
                r["uncertain"] = json!(false);
                let mut dates = strings(&r["passDates"]);
                dates.push(date.clone());
                r["passDates"] = json!(unique(dates));
                if r.yes("wrongActive") && r.arr("passDates").len() >= 2 {
                    r["archived"] = json!(true);
                    r["wrongActive"] = json!(false);
                }
            }
        }
        r["lastAttempt"] = json!(db.now());
        db.put("reviews", r)?;
    }
    expose(db, user, q.id())?;
    Ok(record)
}
pub fn select(db: &Store, user: &str, b: &V, preview: bool) -> Result<Vec<V>> {
    let chosen: HashSet<String> = strings(&b["bankIds"])
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect();
    let banks = visible(db, user)?;
    let ids = banks
        .iter()
        .filter(|x| !x.yes("archived") && (chosen.is_empty() || chosen.contains(x.id())))
        .map(Record::id)
        .collect::<Vec<_>>();
    let chapters = strings(&b["chapters"]).into_iter().collect::<HashSet<_>>();
    let wanted = strings(&b["questionIds"])
        .into_iter()
        .collect::<HashSet<_>>();
    let mut qs = db.catalog(&ids, preview)?;
    qs.retain(|q| {
        q["status"] == "confirmed"
            && (wanted.is_empty() || wanted.contains(q.id()))
            && (chapters.is_empty() || chapters.contains(q.s("chapter")))
            && if b["types"].is_array() {
                b.arr("types").contains(&q["type"])
            } else {
                TYPES.contains(&q.s("type"))
            }
    });
    let filter = b.s("filter");
    let mut due = HashMap::new();
    match filter {
        "favorite" => {
            let favorites = db
                .mine("personal", user)?
                .into_iter()
                .filter(|q| q.yes("favorite"))
                .map(|q| q.parent().to_owned())
                .collect::<HashSet<_>>();
            qs.retain(|q| favorites.contains(q.id()))
        }
        "new" => {
            let mut stmt=db.db.prepare_cached("SELECT DISTINCT json_extract(data,'$.questionId') FROM records INDEXED BY attempts_by_day WHERE kind='attempts' AND json_extract(data,'$.answered')=1 AND owner=?")?;
            let done = stmt
                .query_map([user], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<HashSet<_>>>()?;
            qs.retain(|q| !done.contains(q.id()));
        }
        "wrong" | "uncertain" | "due" => {
            let today = day(db.now());
            for r in db.mine("reviews", user)? {
                if match filter {
                    "wrong" => r.yes("wrongActive"),
                    "uncertain" => r.yes("uncertain") && !r.yes("archived"),
                    _ => r.s("due") <= today.as_str(),
                } {
                    due.insert(r.parent().to_owned(), r.s("due").to_owned());
                }
            }
            qs.retain(|q| due.contains_key(q.id()));
        }
        _ => {}
    }
    if !preview {
        if b["random"] == false {
            qs.sort_by(question_order)
        } else {
            qs.shuffle(&mut rand::thread_rng())
        }
        if filter == "due" {
            qs.sort_by(|a, b| due.get(a.id()).cmp(&due.get(b.id())))
        }
    }
    Ok(qs)
}
pub fn build_exam(db: &Store, user: &str, b: &V, preview: bool) -> Result<V> {
    let criteria = b.clone().patch(json!({"filter":null,"random":true}));
    let pool = select(db, user, &criteria, preview)?;
    let seconds = [45., 90., 20.];
    let mut weights = [20., 5., 10.];
    let mut points = json!({});
    for (i, t) in TYPES.iter().copied().enumerate() {
        let value = &b["counts"][t];
        if !value.is_null() {
            weights[i] = value
                .as_f64()
                .or_else(|| text(value).parse().ok())
                .filter(|v| v.is_finite())
                .ok_or_else(|| bad("题数或比例必须为有效数字"))?
                .floor()
                .max(0.)
        }
        if b["types"].is_array() && !b.arr("types").iter().any(|x| x == t) {
            weights[i] = 0.
        }
        points[t] = num(number(&b["points"][t], [2., 6., 3.][i]).max(1.));
    }
    let mut counts = weights.map(|n| n as usize);
    let minutes = number(&b["minutes"], 30.).clamp(1., 300.);
    if b["mode"] == "time" {
        let total = weights.iter().sum::<f64>();
        if total == 0. {
            return fail("至少选择一种题型");
        }
        if !total.is_finite() {
            return fail("题数或比例必须为有效数字");
        }
        let per = (0..3).map(|i| weights[i] / total * seconds[i]).sum::<f64>();
        let n = (minutes * 60. * 0.9 / per).floor() as usize;
        let raw = weights.map(|w| n as f64 * w / total);
        counts = raw.map(|v| v.floor() as usize);
        let mut order = [0, 1, 2];
        order.sort_by(|&a, &b| raw[b].fract().total_cmp(&raw[a].fract()));
        for i in order.iter().take(n.saturating_sub(counts.iter().sum())) {
            counts[*i] += 1;
        }
    }
    if counts.iter().copied().fold(0usize, usize::saturating_add) > 300 {
        return fail("每次考试最多300题");
    }
    let mut chosen = Vec::new();
    let mut shortages = vec![];
    let mut amounts = json!({});
    let mut estimated = 0.;
    let mut max_score = 0.;
    for (i, t) in TYPES.iter().copied().enumerate() {
        let required = counts[i];
        amounts[t] = json!(required);
        let items = pool.iter().filter(|q| q["type"] == t).collect::<Vec<_>>();
        if items.len() < required {
            shortages.push(json!({"type":t,"required":required,"available":items.len(),"missing":required-items.len()}))
        } else {
            chosen.extend_from_slice(&items[..required])
        }
        estimated += required as f64 * seconds[i];
        max_score += required as f64 * number(&points[t], 1.);
    }
    if !shortages.is_empty() {
        return Ok(json!({"ok":false,"shortages":shortages,"counts":amounts}));
    }
    if chosen.is_empty() {
        return fail("当前条件下没有可用题目");
    }
    let suggested = (estimated / 60. / 0.9).ceil();
    let duration = if b["mode"] == "time" {
        minutes
    } else {
        number(&b["finalMinutes"], suggested).clamp(1., 300.)
    };
    let mut out = json!({"ok":true,"counts":amounts,"points":points,"total":chosen.len(),"maxScore":num(max_score),"estimated":num(estimated),"suggested":num(suggested),"minutes":num(duration)});
    if !preview {
        chosen.shuffle(&mut rand::thread_rng());
        out["questions"] = json!(chosen)
    }
    Ok(out)
}
