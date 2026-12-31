use super::*;

pub fn load(a: &mut App) {
    if a.page == "exams" {
        a.load(json!({"banks":"/banks","active":"/exams?active=1","templates":"/templates"}))
    } else {
        a.load(json!({"banks":"/banks","active":"/practices?active=1","stats":"/stats?today=1"}))
    }
}
pub fn practice_title(p: &V, banks: &[V]) -> String {
    let names = p
        .arr("bankIds")
        .iter()
        .map(|id| by_id(banks, text(id)).s("name"))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>();
    let mut s = match names.as_slice() {
        [] => "练习".to_owned(),
        [one] => one.to_string(),
        [one, ..] => format!("{one} 等 {} 个题库", names.len()),
    };
    if !p.s("chapter").is_empty() {
        s.push_str(" · ");
        s.push_str(p.s("chapter"))
    }
    s
}
fn usable(a: &App) -> Vec<&V> {
    a.data
        .arr("banks")
        .iter()
        .filter(|b| !b.yes("archived") && b.n("questionCount") > 0)
        .collect()
}
fn chapters<'a>(banks: &[&'a V], ids: &[V]) -> Vec<&'a str> {
    let mut ch = vec![];
    for b in banks {
        if ids.is_empty() || ids.contains(&b["id"]) {
            for c in b.arr(if b.has("activeChapters") {
                "activeChapters"
            } else {
                "chapters"
            }) {
                if !ch.contains(&text(c)) {
                    ch.push(text(c))
                }
            }
        }
    }
    ch
}
fn scope(a: &App, banks: &[&V]) -> Markup {
    let f = &a.form;
    let chapters = chapters(banks, f.arr("bankIds"));
    html! {
        div.scope{
            @if banks.len()==1{
                div.only-bank{span{"题库"}strong{(banks[0].s("name"))}}
            }@else{
                label{"题库"
                    select aria-label="题库" data-bind="bank" {
                        option value="" selected[f.arr("bankIds").is_empty()]{"全部题库"}
                        @for b in banks{
                            option value=(b.id()) selected[f["bankIds"][0]==b["id"]]{(b.s("name"))"（"(b.n("questionCount"))" 题）"}
                        }
                    }
                }
            }
            @if chapters.len()<=1&&f.arr("chapters").is_empty(){
                div.only-bank{span{"章节"}strong{(chapters.first().copied().unwrap_or("全部章节"))}}
            }@else{
                label{"章节"
                    select aria-label="章节" data-bind="chapter" {
                        option value="" selected[f.arr("chapters").is_empty()]{"全部章节"}
                        @for chapter in chapters{option value=(chapter) selected[f["chapters"][0]==chapter]{(chapter)}}
                    }
                }
            }
        }
    }
}
fn exam_body(a: &App) -> V {
    a.form.choose(&[
        "name",
        "bankIds",
        "chapters",
        "mode",
        "minutes",
        "finalMinutes",
        "points",
        "counts",
        "types",
    ])
}
fn valid(a: &App) -> bool {
    let f = &a.form;
    a.ui["pool"]["counts"].is_object()
        && TYPES.iter().any(|t| f["counts"].n(t) > 0)
        && TYPES.iter().all(|&t| {
            let n = decimal(&f["counts"][t]);
            !val(&f["counts"][t]).is_empty()
                && (0.0..=300.).contains(&n)
                && n.fract() == 0.
                && (1.0..=100.).contains(&decimal(&f["points"][t]))
        })
}
fn preview(a: &mut App, pool: bool) {
    a.ui["previewError"] = V::Null;
    a.ui["paper"] = V::Null;
    a.ui["mutation"] = json!(a.uuid);
    if a.page == "practice" || pool {
        a.ui["pool"] = V::Null;
        let mut b = a.form.choose(&["bankIds", "chapters"]);
        if a.page == "practice" {
            b = b.patch(a.form.choose(&["types", "filter"]))
        }
        a.emit(json!({"op":"fetch","method":"POST","path":"/practices/preview","body":b,"tag":"pool","delay":160,"background":true,"latest":"preview"}))
    } else if valid(a) {
        a.emit(json!({"op":"fetch","method":"POST","path":"/exams/preview","body":exam_body(a),"tag":"paper","delay":160,"background":true,"latest":"preview"}))
    } else {
        a.emit(json!({"op":"cancel","latest":"preview"}))
    }
}
fn defaults(a: &mut App) {
    let mut counts = json!({});
    for (t, default) in TYPES.into_iter().zip([20, 5, 10]) {
        counts[t] = json!(a.ui["pool"]["counts"].n(t).min(default))
    }
    a.form["counts"] = counts;
}
fn loaded(a: &mut App) {
    let exam = a.page == "exams";
    let banks = usable(a);
    let preset = banks
        .iter()
        .find(|b| b.id() == a.query.s("bank"))
        .map(|b| b.id().to_owned());
    let ids = if let Some(id) = preset {
        json!([id])
    } else if banks.len() == 1 {
        json!([banks[0].id()])
    } else {
        json!([])
    };
    let none = banks.is_empty();
    let deadline = if exam {
        a.data["active"][0].n("deadline")
    } else {
        a.data["stats"]["activeExam"].n("deadline")
    };
    if deadline > 0 {
        a.later("refresh", (deadline - a.now + 300).clamp(5000, 60000))
    }
    if !a.ui.yes("init") {
        a.ui["init"] = json!(true);
        a.ui["fresh"] = json!(a.query.has("bank") || a.query.has("filter"));
        let filter_name = a.query.s("filter");
        a.form = json!({"bankIds":ids,"chapters":[],"types":TYPES,"filter":if filter(filter_name).is_empty(){"all"}else{filter_name},
            "count":"20","order":"random","feedback":"each","name":"模拟考试","mode":"count","minutes":30,"points":{"single":2,"multi":6,"judge":3}});
    }
    if none && !exam {
        a.loading = true;
        a.get("landing-jobs", "/imports")
    } else if !none {
        preview(a, true)
    }
}
fn count(a: &App) -> i64 {
    let n = decimal(&a.form["count"]);
    if (1.0..=300.).contains(&n) && n.fract() == 0. {
        (n as i64).min(a.ui["pool"].n("total"))
    } else {
        0
    }
}
fn template(a: &mut App, id: &str) {
    let t = by_id(a.data.arr("templates"), id);
    if t.is_null() {
        return;
    }
    let banks = usable(a);
    let available = chapters(&banks, t.arr("bankIds"));
    if t.arr("bankIds")
        .iter()
        .any(|x| !banks.iter().any(|b| b["id"] == *x))
        || t.arr("chapters")
            .iter()
            .any(|x| !available.contains(&text(x)))
    {
        a.form["template"] = V::Null;
        a.notice("模板中的题库或章节不可用，请重新选择范围。", true);
        return;
    }
    let mut f = t.choose(&[
        "name",
        "bankIds",
        "chapters",
        "minutes",
        "finalMinutes",
        "mode",
        "points",
        "counts",
    ]);
    if t.arr("bankIds").is_empty() && banks.len() == 1 {
        f["bankIds"] = json!([banks[0].id()])
    }
    if t["types"].is_array() && f["counts"].is_object() {
        for ty in TYPES {
            if !t.arr("types").iter().any(|x| x == ty) {
                f["counts"][ty] = json!(0)
            }
        }
    }
    a.form["finalMinutes"] = V::Null;
    a.form = a.form.take().patch(f);
    preview(a, true)
}
pub fn event(a: &mut App, e: &V) {
    let exam = a.page == "exams";
    let value = e.s("value");
    let data = &e["data"];
    match e.s("action") {
        "loaded" => loaded(a),
        "landing-jobs" => {
            a.loading = false;
            a.data["jobs"] = data.clone()
        }
        "fresh" => a.ui["fresh"] = json!(!a.ui.yes("fresh")),
        "pool" => {
            a.ui["pool"] = data.clone();
            if exam {
                if !a.form["counts"].is_object() {
                    defaults(a)
                }
                preview(a, false)
            }
        }
        "paper" => a.ui["paper"] = data.clone(),
        "preview" => preview(a, true),
        "input" => match e.s("key") {
            "bank" | "chapter" => {
                let bank = e.s("key") == "bank";
                if bank {
                    a.form["chapters"] = json!([])
                }
                a.form[if bank { "bankIds" } else { "chapters" }] = if value.is_empty() {
                    json!([])
                } else {
                    json!([value])
                };
                a.form["template"] = V::Null;
                a.form["counts"] = V::Null;
                preview(a, true)
            }
            "template" => template(a, value),
            "mode" => {
                defaults(a);
                preview(a, false)
            }
            "filter" => preview(a, true),
            "count" => a.ui["custom"] = json!(e.yes("typed")),
            "name" | "save" | "order" | "feedback" => {}
            k if k.starts_with("points.")
                || k.starts_with("counts.")
                || k == "minutes"
                || k == "finalMinutes" =>
            {
                preview(a, false)
            }
            _ => {}
        },
        "type" => {
            toggle(&mut a.form["types"], value);
            preview(a, true)
        }
        "practice-start" => {
            let n = count(a);
            if n < 1 {
                return;
            }
            let b = a
                .form
                .choose(&["bankIds", "chapters", "types", "filter", "feedback"])
                .patch(json!({"count":n,"random":a.form["order"]=="random"}));
            a.action("practice-open", "POST", "/practices", b);
        }
        "practice-open" => a.go(format!("/practice/{}", text(data))),
        "template-delete" => a.action(
            "template-deleted",
            "DELETE",
            format!("/templates/{}", a.form.s("template")),
            V::Null,
        ),
        "template-deleted" => {
            a.form["template"] = V::Null;
            a.reload()
        }
        "adjust-count" => {
            a.form["mode"] = json!("count");
            for t in TYPES {
                a.form["counts"][t] = json!(a.ui["paper"]["counts"]
                    .n(t)
                    .min(a.ui["pool"]["counts"].n(t)))
            }
            preview(a, false)
        }
        "exam-confirm" if a.ui["paper"].yes("ok") => a.open("exam-start"),
        "exam-start" if a.ui["paper"].yes("ok") => a.action(
            "exam-created",
            "POST",
            "/exams",
            exam_body(a).patch(json!({"mutationId":a.ui["mutation"]})),
        ),
        "exam-created" => {
            let dest = format!("/exams/{}", data.id());
            if a.form.yes("save") {
                a.ui["destination"] = json!(dest);
                a.action("template-saved", "POST", "/templates", exam_body(a))
            } else {
                a.go(dest)
            }
        }
        "template-saved" => {
            let dest = a.ui["destination"].take();
            a.go(text(&dest))
        }
        _ => {}
    }
}
pub fn error(a: &mut App, e: &V) -> bool {
    match e.s("action") {
        "paper" | "pool" => {
            a.ui["previewError"] = e["error"].clone();
            true
        }
        "landing-jobs" => {
            a.loading = false;
            a.error = e.s("error").into();
            true
        }
        "template-saved" => {
            a.notice("考试已开始，模板未保存", true);
            {
                let dest = a.ui["destination"].take();
                a.go(text(&dest))
            };
            true
        }
        _ => false,
    }
}
fn resume(a: &App, p: &V, exam: bool) -> Markup {
    let url = if exam { "/exams/" } else { "/practice/" };
    let answered = p.n("answered");
    let total = p.n("total");
    html! {
        section.resume.card{
            div.row.muted{(icon("Clock3"))(if exam{"考试进行中"}else{"上次练习"})}
            h2{(if exam{p.s("name").to_owned()}else{practice_title(p,a.data.arr("banks"))})}
            div.progress{i style=(format!("width:{}%",100.*answered as f64/total.max(1) as f64)){}}
            div.row.between.wrap{
                p{"已答 "(answered)" / "(total)" 题"}
                p.muted{@if exam{(a.date(p.n("deadline")))" 截止"}@else{(if p["feedback"]=="group"{"整组批阅"}else{"逐题批阅"})" · "(a.date(p.n("updated")))}}
            }
            div.row.wrap{
                a.button.primary.tall href=(format!("{url}{}",p.id())){(if exam{"继续考试"}else{"继续练习"})(icon("ArrowRight"))}
                @if !exam{button.text data-do="fresh"{"新建练习"}}
            }
        }
    }
}
fn practice(a: &App, banks: &[&V]) -> Markup {
    let f = &a.form;
    let pool = &a.ui["pool"];
    let max = pool.n("total");
    let n = count(a);
    let custom = a.ui.yes("custom");
    let mut choices = [5, 10, 20, 50]
        .into_iter()
        .filter(|v| (*v != 5 || max < 20) && *v < max)
        .collect::<Vec<_>>();
    if max > 0 && max <= 300 {
        choices.push(max)
    }
    let mut filters = vec!["all", "new", "favorite"];
    if matches!(a.query.s("filter"), "wrong" | "uncertain" | "due") {
        filters.push(a.query.s("filter"))
    }
    let types = f.arr("types");
    let summary = match types.len() {
        3 => "全部题型".into(),
        0 => "未选题型".into(),
        _ => types
            .iter()
            .map(|v| kind(text(v)))
            .collect::<Vec<_>>()
            .join("、"),
    };
    html! {
        form.sheet.card data-submit="practice-start"{
            @if a.query.n("imported")>0{p.imported{(icon("CheckCircle2"))"已入库 "(a.query.n("imported"))" 题，可以直接开始练习。"}}
            (scope(a,banks))
            div.field{span{"练习范围"}(segments("练习范围","filter",&filters.iter().map(|&k|(k,filter(k))).collect::<Vec<_>>(),f.s("filter")))}
            div.field{
                span{"题数"}
                div.row.wrap.count-choices{
                    div.segments role="group" aria-label="常用题数"{
                        @for &amount in &choices{
                            button type="button" aria-pressed=(if !custom&&n==amount{"true"}else{"false"}) data-do="input" data-key="count" data-val=(amount){@if amount==max{"全部 "}(amount)" 题"}
                        }
                    }
                    input.amount type="number" min="1" max="300" aria-label="自定义题数" disabled[max==0] placeholder="自定义" value=(if custom||max>0&&!choices.contains(&n){val(&f["count"])}else{String::new()}) data-bind="count" data-select="";
                }
            }
            details.more-options{
                summary{(icon("SlidersHorizontal"))"更多选项" span{(summary)" · "(if f["order"]=="random"{"随机"}else{"顺序"})" · "(if f["feedback"]=="each"{"逐题"}else{"整组"})}(icon("ChevronDown"))}
                div.field{span{"题型"}div.row.wrap{
                    @for t in TYPES{label.check-line{input type="checkbox" checked[types.iter().any(|x|x==t)] data-change="type" value=(t);(kind(t))}}
                }}
                div.field{span{"出题顺序"}(segments("出题顺序","order",&[("random","随机"),("ordered","按原顺序")],f.s("order")))}
                div.field{span{"批阅方式"}(segments("批阅方式","feedback",&[("each","逐题看解析"),("group","整组提交")],f.s("feedback")))}
            }
            div.sheet-bottom.practice-bottom{
                div aria-live="polite"{
                    @if !a.ui.s("previewError").is_empty(){span.error{(a.ui.s("previewError"))}button.text type="button" data-do="preview"{"重试"}}
                    @else if types.is_empty(){"请至少选一种题型"}
                    @else if pool.is_null(){"正在统计…"}
                    @else if max==0{"当前范围没有题目，请调整选项"}
                    @else if n==0{"题数须为 1 至 300 的整数"}
                    @else{span.muted{@if custom&&max<f.n("count"){"只有 "(max)" 题，本次全部练习"}@else if max>300{"可用 "(max)" 题，每组最多 300 题"}}}
                }
                div.row{
                    @if !a.data.arr("active").is_empty(){button.text type="button" data-do="fresh"{"取消"}}
                    button.primary.tall type="submit" disabled[n==0||a.busy]{
                        @if a.busy{"准备中…"}@else if n>0{"开始练习 · "(n)" 题"}@else{"开始练习"}(icon("ArrowRight"))
                    }
                }
            }
        }
    }
}
fn exam(a: &App, banks: &[&V]) -> Markup {
    let f = &a.form;
    let by_time = f["mode"] == "time";
    let paper = &a.ui["paper"];
    let limits = &a.ui["pool"]["counts"];
    let time = if by_time { "minutes" } else { "finalMinutes" };
    let template = f.s("template");
    html! {
        form.card.sheet.exam-sheet data-submit="exam-confirm"{
            (scope(a,banks))
            @if !a.data.arr("templates").is_empty(){
                div.row{
                    label.grow{"组卷模板"
                        select data-bind="template"{
                            option value="" selected[template.is_empty()] disabled{"选择已保存的模板"}
                            @for t in a.data.arr("templates"){option value=(t.id()) selected[t.id()==template]{(t.s("name"))}}
                        }
                    }
                    @if !template.is_empty(){button.icon type="button" aria-label="删除模板" data-do="template-delete" data-confirm="删除所选模板？已完成的考试不受影响。"{(icon("Trash2"))}}
                }
            }
            div.field{span{"组卷方式"}(segments("组卷方式","mode",&[("count","按题数"),("time","按时间")],f.s("mode")))}
            div.count-table{
                div{span{"题型"}span{"可用"}span{(if by_time{"权重"}else{"题数"})}span{"每题分值"}}
                @for t in TYPES{
                    div{
                        strong{(kind(t))}span{@if limits.is_null(){"—"}@else{(limits.n(t))}}
                        input type="number" required min="0" max="300" aria-label=(format!("{}{}",kind(t),if by_time{"权重"}else{"题数"})) value=(val(&f["counts"][t])) data-bind=(format!("counts.{t}"));
                        input type="number" required min="1" max="100" aria-label=(format!("{}每题分值",kind(t))) value=(val(&f["points"][t])) data-bind=(format!("points.{t}"));
                    }
                }
            }
            p.muted.small{(if by_time{"按权重分配题量，填 0 可排除该题型。单选按 45 秒、多选 90 秒、判断 20 秒估算，另留 10% 检查时间。"}else{"题数填 0 可排除该题型。"})}
            div.scope{
                label{"限时（分钟）"
                    input type="number" min="1" max="300" required[by_time] value=(val(&f[time])) placeholder=(if paper.n("suggested")>0{format!("自动 · {} 分钟",paper.n("suggested"))}else{"按题数自动计算".into()}) data-bind=(time);
                }
                label{"考试名称" input required maxlength="100" value=(f.s("name")) data-bind="name";}
            }
            label.check-line{input type="checkbox" data-bind="save" checked[f.yes("save")];"保存为组卷模板"}
            div.sheet-bottom{
                div aria-live="polite"{
                    @if !a.ui.s("previewError").is_empty(){span.error{(a.ui.s("previewError"))}button.text type="button" data-do="preview"{"重新计算"}}
                    @else if limits.is_null(){"统计题量中…"}
                    @else if !valid(a){"请检查分值与题数，至少选 1 题"}
                    @else if paper.is_null(){"正在计算…"}
                    @else if paper.yes("ok"){
                        strong{(paper.n("total"))" 题 · "(val(&paper["maxScore"]))" 分 · "(val(&paper["minutes"]))" 分钟"}
                        @if by_time{p.muted.small{(TYPES.iter().map(|t|format!("{} {}",kind(t),paper["counts"].n(t))).collect::<Vec<_>>().join(" · "))}}
                    }@else{
                        div{@for s in paper.arr("shortages"){p.error{(kind(s.s("type")))"需要 "(s.n("required"))" 题，只有 "(s.n("available"))" 题"}}
                        button.text type="button" data-do="adjust-count"{"按可用题数调整"}}
                    }
                }
                button.primary.tall disabled[a.busy||!paper.yes("ok")]{"开始考试"(icon("ArrowRight"))}
            }
        }
        @if a.dialog=="exam-start"&&paper.yes("ok"){
            (modal("准备开始考试",false,html!{
                h3{(f.s("name"))}
                p{"共 "(paper.n("total"))" 题，满分 "(val(&paper["maxScore"]))" 分。确认后开始计时，限时 "(val(&paper["minutes"]))" 分钟。"}
                p.notice{"离开页面不会暂停计时。到时自动交卷，以主机收到的答案为准。"}
                div.row.end{button data-do="close"{"返回修改"}button.primary disabled[a.busy] data-do="exam-start"{(icon("Timer"))"确认开考"}}
            }))
        }
    }
}
pub fn render(a: &App) -> Markup {
    let exam = a.page == "exams";
    let banks = usable(a);
    let stats = &a.data["stats"];
    let current = &a.data["active"][0];
    let active_exam = &stats["activeExam"];
    html! {
        div.compact{
            (title(a.title(),"",html!{@if !exam&&!banks.is_empty(){
                div.daily{
                    @if stats.n("due")>0{a.due-count href="/reviews?tab=due"{"到期复习 "(stats.n("due"))" 题"}}
                    "今日已答 " strong{(stats.n("todayDone"))}" / "(stats.n("goal"))" 题"
                }
            }}))
            @if !exam&&!active_exam.is_null(){
                a.notice.exam-reminder href=(format!("/exams/{}",active_exam.id())){
                    span{(icon("Timer"))"「"(active_exam.s("name"))"」仍在计时，"(a.date(active_exam.n("deadline")))" 截止"}
                    strong{"继续考试 "(icon("ArrowRight"))}
                }
            }
            @if !current.is_null()&&(!a.ui.yes("fresh")||exam){
                (resume(a,current,exam))
                @if a.data.arr("active").len()>1{a.under-link href="/records?view=active"{"还有 "(a.data.arr("active").len()-1)" 组未完成，查看记录 "(icon("ArrowRight"))}}
            }@else if banks.is_empty(){
                @if exam{(empty("没有可用的试题",html!{p{"考试需要至少一道已入库的题目。"}a.button.primary href="/banks"{"前往题库"(icon("ArrowRight"))}}))}
                @else{(banks::start(a))}
            }@else if a.query.has("bank")&&!banks.iter().any(|b|b.id()==a.query.s("bank")){
                div.notice{"所选题库没有可用题目。" a href="/banks"{"返回题库"}}
            }@else if exam{(self::exam(a,&banks))}@else{(practice(a,&banks))}
        }
    }
}
