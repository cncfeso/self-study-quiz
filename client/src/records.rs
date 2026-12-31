use super::*;

const TABS: [(&str, &str); 6] = [
    ("wrong", "错题"),
    ("due", "到期"),
    ("uncertain", "不确定"),
    ("unanswered", "未答"),
    ("archived", "已归档"),
    ("paused", "已暂停"),
];
pub fn load(a: &mut App) {
    if a.page == "reviews" {
        a.load(json!({"overview":"/reviews?overview=1"}))
    } else {
        let mut paths = json!({"practices":"/practices","exams":"/exams","banks":"/banks"});
        if a.query.s("view") == "stats" {
            paths["stats"] = json!("/stats")
        }
        a.load(paths)
    }
}
fn in_group(r: &V, k: &str, today: &str) -> bool {
    if k == "paused" {
        return r.yes("paused");
    }
    !r.yes("paused")
        && match k {
            "due" => !r.s("due").is_empty() && r.s("due") <= today,
            "wrong" => r.yes("wrongActive"),
            "uncertain" => r.yes("uncertain") && !r.yes("archived"),
            _ => r.yes("archived"),
        }
}
fn group<'a>(ov: &'a V, k: &str) -> Vec<&'a V> {
    if k == "unanswered" {
        return ov.arr("unanswered").iter().collect();
    }
    let mut xs = ov
        .arr("reviews")
        .iter()
        .filter(|r| in_group(r, k, ov.s("today")))
        .collect::<Vec<_>>();
    if k == "due" {
        xs.sort_by_key(|r| r.s("due"))
    }
    xs
}
fn matches_review(r: &V, f: &V, key: &str) -> bool {
    let q = &r["question"];
    ["chapter", "type"]
        .iter()
        .all(|k| f.s(k).is_empty() || q.s(k) == f.s(k))
        && (key.is_empty()
            || [q.s("stem"), q.s("chapter"), r["personal"].s("note")]
                .join(" ")
                .to_lowercase()
                .contains(key))
}
fn items<'a>(xs: &[&'a V], f: &V) -> Vec<&'a V> {
    let key = f.s("search").trim().to_lowercase();
    xs.iter()
        .copied()
        .filter(|r| matches_review(r, f, &key))
        .collect()
}
fn ready(r: &V) -> bool {
    !r.yes("paused") && !r["question"].is_null()
}
pub fn event(a: &mut App, e: &V) {
    let v = e.s("value");
    let data = &e["data"];
    let tab = a.ui.s("tab");
    let ov = &a.data["overview"];
    match e.s("action"){
        "loaded"=>{
            if !a.ui.has("limit"){a.ui["limit"]=json!(if a.page=="reviews"{25}else{30})}
            if a.page=="reviews"&&!a.ui.has("tab"){
                let k=TABS.iter().find(|(k,_)|*k==a.query.s("tab")).or_else(||TABS.iter().find(|(k,_)|!group(ov,k).is_empty())).map(|p|p.0).unwrap_or("wrong");
                a.ui["tab"]=json!(k)
            }
        }
        "records-view"=>a.navigate(format!("/records?view={v}"),true),
        "reviews-tab"=>a.navigate(format!("/reviews?tab={v}"),true),
        "input" if a.page=="reviews"=>a.ui["limit"]=json!(25),
        "more"=>a.ui["limit"]=json!(a.ui.n("limit")+if a.page=="reviews"{25}else{30}),
        "clear-filters"=>{a.form=json!({});a.ui["limit"]=json!(25)}
        "start-review"=>{
            let ids=items(&group(ov,tab),&a.form).into_iter().filter(|r|ready(r)&&(e.id().is_empty()||r["question"].id()==e.id())).take(300).map(|r|r["question"].id()).collect::<Vec<_>>();
            if !ids.is_empty(){
                a.action("review-started","POST","/practices",json!({"count":ids.len(),"feedback":"each","questionIds":ids,
                    "filter":if matches!(tab,"due"|"wrong"|"uncertain"){tab}else{"all"}}))
            }
        }
        "review-started"=>a.emit(json!({"op":"nav","url":format!("/practice/{}",text(data)),"from":format!("/reviews?tab={tab}")})),
        "consolidate"=>a.action("added-today","POST",format!("/questions/{}/consolidate",e.id()),V::Null),
        "added-today"=>{a.notice("已加入今日复习",false);a.reload()}
        "toggle-archive"=>a.action(if v=="yes"{"review-archived"}else{"unarchived"},"PUT",format!("/reviews/{}",e.id()),json!({"archived":v=="yes"})),
        "review-archived"|"unarchived"=>{
            a.notice(if e.s("action")=="review-archived"{"已归档，复习安排保留"}else{"已取消归档"},false);
            a.form["chapter"]=V::Null;a.form["type"]=V::Null;a.reload()
        }
        _=>{}
    }
}
pub fn render(a: &App) -> Markup {
    if a.page == "reviews" {
        reviews(a)
    } else {
        history(a)
    }
}
fn history(a: &App) -> Markup {
    let view = if a.query.s("view").is_empty() {
        "all"
    } else {
        a.query.s("view")
    };
    let limit = a.ui.n("limit") as usize;
    let mut rows = a
        .data
        .arr("practices")
        .iter()
        .map(|r| (r, false, r.n("updated")))
        .chain(
            a.data
                .arr("exams")
                .iter()
                .map(|r| (r, true, r.n("submitted").max(r.n("start")))),
        )
        .collect::<Vec<_>>();
    rows.sort_by_key(|x| std::cmp::Reverse(x.2));
    let count = rows
        .iter()
        .filter(|(r, _, _)| r.s("status") == "active")
        .count();
    rows.retain(|(r, exam, _)| match view {
        "active" => r.s("status") == "active",
        "exam" => *exam,
        "practice" => !*exam,
        _ => true,
    });
    html! {div.collection{
        (title("学习记录","",html!{}))
        div.tabs.record-tabs{
            @for (k,name) in [("all","全部"),("active","未完成"),("practice","练习"),("exam","考试"),("stats","统计")]{
                button aria-pressed=(if view==k{"true"}else{"false"}) data-do="records-view" data-val=(k){(name)@if k=="active"{" "(count)}}
            }
        }
        @if view=="stats"{(stats(&a.data["stats"]))}
        @else{div.card.list{
            @for &(r,exam,ts) in rows.iter().take(limit){
                @let active=r.s("status")=="active";
                a.list-link.record data-from="" href=(format!("/{}/{}",if exam{"exams"}else{"practice"},r.id())){
                    (icon(if exam{"Timer"}else{"PenLine"}))
                    div.grow{
                        h3{(if exam{r.s("name").to_owned()}else{learning::practice_title(r,a.data.arr("banks"))})}
                        p.muted.small{(if exam{"模拟考试"}else if r.s("filter")=="all"{"练习"}else{filter(r.s("filter"))})" · "(a.date(ts))}
                    }
                    div.record-status{
                        strong{
                            @if active{"已答 "(r.n("answered"))" / "(r.n("total"))}
                            @else if exam{(val(&r["score"]))" / "(val(&r["maxScore"]))" 分"}
                            @else{"答对 "(r.n("correct"))" / "(r.n("total"))}
                        }
                        p.small{(if active{"继续作答"}else{"查看解析"})}
                    }
                    (icon("ChevronRight"))
                }
            }
            @if rows.is_empty(){(empty(if view=="active"{"没有未完成的任务"}else{"暂无记录"},html!{p.muted{"开始练习或考试后，进度会保存在这里。"}}))}
            @if rows.len()>limit{button.wide.text data-do="more"{"加载更多"}}
        }}
    }}
}
fn stats(s: &V) -> Markup {
    let rate = |r: &V| percent(r.n("correct"), r.n("total"));
    html! {section.card.stats{
        dl{
            @for (k,v,n) in [
                ("已练题目",format!("{} / {}",s.n("learned"),s.n("total")),"按独立作答去重".to_string()),
                ("首次正确率",rate(&s["first"]),format!("{} 道题",s["first"].n("total"))),
                ("复习正确率",rate(&s["review"]),format!("{} 次独立复习",s["review"].n("total"))),
                ("练习时长",format!("{} 分钟",s.n("duration")/60),format!("共学习 {} 天",s.n("days")))]{
                div{dt{(k)}dd{(v)}small{(n)}}
            }
        }
        h2{"章节正确率"}
        p.muted.small{"只统计每题第一次独立作答。没有做过的题不算错题。"}
        @for c in s.arr("chapters"){
            @let n=c.n("attempted");
            div.chapter-stat{
                div.row.between{strong{(c.s("chapter"))}span{(if n>0{percent(c.n("correct"),n)}else{"尚未练习".into()})}}
                div.progress{i style=(format!("width:{}%",100.*c.n("correct") as f64/n.max(1) as f64)){}}
                p.muted.small{"首次答对 "(c.n("correct"))" / "(n)" 题 · 共 "(c.n("count"))" 题"}
            }
        }
    }}
}
fn reviews(a: &App) -> Markup {
    let ov = &a.data["overview"];
    let today = ov.s("today");
    let tab = a.ui.s("tab");
    let f = &a.form;
    let limit = a.ui.n("limit") as usize;
    let all = group(ov, tab);
    let mut chapters = Vec::new();
    let mut types = Vec::new();
    for r in &all {
        let ch = r["question"].s("chapter");
        if !ch.is_empty() && !chapters.contains(&ch) {
            chapters.push(ch)
        }
        let k = r["question"].s("type");
        if !types.contains(&k) {
            types.push(k)
        }
    }
    let filtered = items(&all, f);
    let n = filtered.iter().filter(|r| ready(r)).take(300).count();
    let due = group(ov, "due")
        .iter()
        .map(|r| r.s("parent"))
        .collect::<std::collections::HashSet<_>>();
    let searching = ["search", "chapter", "type"]
        .iter()
        .any(|k| !f.s(k).is_empty());
    html! {div.collection{
        (title("错题本","",html!{
            @if n>0{button.primary data-do="start-review" disabled[a.busy]{
                (match tab{"due"=>"开始复习","unanswered"=>"开始补练",_=>"重新练习"})" · "(n)" 题"(icon("ArrowRight"))
            }}
        }))
        div.tabs.review-tabs{
            @for (k,label) in TABS{
                button data-do="reviews-tab" data-val=(k) aria-pressed=(if tab==k{"true"}else{"false"}){(label)" " span{(group(ov,k).len())}}
            }
        }
        @if !all.is_empty(){
            div.review-tools{
                p.muted.small{(match tab{
                    "wrong"=>"答错的题会自动收在这里。在不同日期独立答对两次，且都选了「确定」，会自动归档。",
                    "due"=>"优先练习逾期题。基础复习间隔为 1、3、7、14、30 天。",
                    "uncertain"=>"作答时选了「不确定」或「猜的」的题目。",
                    "unanswered"=>"最近一次没有作答的题目。",
                    "archived"=>"归档后仍按复习计划提醒。",
                    _=>"题目已停用、题库已归档或访问权限有变。"
                })}
                div.review-filters{
                    @if chapters.len()>1{
                        select aria-label="筛选章节" data-bind="chapter"{
                            option value=""{"全部章节"}
                            @for ch in chapters{option selected[ch==f.s("chapter")]{(ch)}}
                        }
                    }
                    @if types.len()>1{
                        select aria-label="筛选题型" data-bind="type"{
                            option value=""{"全部题型"}
                            @for k in TYPES{option value=(k) selected[k==f.s("type")]{(kind(k))}}
                        }
                    }
                    div.search{(icon("Search"))input type="search" aria-label="搜索题目和笔记" placeholder="搜索题目和笔记" data-bind="search" value=(f.s("search"));}
                }
            }
        }
        div.list.card{
            @for r in filtered.iter().take(limit){
                @let q=&r["question"];
                @let d=r.s("due");
                article.review-row{
                    p.muted.small{
                        (kind(q.s("type")))" · "(q.s("chapter"))
                        @if tab=="unanswered"{" · "(a.date(r.n("created")))}@else{" · 累计错 "(r.n("wrongCount"))" 次"}
                        @if r.yes("paused"){" · 已暂停"}@else if !d.is_empty(){
                            " · "@if d<today{"已逾期"}@else if d==today{"今天复习"}@else{"下次复习 "(d.get(5..).unwrap_or(d).replace('-', " 月 "))" 日"}
                        }
                    }
                    h3{(if q.s("stem").is_empty(){"原题不可用，历史记录已保留"}else{q.s("stem")})}
                    @if !r["personal"].s("note").is_empty(){p.note-preview{(r["personal"].s("note"))}}
                    @if !r["personal"].is_null(){(notes::saved(a,r.s("parent"),q.n("version"),&r["personal"]))}
                    div.row.wrap.review-actions{
                        @if ready(r){
                            @if n>1{button.text data-do="start-review" data-id=(q.id()) disabled[a.busy]{(icon("RotateCcw"))"只练这题"}}
                            button.text data-do="note" data-id=(q.id()){(icon("NotebookPen"))"笔记与错因"}
                        }
                        @if tab=="unanswered"{
                            @if !r.yes("paused")&&!due.contains(r.s("questionId")){button.text data-do="consolidate" data-id=(r.s("questionId")){"加入今日复习"}}
                        }@else if !r.yes("paused")&&(r.yes("wrongActive")||r.yes("archived")||r.yes("uncertain")){
                            button.text data-do="toggle-archive" data-val=(if r.yes("archived"){"no"}else{"yes"}) data-id=(r.s("parent")){
                                (icon("Archive"))(if r.yes("archived"){"取消归档"}else{"归档"})
                            }
                        }
                    }
                    @if !r.arr("history").is_empty(){
                        details{summary{"最近作答 · 第 "(r.n("stage")+1)" 阶段"}
                            @for h in r.arr("history"){
                                p.small{
                                    (a.date(h.n("created")))" · "(if h["answered"]==false{"未答"}else if h.yes("correct"){"正确"}else{"错误"})" · "
                                    (feeling(h.s("confidence")))" · "(if h.yes("independent"){"独立作答"}else{"重复作答或已看答案"})
                                }
                            }
                        }
                    }
                }
            }
            @if filtered.len()>limit{button.text.wide data-do="more"{"加载更多"}}
            @if filtered.is_empty(){
                (empty(if searching{"没有匹配的题目"}else if tab=="due"{"今天没有到期的题目"}else if tab=="wrong"{"暂时没有错题"}else{"暂无记录"},html!{
                    p.muted{@if searching{button.text data-do="clear-filters"{"清空筛选"}}
                    @else if tab=="wrong"{"练习和考试中答错的题目会自动出现在这里。"}
                    @else{"这里只显示符合当前分类的题目。"}}
                }))
            }
        }
    }}
}
