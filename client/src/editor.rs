use super::*;

pub fn new_question(a: &mut App) {
    let ch = a.form.s("chapter");
    a.form["q"] = json!({"id":a.uuid,"isNew":true,"chapter":if ch.is_empty(){"未分类"}else{ch},
        "type":"single","stem":"","options":blank_options(),"answer":[],"explanation":"","media":[]});
    a.open("edit")
}
fn blank_options() -> V {
    json!([{"id":"A","text":""},{"id":"B","text":""}])
}
fn changed(a: &mut App, dirty: bool) {
    a.dirty = dirty;
    if a.page == "import" {
        a.ui["closeWarning"] = if dirty {
            json!("当前题目尚未保存，确定退出？")
        } else {
            V::Null
        }
    }
}
pub fn event(a: &mut App, e: &V) -> bool {
    if !matches!(a.page.as_str(), "import" | "bank") {
        return false;
    }
    let key = e.s("key");
    let v = e.s("value");
    let q = &mut a.form["q"];
    match e.s("action") {
        "new-q" => new_question(a),
        "edit-q" => {
            *q = by_id(a.data.arr("questions"), e.id()).clone();
            a.open("edit")
        }
        "input" if key.starts_with("q.") || key == "optionText" => {
            match key {
                "q.type" => {
                    q["answer"] = json!([]);
                    if v == "judge" {
                        q["options"] = json!([])
                    } else if q.arr("options").is_empty() {
                        q["options"] = blank_options()
                    }
                }
                "optionText" => {
                    if let Some(x) = q["options"]
                        .as_array_mut()
                        .and_then(|xs| xs.get_mut(e.n("index") as usize))
                    {
                        x["text"] = json!(v)
                    }
                }
                _ => {}
            }
            if a.dirty
                && e.yes("typed")
                && !matches!(key, "q.type" | "q.answerSource" | "q.mediaRequired")
            {
                a.repaint = false
            }
            changed(a, true)
        }
        "q-disabled" => {
            q["status"] = json!(if e.yes("checked") {
                "disabled"
            } else {
                "confirmed"
            });
            changed(a, true)
        }
        "option-add" => {
            if let Some(xs) = q["options"].as_array_mut() {
                if xs.len() < 20 {
                    xs.push(json!({"id":a.uuid,"text":""}))
                }
            }
            changed(a, true)
        }
        "option-remove" => {
            if let Some(xs) = q["options"].as_array_mut() {
                xs.retain(|x| x.id() != e.id())
            }
            if let Some(xs) = q["answer"].as_array_mut() {
                xs.retain(|x| x != e.id())
            }
            changed(a, true)
        }
        "q-choice" => {
            if q.s("type") == "multi" {
                toggle(&mut q["answer"], v)
            } else {
                q["answer"] = json!([v])
            }
            changed(a, true)
        }
        "q-save" => {
            let body = q.clone();
            if body.yes("isNew") {
                a.action(
                    "q-saved",
                    "POST",
                    format!("/banks/{}/questions", a.id),
                    body,
                )
            } else {
                a.action("q-saved", "PUT", format!("/questions/{}", body.id()), body)
            }
        }
        "q-saved" => {
            a.close();
            a.notice("题目已保存", false);
            if a.query.has("new") {
                a.navigate(format!("/banks/{}", a.id), true)
            } else {
                a.reload()
            }
        }
        _ => return false,
    }
    true
}
fn fields(q: &V, imported: bool) -> Markup {
    let judge = q.s("type") == "judge";
    let tf = json!([{"id":"true","text":"正确"},{"id":"false","text":"错误"}]);
    let opts = if judge { list(&tf) } else { q.arr("options") };
    html! {div.editor-fields{
        div.form-two{
            label{"章节" input data-bind="q.chapter" value=(q.s("chapter"));}
            label{"题型" select data-bind="q.type"{
                @for k in TYPES{option value=(k) selected[q.s("type")==k]{(kind(k))}}
            }}
        }
        label{"题干" textarea rows="2" data-bind="q.stem"{(q.s("stem"))}}
        @if !judge{
            div{
                div.row.between{label{"选项"}button.text data-do="option-add" disabled[opts.len()>=20]{"＋添加选项"}}
                @for (i,o) in opts.iter().enumerate(){
                    @let letter=(65+i as u8) as char;
                    div.option-editor{
                        b{(letter)}
                        textarea rows="1" aria-label=(format!("选项 {letter}")) data-bind="optionText" data-index=(i){(o.s("text"))}
                        button.icon aria-label=(format!("删除选项 {letter}")) data-do="option-remove" data-id=(o.id()){(icon("X"))}
                    }
                }
            }
        }
        label{"确认答案"}
        div.row.wrap{
            @for (i,o) in opts.iter().enumerate(){
                label.choice-chip{
                    input type=(if q.s("type")=="multi"{"checkbox"}else{"radio"}) name=(format!("answer-{}",q.id())) data-change="q-choice" value=(o.id()) checked[q.arr("answer").contains(&o["id"])];
                    @if judge{(o.s("text"))}@else{((65+i as u8) as char)}
                }
            }
        }
        @if imported{
            label{"答案来源" select data-bind="q.answerSource"{
                option value="source" selected[q.s("answerSource")=="source"]{"原文答案"}
                option value="manual" selected[q.s("answerSource")!="source"]{"人工确认"}
            }}
        }
        label{"解析（可选）" textarea rows="3" data-bind="q.explanation"{(q.s("explanation"))}}
        @if imported||!q.arr("media").is_empty(){
            label.check-line{input type="checkbox" checked[q.yes("mediaRequired")] data-bind="q.mediaRequired";"本题需要配图"}
        }
    }}
}
pub fn dialogs(a: &App) -> Markup {
    if a.dialog != "edit" {
        return html! {};
    }
    let q = &a.form["q"];
    let new = q.yes("isNew");
    modal(
        if new { "添加题目" } else { "编辑题目" },
        a.dirty,
        html! {
            (fields(q,false))
            @if !new{label.check-line{input type="checkbox" checked[q.s("status")=="disabled"] data-change="q-disabled";"停用本题，保留历史作答"}}
            div.row.end.modal-actions{
                button disabled[a.busy] data-do="close"{"取消"}
                button.primary disabled[a.busy] data-do="q-save"{"保存题目"}
            }
        },
    )
}
fn pending(q: &V) -> bool {
    !q.yes("reviewed") && q["published"].is_null() && !q.yes("skipped")
}
fn reviewed(q: &V) -> bool {
    q.yes("reviewed") && q["published"].is_null() && !q.yes("skipped")
}
fn filtered(a: &App) -> Vec<&V> {
    let f = a.ui.s("filter");
    a.data["job"]
        .arr("candidates")
        .iter()
        .filter(|q| match f {
            "pending" => pending(q),
            "reviewed" => reviewed(q),
            "skipped" => q.yes("skipped"),
            "issues" => pending(q) && !q.arr("issues").is_empty(),
            _ => true,
        })
        .collect()
}
fn clean(a: &App) -> Vec<&str> {
    filtered(a)
        .into_iter()
        .filter(|q| pending(q) && q.arr("issues").is_empty())
        .map(|q| q.id())
        .collect()
}
fn select(a: &mut App) {
    let xs = filtered(a);
    let q = xs
        .iter()
        .find(|q| q.id() == a.ui.s("selected"))
        .or_else(|| xs.iter().find(|q| pending(q)))
        .or_else(|| xs.iter().find(|q| reviewed(q)))
        .or_else(|| xs.first())
        .copied()
        .cloned()
        .unwrap_or_default();
    a.ui["selected"] = q["id"].clone();
    a.form["q"] = q;
    changed(a, false);
    a.emit(json!({"op":"reset-editor"}))
}
pub fn review_event(a: &mut App, e: &V) {
    let v = e.s("value");
    let data = &e["data"];
    let base = format!("/imports/{}", a.id);
    match e.s("action") {
        "loaded" => {
            if !a.ui.has("filter") {
                a.ui["filter"] = json!("all");
                a.ui["mobile"] = json!("edit")
            }
            let job = &mut a.data["job"];
            if let Some(qs) = job["candidates"].as_array_mut() {
                qs.sort_by(|x, y| decimal(&x["order"]).total_cmp(&decimal(&y["order"])))
            }
            if matches!(job.s("status"), "queued" | "running") {
                a.later("refresh", 1500)
            } else if !a.dirty {
                select(a)
            }
        }
        "mobile" => a.ui["mobile"] = json!(v),
        "switch-filter" => {
            a.ui["filter"] = json!(v);
            a.ui["selected"] = V::Null;
            select(a)
        }
        "switch-q" => {
            a.ui["mobile"] = json!("edit");
            if a.form["q"].id() != e.id() {
                a.ui["selected"] = json!(e.id());
                select(a)
            }
        }
        "bulk-open" => a.open("bulk"),
        "bulk" => {
            if !a.dirty {
                a.action(
                    "bulk-done",
                    "POST",
                    format!("{base}/confirm-clean"),
                    json!({"ids":clean(a),"ack":true}),
                )
            }
        }
        "bulk-done" => {
            a.close();
            a.ui["filter"] = json!("all");
            a.ui["selected"] = V::Null;
            a.notice(format!("已确认 {} 题，请点击入库", data.n("count")), false);
            a.reload()
        }
        "publish" => {
            if !a.dirty {
                let ids = a.data["job"]
                    .arr("candidates")
                    .iter()
                    .filter(|q| reviewed(q))
                    .map(|q| q.id())
                    .collect::<Vec<_>>();
                if !ids.is_empty() {
                    a.action(
                        "published",
                        "POST",
                        format!("{base}/publish"),
                        json!({"ids":ids}),
                    )
                }
            }
        }
        "published" => {
            let n = a.data["job"]
                .arr("candidates")
                .iter()
                .filter(|q| pending(q))
                .count();
            if n == 0 {
                a.navigate(
                    format!("/?bank={}&imported={}", data.s("bankId"), data.n("count")),
                    true,
                )
            } else {
                a.ui["filter"] = json!("pending");
                a.ui["selected"] = V::Null;
                a.reload();
                a.notice(
                    format!("已入库 {} 题，还有 {n} 题待校对", data.n("count")),
                    false,
                )
            }
        }
        "job-control" => a.action("job-done", "POST", format!("{base}/{v}"), V::Null),
        "job-done" => a.reload(),
        "save-candidate" => {
            let q = &a.form["q"];
            a.ui["saveAction"] = json!(v);
            a.action(
                "candidate-saved",
                "PUT",
                format!("/candidates/{}", q.id()),
                q.clone()
                    .patch(json!({"reviewed":v=="confirm","skipped":v=="skip"})),
            )
        }
        "candidate-saved" => {
            changed(a, false);
            a.form["q"] = data.clone();
            match a.ui.s("saveAction") {
                "draft" => a.notice("已暂存，还需确认后入库", false),
                "confirm" if !data.yes("reviewed") => a.notice(
                    data.arr("issues")
                        .iter()
                        .map(text)
                        .collect::<Vec<_>>()
                        .join("，"),
                    true,
                ),
                act => {
                    let skip = act == "skip";
                    let qs = filtered(a);
                    let i = qs
                        .iter()
                        .position(|q| q.id() == data.id())
                        .unwrap_or_default();
                    let next = qs
                        .iter()
                        .cycle()
                        .skip(i + 1)
                        .take(qs.len().saturating_sub(1))
                        .find(|q| pending(q))
                        .map(|q| q.id().to_owned());
                    a.ui["selected"] = json!(next.as_deref().unwrap_or(data.id()));
                    if next.is_none() {
                        a.ui["filter"] = json!("all");
                        a.emit(json!({"op":"scroll"}))
                    } else {
                        a.emit(
                            json!({"op":"scroll","selector":".mobile-source-tabs","block":"start"}),
                        )
                    }
                    a.notice(
                        if skip {
                            "已跳过，可在「已跳过」中恢复"
                        } else if next.is_some() {
                            "已确认，正在校对下一题"
                        } else {
                            "校对完成，请确认入库"
                        },
                        false,
                    );
                }
            }
            a.reload()
        }
        "duplicate" => a.action(
            "duplicated",
            "POST",
            format!("/candidates/{}/duplicate", a.form["q"].id()),
            V::Null,
        ),
        "duplicated" => {
            a.ui["filter"] = json!("all");
            a.ui["selected"] = data["id"].clone();
            a.reload();
            a.notice("已复制，请将副本改写为独立题目", false)
        }
        "file" if e.s("key") == "image" => {
            a.upload("media-added", format!("{base}/media"), "image")
        }
        "media-added" | "link-media" => {
            let media = &mut a.form["q"]["media"];
            if !media.is_array() {
                *media = json!([])
            }
            let items = media.as_array_mut().unwrap();
            if e.s("action") == "media-added" {
                items.push(data.choose(&["id", "fileId"]));
                a.notice("配图已上传，请保存当前题目", false);
                a.reload()
            } else if items.iter().any(|x| x.id() == e.id()) {
                items.retain(|x| x.id() != e.id())
            } else {
                items.push(json!({"fileId":a.data["job"]["fileId"],"id":e.id()}))
            }
            changed(a, true)
        }
        _ => {}
    }
}

pub fn review(a: &App) -> Markup {
    let j = &a.data["job"];
    let qs = j.arr("candidates");
    let shown = filtered(a);
    let clean = clean(a).len();
    let active = matches!(j.s("status"), "queued" | "running");
    let done = j.s("status") == "review";
    let remaining = qs.iter().filter(|c| pending(c)).count();
    let ready = qs.iter().filter(|c| reviewed(c)).count();
    let published = qs.iter().filter(|c| !c["published"].is_null()).count();
    let tab = a.ui.s("mobile");
    let file = j.s("fileId");
    let q = &a.form["q"];
    let locked = a.dirty || a.busy;
    html! {div.import-review{
        (back("/banks","题库"))
        (title(if active{"识别文档"}else if done{"校对题目"}else{"导入题库"},j.s("name"),html!{
            @if published>0{a.button href=(format!("/banks/{}",j.s("parent"))){"查看题库"(icon("ArrowRight"))}}
        }))
        @if done{
            div.import-summary{
                p{span{"共 "(qs.len())" 题"}strong{"待校对 "(remaining)}span{"待入库 "(ready)}span{"已入库 "(published)}}
                div.row.wrap{
                    @if clean>0{button disabled[locked] data-do="bulk-open"{"批量确认 "(clean)" 题"}}
                    @if ready>0{button.primary disabled[locked] data-do="publish"{"入库 "(ready)" 题"(icon("ArrowRight"))}}
                }
            }
        }
        @if a.dialog=="bulk"{
            (modal("批量确认",false,html!{
                p{"当前列表中有 "(clean)" 道题未发现格式问题。请先抽查题干和答案，有异常提示的题仍需逐题校对。"}
                p.muted{"确认后还需要点击「入库」。"}
                div.row.end{button data-do="close"{"取消"}button.primary disabled[locked] data-do="bulk"{"已抽查，确认 "(clean)" 题"}}
            }))
        }
        @if active{
            div.card.loading{
                span.spinner{}h2{"正在识别文档结构"}p{"保留原文件、章节和答案来源。请稍候。"}
                button disabled[a.busy] data-do="job-control" data-val="cancel"{"取消本次识别"}
            }
        }@else if matches!(j.s("status"),"failed"|"cancelled"){
            div.card.stack.inset{
                h2{"识别"(if j.s("status")=="failed"{"遇到问题"}else{"已取消"})}
                p.error{(if j.s("error").is_empty(){"已保留原文件与既有校对结果。"}else{j.s("error")})}
                button.primary disabled[a.busy] data-do="job-control" data-val="retry"{"重试识别"}
            }
        }@else{
            @if qs.is_empty(){div.notice{
                "未识别出题目。请检查题号、选项和可复制的文字，或在题库中手动添加。"
                a href=(format!("/banks/{}",j.s("parent"))){"打开题库"}
            }}
            @if a.dirty{div.notice{"当前修改还未保存。请暂存或确认本题，再操作其他题目。"}}
            @if !j.arr("warnings").is_empty(){div.notice{(j.arr("warnings").iter().map(text).collect::<Vec<_>>().join("；"))}}
            @if !j.arr("unassigned").is_empty(){
                details.notice{summary{(j.arr("unassigned").len())" 个片段未归入题目，点击回查"}
                    @for b in j["file"].arr("blocks").iter().filter(|b|j.arr("unassigned").contains(&b["id"])){p{(b.s("text"))}}
                }
            }
            div.mobile-source-tabs{
                @for (id,label) in [("source","原文"),("edit","识别结果"),("queue","题目列表")]{
                    button.active[id==tab] data-do="mobile" data-val=(id){(label)}
                }
            }
            div class=(format!("correction-grid mobile-{tab}")){
                aside.card.correction-queue{
                    h3{"题目列表"}
                    select aria-label="校对状态" disabled[a.busy] data-change="switch-filter" data-guard=(a.ui.s("filter")){
                        @for (id,name) in [("all","全部题目"),("issues","带异常提示"),("pending","尚未确认"),("skipped","已跳过"),("reviewed","已校对待入库")]{
                            option value=(id) selected[id==a.ui.s("filter")]{(name)@if id=="all"{" "(qs.len())}}
                        }
                    }
                    p.small.muted{"当前 "(shown.len())" 题"}
                    div.candidate-list{
                        @for c in shown{
                            button.active[c.id()==q.id()] disabled[a.busy] data-do="switch-q" data-id=(c.id()) data-confirm=[(a.dirty&&c.id()!=q.id()).then_some("本题还有未保存的修改，放弃修改并切换？")]{
                                span{(val(&c["order"]))". "(c.s("stem").chars().take(22).collect::<String>())}
                                small{(if !c["published"].is_null(){"已入库"}else if c.yes("skipped"){"已跳过"}else if c.yes("reviewed"){"已校对"}else if !c.arr("issues").is_empty(){"需核对"}else{"未确认"})}
                            }
                        }
                    }
                }
                section.card.source-panel{
                    div.row.between{
                        h3{"原文"}
                        a.text href=(format!("/api/v1/files/{file}/content?download=1")) download rel="noreferrer"{"下载原文件"}
                    }
                    @if !q.is_null(){
                        @if j["file"].s("format")=="pdf"{
                            div.pdf-view data-pdf=(format!("{file}-{}-{}",q.id(),q["published"].is_null())) data-file-id=(file) data-page=(q["source"][0].n("page").max(1)) data-crop=[(q["published"].is_null()).then_some("")]{p role="status"{"正在加载原页…"}}
                            @if !q.s("sourceText").is_empty(){details{summary{"提取文本与来源"}pre.source-text{(q.s("sourceText"))}}}
                        }@else{
                            p.muted.small{(q.arr("source").iter().map(|s|format!("正文段落 {}",s.n("paragraph"))).collect::<Vec<_>>().join("、"))}
                            pre.source-text{(q.s("sourceText"))}
                        }
                    }
                }
                section.card.edit-panel{
                    h3{@if !q.is_null(){"第 "(val(&q["order"]))" 题 · "}"识别结果"}
                    @if q.is_null(){(empty("当前筛选没有候选题",html!{}))}
                    @else if !q["published"].is_null(){div.notice{(icon("CheckCircle2"))"本题已入库，请到题库中修改新版本。"}}
                    @else{
                        @if !q.arr("issues").is_empty(){div.notice.amber{@for issue in q.arr("issues"){p{"· "(text(issue))}}}}
                        @if q.yes("skipped"){p.notice{"本题已跳过，重新确认可恢复。"}}
                        (fields(q,true))
                        label{"配图"}
                        div.media-gallery{
                            @for m in j["file"].arr("media").iter().filter(|m|m.yes("supported")){
                                @let linked=q.arr("media").iter().any(|x|x.id()==m.id());
                                button.selected[linked] data-do="link-media" data-id=(m.id()){
                                    img alt="待关联配图" src=(format!("/api/v1/files/{file}/media/{}",m.id()));
                                    small{(if linked{"已关联"}else{"关联此图"})}
                                }
                            }
                        }
                        label.button{(icon("Upload"))"上传配图" input.file-control type="file" data-file="image" accept="image/png,image/jpeg,image/webp" disabled[a.busy];}
                        div.row.wrap.sticky-editor-actions{
                            button data-do="save-candidate" data-val="draft" disabled[a.busy||!a.dirty]{"暂存"}
                            button.text data-do="save-candidate" data-val="skip" disabled[a.busy||q.yes("skipped")]{"跳过"}
                            button.text data-do="duplicate" disabled[locked]{"复制拆题"}
                            @if !q.yes("reviewed")||a.dirty{
                                button.primary[ready==0||a.dirty] data-do="save-candidate" data-val="confirm" disabled[a.busy]{(if remaining>1{"确认并下一题"}else{"确认本题"})}
                            }@else{span.pill{"已确认"}}
                        }
                    }
                }
            }
        }
    }}
}
