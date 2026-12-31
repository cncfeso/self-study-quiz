//! Active and completed sessions. Local drafts use the same keys as v2.
//! A flush waits for the newest revision of every answer, including retries.
use super::*;

fn exam(a: &App) -> bool {
    a.page == "exam"
}
fn kind_path(a: &App) -> &'static str {
    if exam(a) {
        "exams"
    } else {
        "practices"
    }
}
fn path(a: &App) -> String {
    format!("/{}/{}", kind_path(a), a.id)
}
fn cache(a: &App) -> String {
    format!("quiz-drafts:{}:{}:{}", a.user.id(), kind_path(a), a.id)
}
fn finished(a: &App) -> bool {
    matches!(a.data["p"].s("status"), "submitted" | "completed")
}
fn each(a: &App) -> bool {
    !exam(a) && a.data["p"].s("feedback") == "each"
}
fn current(a: &App) -> &V {
    &a.data["p"]["questions"][a.ui.n("index") as usize]
}
fn result<'a>(a: &'a App, q: &V) -> &'a V {
    &a.data["p"]["results"][q.id()]
}
fn draft<'a>(a: &'a App, q: &V) -> &'a V {
    &a.ui["drafts"][q.id()]
}
fn selected<'a>(a: &'a App, q: &V) -> &'a [V] {
    let r = result(a, q);
    if r.is_null() {
        draft(a, q).arr("selected")
    } else {
        r.arr("selected")
    }
}
fn missed(a: &App, q: &V) -> bool {
    let r = result(a, q);
    r.yes("answered") && !r.yes("correct")
}
fn locked(a: &App) -> bool {
    a.busy || finished(a) || !result(a, current(a)).is_null() || exam(a) && a.ui.n("remaining") <= 0
}
fn some(map: &V) -> bool {
    map.as_object().is_some_and(|m| !m.is_empty())
}
fn remove(map: &mut V, key: &str) {
    if let Some(m) = map.as_object_mut() {
        m.remove(key);
    }
}
fn set_warning(a: &mut App) {
    a.ui["closeWarning"] = if finished(a) {
        V::Null
    } else if some(&a.ui["pending"]) || some(&a.ui["failed"]) {
        json!("有答案尚未保存，确定退出？")
    } else if exam(a) {
        json!("退出后考试仍会继续计时，到时自动交卷。确定退出？")
    } else {
        V::Null
    }
}
fn destination(a: &App) -> &str {
    let from = a.ui.s("from");
    if finished(a) && from == "/records?view=active" {
        "/records"
    } else if !from.is_empty() {
        from
    } else if finished(a) {
        "/records"
    } else if exam(a) {
        "/exams"
    } else {
        "/"
    }
}
fn leave(a: &mut App) {
    let path = destination(a).to_owned();
    a.navigate(path, true)
}
fn back_title(a: &App) -> &'static str {
    let path = destination(a);
    if path.starts_with("/reviews") {
        "错题本"
    } else if path.starts_with("/records") {
        "学习记录"
    } else if exam(a) {
        "模拟考试"
    } else {
        "练习"
    }
}
pub fn load(a: &mut App) {
    a.load(json!({"p":path(a)}))
}
fn set_clock(a: &mut App, e: &V) {
    let p = &a.data["p"];
    let ms = p.n("deadline").saturating_sub(p.n("serverTime")).max(0);
    a.ui["end"] = json!(e.n("perf").saturating_add(ms));
    a.ui["remaining"] = json!(ms.saturating_add(999) / 1000)
}
fn normalize(a: &mut App, e: &V) {
    if exam(a) {
        let p = &mut a.data["p"];
        if let V::Array(rs) = p["results"].take() {
            let mut map = json!({});
            for r in rs {
                let id = r.s("questionId").to_owned();
                map[id] = r
            }
            p["results"] = map;
        } else {
            p["results"] = json!({})
        }
        set_clock(a, e);
    }
    if finished(a) {
        a.busy = false;
        a.close();
        a.ui["failed"] = json!({});
        a.ui["pending"] = json!({});
        a.ui["flush"] = V::Null;
        a.ui["auto"] = V::Null;
        a.ui["syncError"] = V::Null;
        a.emit(json!({"op":"storage","key":cache(a),"remove":true}));
        a.emit(json!({"op":"scroll"}));
    }
    set_warning(a)
}
fn show_result(a: &mut App) {
    let q = current(a);
    let r = result(a, q);
    if !r.is_null() {
        let id = q.id().to_owned();
        let attempt = r.id().to_owned();
        notes::for_result(a, &id, &attempt)
    }
}
fn init(a: &mut App, stored: &V) {
    let p = &a.data["p"];
    let qs = p.arr("questions");
    let remote = &p[if exam(a) { "answers" } else { "drafts" }];
    let mut drafts = remote.clone();
    let mut retry = Vec::new();
    if !drafts.is_object() {
        drafts = json!({})
    }
    if !finished(a) {
        for q in qs {
            let id = q.id();
            let d = &stored["saved"][id];
            if d.is_object()
                && d["selected"].is_array()
                && d.n("revision") > remote[id].n("revision")
                && (exam(a) || p["results"][id].is_null())
            {
                drafts[id] = d.clone();
                retry.push(id.to_owned());
            }
        }
    }
    let fallback = stored.n("index") as usize;
    let fallback = if fallback < qs.len() { fallback } else { 0 };
    let unanswered = |q: &V| {
        if each(a) {
            p["results"][q.id()].is_null()
        } else {
            drafts[q.id()].arr("selected").is_empty()
        }
    };
    let returning = qs.iter().position(|q| q.id() == stored.s("question"));
    let i = returning.unwrap_or_else(|| {
        if !finished(a) && !unanswered(&qs[fallback]) {
            qs.iter().position(unanswered).unwrap_or(fallback)
        } else {
            fallback
        }
    });
    a.ui["index"] = json!(i);
    a.ui["drafts"] = drafts;
    a.loading = false;
    for id in retry {
        save(a, &id)
    }
    show_result(a);
    if returning.is_some() && !result(a, current(a)).is_null() {
        notes::open_ai(a);
        a.emit(json!({"op":"scroll","selector":".explain-tools","block":"center"}))
    }
    if !finished(a) {
        if exam(a) {
            a.later("sync", 15000);
            a.later("tick", 500)
        } else {
            a.later("practice-tick", 1000)
        }
    }
}
fn save(a: &mut App, id: &str) {
    let d = &a.ui["drafts"][id];
    let rev = d["revision"].clone();
    let body = d
        .choose(&["selected", "confidence", "marked", "revision", "duration"])
        .patch(json!({"questionId":id}));
    a.ui["pending"][id] = rev.clone();
    set_warning(a);
    a.emit(json!({"op":"fetch","method":"PUT","path":format!("{}/{}",path(a),if exam(a){"answers"}else{"draft"}),
        "body":body,"tag":"draft-saved","keepalive":true,"background":true,"latest":format!("draft-{id}"),"meta":{"id":id,"revision":rev}}))
}
fn change(a: &mut App, patch: V) {
    let q = current(a);
    let id = q.id().to_owned();
    let old = draft(a, q);
    let duration = a.ui["spent"].n(&id).max(old.n("duration"));
    let revision = a.now.max(old.n("revision").saturating_add(1));
    let d = json!({"selected":[],"confidence":"certain"})
        .patch(old.clone())
        .patch(patch)
        .patch(json!({"revision":revision,"duration":duration}));
    a.ui["drafts"][&id] = d;
    a.emit(json!({"op":"storage","key":cache(a),"value":a.ui["drafts"]}));
    save(a, &id)
}
fn after_save(a: &mut App, e: &V, ok: bool) {
    let id = e["meta"].id();
    if finished(a) || a.ui["pending"][id] != e["meta"]["revision"] {
        a.repaint = false;
        return;
    }
    remove(&mut a.ui["pending"], id);
    if ok {
        remove(&mut a.ui["failed"], id)
    } else {
        a.ui["failed"][id] = json!(true)
    }
    set_warning(a);
    drain(a);
}
fn flush(a: &mut App, next: &str) {
    if a.busy {
        return;
    }
    if finished(a) {
        if next == "leave" {
            leave(a)
        }
        return;
    }
    a.busy = true;
    if !exam(a) {
        let q = current(a);
        let d = draft(a, q);
        if !d.is_null() && result(a, q).is_null() && a.ui["spent"].n(q.id()) > d.n("duration") {
            change(a, json!({}))
        }
    }
    a.ui["flush"] = json!(next);
    a.ui["retried"] = json!(false);
    drain(a)
}
fn drain(a: &mut App) {
    if a.ui.s("flush").is_empty() || some(&a.ui["pending"]) {
        return;
    }
    if some(&a.ui["failed"]) {
        if !a.ui.yes("retried") {
            a.ui["retried"] = json!(true);
            let retry = a.ui["failed"]
                .as_object()
                .unwrap()
                .keys()
                .cloned()
                .collect::<Vec<_>>();
            for id in retry {
                save(a, &id)
            }
        } else {
            a.ui["flush"] = V::Null;
            a.busy = false;
            a.notice("还有答案未保存，请重试", true)
        }
        return;
    }
    let next = a.ui["flush"].take();
    match text(&next) {
        "leave" => leave(a),
        "again" => {
            a.busy = false;
            if exam(a) {
                sync(a)
            }
        }
        mode => {
            let body = if exam(a) {
                json!({})
            } else {
                json!({"finish":mode=="all","questionId":current(a).id()})
            };
            a.ui["submitting"] = json!(true);
            a.request("submitted", "POST", format!("{}/submit", path(a)), body)
        }
    }
}
fn step(a: &mut App, i: i64) {
    if a.busy || i < 0 || i as usize >= a.data["p"].arr("questions").len() {
        return;
    }
    a.ui["index"] = json!(i);
    a.close();
    notes::reset_chat(a);
    a.emit(json!({"op":"storage","key":format!("{}:index",cache(a)),"value":i}));
    a.emit(json!({"op":"scroll"}));
    a.emit(json!({"op":"focus","selector":".question-stem"}));
    a.emit(json!({"op":"scroll","selector":".answer-numbers .current"}));
    show_result(a);
}
fn sync(a: &mut App) {
    if finished(a) || !exam(a) {
        return;
    }
    a.emit(json!({"op":"fetch","method":"GET","path":path(a),"tag":"synced","latest":"exam-sync","background":true}))
}
fn clock_string(left: i64) -> String {
    format!("{:02}:{:02}", left / 60, left % 60)
}
fn tick(a: &mut App, e: &V) {
    if finished(a) || !exam(a) {
        a.repaint = false;
        return;
    }
    let ms = a.ui.n("end").saturating_sub(e.n("perf")).max(0);
    let left = ms.saturating_add(999) / 1000;
    let old = a.ui.n("remaining");
    a.ui["remaining"] = json!(left);
    a.later("tick", if left == 0 { 1500 } else { 500 });
    if left == 0 && !a.ui.yes("submitting") {
        a.ui["auto"] = json!(true);
        a.ui["submitting"] = json!(true);
        a.request(
            "submitted",
            "POST",
            format!("{}/submit", path(a)),
            json!({}),
        )
    } else {
        if left != old {
            a.emit(json!({"op":"clock","value":clock_string(left),"danger":left<300}))
        }
        a.repaint = false
    }
}
pub fn event(a: &mut App, e: &V) {
    let act = e.s("action");
    let data = &e["data"];
    let v = e.s("value");
    let i = a.ui.n("index");
    let q = current(a);
    match act {
        "loaded" => {
            if a.data["p"].arr("questions").is_empty() {
                a.error = "此记录没有可用的题目。".into();
                return;
            }
            a.ui["from"] = e["from"].clone();
            normalize(a, e);
            a.loading = true;
            a.emit(json!({"op":"storage","key":cache(a),"read":true,"tag":"stored"}))
        }
        "stored" => init(a, data),
        "step" => step(a, i + e.n("value")),
        "jump" => step(a, e.n("index")),
        "jump-wrong" => {
            let qs = a.data["p"].arr("questions");
            if let Some((idx, _)) = qs
                .iter()
                .enumerate()
                .cycle()
                .skip(i as usize + 1)
                .take(qs.len())
                .find(|(_, x)| missed(a, x))
            {
                step(a, idx as i64)
            }
        }
        "answer" if !locked(a) => {
            let mut ids = draft(a, q)["selected"].clone();
            if q.s("type") == "multi" {
                toggle(&mut ids, v)
            } else {
                ids = json!([v])
            }
            change(a, json!({"selected":ids}))
        }
        "mark" if !locked(a) => change(a, json!({"marked":!draft(a,q).yes("marked")})),
        "confidence" if !locked(a) => change(a, json!({"confidence":v})),
        "draft-saved" => after_save(a, e, true),
        "practice-tick" => {
            if !finished(a) {
                if !e.yes("hidden") && e.yes("active") && !q.is_null() && result(a, q).is_null() {
                    let id = q.id().to_owned();
                    let spent = a.ui["spent"].n(&id).max(draft(a, q).n("duration"));
                    a.ui["spent"][id] = json!(spent.saturating_add(1))
                }
                a.later("practice-tick", 1000)
            }
            a.repaint = false
        }
        "tick" => tick(a, e),
        "sync" | "visible" if exam(a) && !finished(a) && !q.is_null() => {
            if !e.yes("hidden") {
                sync(a)
            }
            a.later("sync", 15000);
            a.repaint = false
        }
        "synced" if !finished(a) => {
            a.ui["syncError"] = V::Null;
            if data.s("status") == "submitted" {
                a.data["p"] = data.clone();
                normalize(a, e);
                show_result(a)
            } else {
                a.data["p"]["serverTime"] = data["serverTime"].clone();
                set_clock(a, e)
            }
        }
        "sheet" => a.open("sheet"),
        "exit" if exam(a) && !finished(a) => a.open("leaving"),
        "leave" | "exit" => flush(a, "leave"),
        "retry-save" => flush(a, "again"),
        "submit-one" => flush(a, "one"),
        "submit-all" => flush(a, "all"),
        "check-all" => a.open("confirm-all"),
        "return-check" => {
            a.close();
            if let Some(idx) = a.data["p"]
                .arr("questions")
                .iter()
                .position(|q| selected(a, q).is_empty())
            {
                step(a, idx as i64)
            }
        }
        "submitted" => {
            a.ui["submitting"] = V::Null;
            a.close();
            a.data["p"] = data.clone();
            normalize(a, e);
            show_result(a);
            if !finished(a) {
                a.emit(json!({"op":"scroll","selector":".explanation"}))
            }
        }
        "input" if e.s("key") == "message" => a.repaint = false,
        _ => {}
    }
}
pub fn error(a: &mut App, e: &V) -> bool {
    match e.s("action") {
        "draft-saved" => after_save(a, e, false),
        "synced" => a.ui["syncError"] = e["error"].clone(),
        "submitted" => {
            a.ui["submitting"] = V::Null;
            if a.ui.yes("auto") {
                a.ui["syncError"] = e["error"].clone();
                sync(a)
            } else {
                a.notice(e.s("error"), true)
            }
        }
        _ => return false,
    }
    true
}

fn sheet(a: &App, answered: usize, right: usize) -> Markup {
    let done = finished(a);
    let p = &a.data["p"];
    let qs = p.arr("questions");
    html! {div.answer-content{
        div.row.between{h3{"答题卡"}span{(if done{"答对"}else{"已答"})" "(if done{right}else{answered})" / "(qs.len())}}
        div.answer-numbers{
            @for (i,q) in qs.iter().enumerate(){
                @let r=result(a,q);
                @let mark=if exam(a)&&done{p["answers"][q.id()].yes("marked")}else{draft(a,q).yes("marked")};
                @let here=i==a.ui.n("index") as usize;
                @let (state,label)=if r.is_null(){
                    if selected(a,q).is_empty(){("","未答")}else{("answered","已答")}
                }else if !r.yes("answered"){("blank","未答")}else if r.yes("correct"){("right","正确")}else{("wrong","错误")};
                button class=(format!("{}{}{}",if here{"current "}else{""},state,if mark{" marked"}else{""}))
                    aria-label=(format!("第{}题，{label}{}",i+1,if mark{"，已标记"}else{""}))
                    aria-current=[here.then_some("step")] data-do="jump" data-index=(i) disabled[a.busy]{
                    (i+1)@if state=="right"{(icon("Check"))}@else if state=="wrong"{(icon("X"))}
                }
            }
        }
        div.legend{
            span{i{}"未答"}@if !done{span{i.answered{}"已答"}}
            @if done||each(a){span{(icon("Check"))"正确"}span{(icon("X"))"错误"}}
            span{i.marked{}"标记"}
        }
    }}
}
fn answer_text(q: &V, ids: &[V]) -> String {
    if ids.is_empty() {
        return "未作答".into();
    }
    ids.iter()
        .map(|id| {
            if q.s("type") == "judge" {
                return if id == "true" {
                    "A（正确）".into()
                } else {
                    "B（错误）".into()
                };
            }
            q.arr("options")
                .iter()
                .position(|o| o["id"] == *id)
                .map(|i| ((65 + i as u8) as char).to_string())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join("、")
}
fn options(q: &V, ids: &[V], lock: bool, result: bool) -> Markup {
    let tf = json!([{"id":"true","text":"正确"},{"id":"false","text":"错误"}]);
    let opts = if q.s("type") == "judge" {
        list(&tf)
    } else {
        q.arr("options")
    };
    html! {div.answer-options role="group" aria-label="题目选项"{
        @for (i,o) in opts.iter().enumerate(){
            @let yes=ids.contains(&o["id"]);@let right=q.arr("answer").contains(&o["id"]);
            button.answer-option.selected[yes].correct[result&&right].incorrect[result&&!right&&yes]
                disabled[lock] aria-pressed=(if yes{"true"}else{"false"}) data-do="answer" data-val=(o.id()){
                span.option-letter{((65+i as u8) as char)}
                span{(o.s("text"))}
                @if result&&right{(icon("CheckCircle2"))}@else if result&&yes{(icon("X"))}
            }
        }
    }}
}
fn report(a: &App) -> Markup {
    let p = &a.data["p"];
    let qs = p.arr("questions");
    let results = qs.iter().map(|q| result(a, q)).collect::<Vec<_>>();
    let unanswered = results.iter().filter(|r| !r.yes("answered")).count();
    let seconds = if exam(a) {
        ((p.n("submitted") - p.n("start")).max(0) + 500) / 1000
    } else {
        results.iter().map(|r| r.n("duration")).sum::<i64>()
    };
    let mut keys = TYPES.to_vec();
    for q in qs {
        let ch = q.s("chapter");
        if !keys.contains(&ch) {
            keys.push(ch)
        }
    }
    html! {details.card.report-detail{
        summary{"本次学习报告 · 未答 "(unanswered)" 题 · 用时 "(seconds/60)" 分 "(seconds%60)" 秒"}
        @if exam(a){p{
            "按总分60%参考及格线：" (if decimal(&p["score"])>=0.6*decimal(&p["maxScore"]){"达到参考线"}else{"继续巩固"})
            @if p.yes("networkLate"){" · 本次由主机到时结算，使用截止前保存的答案"}
        }}
        div.report-table{
            div{strong{"题型 / 章节"}strong{"正确 / 题数"}strong{"未答"}}
            @for key in keys{
                @let rs=results.iter().filter(|r|r["question"].s("type")==key||r["question"].s("chapter")==key).collect::<Vec<_>>();
                @if !rs.is_empty(){
                    div{span{(if TYPES.contains(&key){kind(key)}else{key})}
                        span{(rs.iter().filter(|r|r.yes("correct")).count())" / "(rs.len())}
                        span{(rs.iter().filter(|r|!r.yes("answered")).count())}
                    }
                }
            }
        }
        p.small.muted{"未答计零分，可在错题本的「未答」中补练。"}
    }}
}
fn explain(a: &App, r: &V, q: &V) -> Markup {
    let right = r.yes("correct");
    html! {section.explanation.right[right].wrong[!right]{
        h3{(if !r.yes("answered"){"未作答"}else if right{"回答正确"}else{"回答错误"})}
        p.answer-summary{
            span{"正确答案 " strong{(answer_text(q,q.arr("answer")))}}
            @if !right&&r.yes("answered"){span{"你的答案 " strong{(answer_text(q,r.arr("selected")))}}}
        }
        @if !q.s("explanation").is_empty(){p.source-text{(q.s("explanation"))}}
        @if !r.yes("independent"){p.small.muted{"今天已作答或看过答案，本次不推进复习。"}}
        div.row.wrap.explain-tools{
            button.text data-do="note" data-id=(q.id()){(icon("NotebookPen"))"收藏与笔记"}
            button.text data-do="show-ai" aria-expanded=(if a.ui.yes("aiOpen"){"true"}else{"false"}){
                (icon("MessageSquare"))"AI 讲解"(icon("ChevronDown"))
            }
            button.text data-do="feedback" data-id=(q.id()){"反馈问题"}
        }
        (notes::saved(a,q.id(),q.n("version"),&V::Null))
        (notes::chat(a))
    }}
}
pub fn render(a: &App) -> Markup {
    let p = &a.data["p"];
    let qs = p.arr("questions");
    let n = qs.len();
    let i = a.ui.n("index") as usize;
    if n == 0 || i >= n {
        return loading("无法读取题目");
    }
    let q = current(a);
    let r = result(a, q);
    let d = draft(a, q);
    let ids = selected(a, q);
    let graded = !r.is_null();
    let rq = if r["question"].is_null() {
        q
    } else {
        &r["question"]
    };
    let done = finished(a);
    let exam = exam(a);
    let each = each(a);
    let last = i + 1 == n;
    let lock = locked(a);
    let left = a.ui.n("remaining");
    let answered = qs.iter().filter(|q| !selected(a, q).is_empty()).count();
    let right = qs.iter().filter(|q| result(a, q).yes("correct")).count();
    let wrong = qs.iter().filter(|q| missed(a, q)).count();
    let unanswered = qs.iter().position(|q| selected(a, q).is_empty());
    let next = if !last {
        i + 1
    } else {
        unanswered
            .or_else(|| qs.iter().position(|q| result(a, q).is_null()))
            .unwrap_or(i)
    };
    let end_label = if exam {
        "交卷"
    } else if each {
        "提前结束"
    } else {
        "提交整组"
    };
    let failed = some(&a.ui["failed"]);
    let pending = some(&a.ui["pending"]);
    let status = if a.ui.yes("auto") {
        "到时交卷确认中，请保持连接"
    } else if failed {
        "等待重新保存"
    } else if pending {
        "保存中…"
    } else {
        "已保存"
    };
    html! {div.study{
        header.focus-header{
            button.text data-do="exit" disabled[a.busy]{(icon("ArrowLeft"))@if done{"返回"(back_title(a))}@else{"保存退出"}}
            strong{(if exam{p.s("name")}else if each{"逐题练习"}else{"整组练习"})}
            div.row{
                @if exam&&!done{span.timer.danger[left<300]{(icon("Clock3"))span data-clock=""{(clock_string(left))}}}
                @if !done&&(!last||each){button.end-early disabled[a.busy] data-do="check-all"{(end_label)}}
            }
        }
        @if !done{
            div.progress.study-progress{i style=(format!("width:{}%",100.*answered as f64/n as f64)){}}
            @if failed||!a.ui.s("syncError").is_empty(){div.notice role="alert"{
                "连接异常，请重试保存。" button disabled[a.busy] data-do="retry-save"{"重试保存"}
            }}
        }@else{
            section.card.results{
                div.row.between.wrap{
                    div{
                        h2{@if exam{(val(&p["score"]))" / "(val(&p["maxScore"]))" 分"}@else{"练习完成"}}
                        p{"答对 "(right)" 题　答错 "(wrong)" 题　未答 "(n-answered)" 题"}
                    }
                    @if wrong>0&&(!missed(a,q)||wrong>1){button data-do="jump-wrong"{(if missed(a,q){"下一道错题"}else{"查看错题"})(icon("ArrowRight"))}}
                }
                (report(a))
            }
        }
        div.study-grid{
            section.card.question-workspace{
                div.row.between{
                    div.row.wrap{span.pill{(kind(q.s("type")))}span.muted.small{(q.s("chapter"))" · "(i+1)" / "(n)}}
                    @if !done&&!graded{
                        button.text disabled[lock] data-do="mark" aria-pressed=(if d.yes("marked"){"true"}else{"false"}){
                            (icon("Flag"))(if d.yes("marked"){"已标记"}else{"标记"})
                        }
                    }
                }
                h2.question-stem tabindex="-1"{(i+1)". "(q.s("stem"))}
                @if q.s("type")=="multi"{p.muted.small{"选出所有正确选项，少选、多选均不得分。"}}
                div.question-media{
                    @if q.yes("mediaMissing"){p.notice{"部分历史配图未随记录迁移，或当前账号无访问权，请回查自己的原题库。"}}
                    @for m in q.arr("media"){img src=(format!("/api/v1/files/{}/media/{}",m.s("fileId"),m.id())) alt="题目配图";}
                }
                (options(rq,ids,lock,graded))
                @if !done&&!graded{
                    div.confidence{
                        div.row.wrap role="group" aria-label="答题把握"{
                            span.small.muted{"把握"}
                            @for k in ["certain","uncertain","guess"]{
                                label.check-line{
                                    input type="radio" name="confidence" checked[d.s("confidence")==k||d.s("confidence").is_empty()&&k=="certain"] disabled[lock] data-change="confidence" value=(k);
                                    (feeling(k))
                                }
                            }
                        }
                        @if !exam{button.text data-do="note" data-id=(q.id()){(icon("Bookmark"))"收藏与笔记"}}
                    }
                }
                @if graded{(explain(a,r,rq))}
                footer.question-footer{
                    @if i>0{button.text data-do="step" data-val="-1" disabled[a.busy]{(icon("ArrowLeft"))"上一题"}}
                    @else{span{}}
                    button.text.mobile-card-toggle data-do="sheet"{(icon("LayoutGrid"))"答题卡"}
                    @if !done&&each&&!graded{
                        button.primary disabled[ids.is_empty()||a.busy] data-do="submit-one"{"提交本题"(icon("Check"))}
                    }@else if !done&&!each&&last{
                        button.primary disabled[a.busy] data-do="check-all"{(end_label)}
                    }@else if done&&last{
                        span.muted.small{@if n>1{"已到最后一题"}}
                    }@else{
                        button.primary disabled[a.busy] data-do="jump" data-index=(next){
                            (if !last{"下一题"}else if answered==n{"回到待提交题"}else{"回到未答题"})(icon("ArrowRight"))
                        }
                    }
                }
            }
            aside.card.answer-card{
                (sheet(a,answered,right))
                @if !done{div.save-state.small{p role="status"{(status)}p{"按字母键选择，← → 切换题目"}}}
            }
        }
        @if a.dialog=="sheet"{(modal("选择题号",false,sheet(a,answered,right)))}
        @if a.dialog=="leaving"{
            (modal("暂时离开考试？",false,html!{
                p{"进度会保存，倒计时仍会继续。到时会自动交卷。"}
                div.row.end{
                    button disabled[a.busy] data-do="leave"{"保存并离开"}
                    button.primary data-do="close"{"继续考试"}
                }
            }))
        }
        @if a.dialog=="confirm-all"{
            (modal(if exam{"确认交卷？"}else{"结束并批阅练习？"},false,html!{
                p{"共 "(n)" 题，已答 "(answered)" 题。"@if n>answered{"剩余 "(n-answered)" 题按未答处理。"}"提交后不能再修改答案。"}
                div.row.end{
                    button data-do="return-check"{(if unanswered.is_some(){"查看未答题"}else{"返回检查"})}
                    button.primary disabled[a.busy] data-do="submit-all"{(if exam{"确认交卷"}else{"确认提交"})}
                }
            }))
        }
    }}
}
