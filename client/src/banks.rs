use super::*;
pub fn load(a: &mut App) {
    match a.page.as_str(){
        "banks"=>a.load(json!({"banks":"/banks","jobs":"/imports"})),
        "bank"=>a.load(json!({"banks":"/banks","jobs":"/imports","questions":format!("/banks/{}/questions?edit=1",a.id),"members":"/members"})),
        _=>a.load(json!({"job":format!("/imports/{}",a.id)}))
    }
}
fn job_label(j: &V) -> String {
    match j.s("status") {
        "review" if j.n("pending") > 0 => format!("待校对 {} 题", j.n("pending")),
        "review" if j.n("ready") > 0 => format!("待入库 {} 题", j.n("ready")),
        "review" if j.n("count") == 0 => "未识别出题目".into(),
        "failed" => "识别失败".into(),
        "queued" => "等待识别".into(),
        "running" => "识别中".into(),
        "cancelled" => "识别已取消".into(),
        _ => String::new(),
    }
}
fn add(a: &App) -> Markup {
    let name = a.form.s("newBank");
    html! {
        @if a.ui.yes("manual"){
            form.stack data-submit="create-bank"{
                label{"题库名称" input value=(name) required autofocus maxlength="100" placeholder="例如 大学英语" data-bind="newBank";}
                div.row.end{
                    button type="button" data-do="manual"{"返回"}
                    button.primary disabled[name.trim().is_empty()||a.busy]{"创建并添加题目"}
                }
            }
        }@else{
            div.add-bank{
                div.drop-area{
                    (icon("FileUp"))h2{"导入题库"}
                    p{span.drag-hint{"拖入文件，或点击下方按钮选择。"}"支持 DOCX 和文字型 PDF，最大 20 MB。"}
                    button.primary.tall disabled[a.busy] data-pick="document"{(if a.busy{"正在导入…"}else{"选择文件"})(icon("ArrowRight"))}
                    input hidden aria-label="上传题库文件" type="file" accept=".docx,.pdf" data-file="document";
                    details{
                        summary{"查看文档格式示例"}
                        pre.source-text{"1. 一年有多少个月？（B）\nA. 10 个月\nB. 12 个月\n\n2. 一小时有 60 分钟。（√）"}
                        p{"每道题用题号开头，选项分行。识别后可以对照原文修改、补图并确认答案。扫描件请先转成可复制的文字。"}
                    }
                }
                div.row.wrap.alt-add{
                    button.text disabled[a.busy] data-do="manual"{(icon("FilePenLine"))"手动建题库"}
                    button.text disabled[a.busy] data-pick="bank-zip"{(icon("FileArchive"))"从 ZIP 恢复题库"}
                    input hidden type="file" aria-label="恢复题库" accept=".zip" data-file="bank-zip";
                }
            }
        }
    }
}
pub fn start(a: &App) -> Markup {
    let banks = a.data.arr("banks");
    let job = a
        .data
        .arr("jobs")
        .iter()
        .find(|j| !job_label(j).is_empty() && !by_id(banks, j.s("parent")).yes("archived"));
    let manual = banks
        .iter()
        .find(|b| b.yes("canEdit") && !b.yes("archived"));
    if job.is_none() && manual.is_none() && banks.is_empty() {
        return html! {div.first-start.card{(add(a))}};
    }
    let (status, name, path, label) = if let Some(j) = job {
        (
            job_label(j),
            j.s("name"),
            format!("/imports/{}", j.id()),
            match j.s("status") {
                "cancelled" | "failed" => "重新识别",
                "review" => "继续校对",
                _ => "查看进度",
            },
        )
    } else if let Some(b) = manual {
        (
            "还没有可用题目".into(),
            b.s("name"),
            format!("/banks/{}", b.id()),
            "管理题目",
        )
    } else {
        (
            "暂无可练习的题库".into(),
            "请先添加题目或恢复已归档的题库",
            "/banks".into(),
            "打开题库",
        )
    };
    html! {section.card.resume{p.muted{(status)}h2{(name)}a.button.primary.tall href=(path){(label)(icon("ArrowRight"))}}}
}
pub fn shared_event(a: &mut App, e: &V) -> bool {
    let data = &e["data"];
    match e.s("action") {
        "add-bank" => a.go("/banks?add=1"),
        "manual" => a.ui["manual"] = json!(!a.ui.yes("manual")),
        "create-bank" => a.action(
            "bank-created",
            "POST",
            "/banks",
            json!({"name":a.form.s("newBank").trim()}),
        ),
        "bank-created" => a.go(format!("/banks/{}?new=1", data.id())),
        "file" if matches!(e.s("key"), "document" | "bank-zip") => {
            let restore = e.s("key") == "bank-zip";
            let name = e.s("name").to_lowercase();
            if e.n("size") > 20 * 1024 * 1024 {
                a.notice("文件超过 20 MB，请拆分后再试。", true)
            } else if restore && !name.ends_with(".zip") {
                a.notice("请选择导出的题库 ZIP 文件。", true)
            } else if !restore && !name.ends_with(".docx") && !name.ends_with(".pdf") {
                a.notice("请选择 DOCX 或文字型 PDF 文件。", true)
            } else if restore {
                a.upload("bank-restored", "/banks/restore", "bank-zip")
            } else {
                a.upload("import-start", "/imports", "document")
            }
        }
        "bank-restored" => {
            a.notice("已恢复为独立题库", false);
            a.navigate(format!("/banks/{}", data.id()), true)
        }
        "import-start" => {
            if data.yes("duplicate") {
                a.notice("这份文件已导入，已打开原记录", false)
            }
            let dest = if data.id().is_empty() {
                format!("/banks/{}", data.s("bankId"))
            } else {
                format!("/imports/{}", data.id())
            };
            a.navigate(dest, a.query.has("add"))
        }
        _ => return false,
    }
    true
}
pub fn error(a: &mut App, e: &V) -> bool {
    if e.s("action") == "import-resume" {
        a.loading = false;
        a.error = e.s("error").to_owned();
        return true;
    }
    false
}
pub fn event(a: &mut App, e: &V) {
    if a.page == "import" {
        editor::review_event(a, e);
        return;
    }
    let value = e.s("value");
    match e.s("action") {
        "loaded" => {
            if a.page == "banks" {
                if a.data
                    .arr("jobs")
                    .iter()
                    .any(|j| matches!(j.s("status"), "running" | "queued"))
                {
                    a.later("refresh", 1800)
                }
                if !a.form.has("scope") {
                    a.form["scope"] = json!("all")
                }
                if a.query.has("add") && !a.data.arr("banks").is_empty() {
                    a.open("add")
                }
            } else {
                if let Some(qs) = a.data["questions"].as_array_mut() {
                    qs.sort_by(|x, y| decimal(&x["order"]).total_cmp(&decimal(&y["order"])))
                }
                if a.query.has("new")
                    && !a.ui.yes("begun")
                    && by_id(a.data.arr("banks"), &a.id).yes("canEdit")
                {
                    a.ui["begun"] = json!(true);
                    editor::new_question(a)
                }
            }
        }
        "input" if matches!(e.s("key"), "search" | "chapter" | "type" | "status") => {
            a.ui["page"] = json!(0)
        }
        "clear-filters" => {
            for k in ["search", "type", "status", "chapter"] {
                a.form[k] = json!("")
            }
            a.ui["page"] = json!(0)
        }
        "page" => {
            a.ui["page"] = json!(value.parse::<usize>().unwrap_or_default());
            a.emit(json!({"op":"scroll"}))
        }
        "bank-panel" => {
            let b = by_id(a.data.arr("banks"), &a.id);
            a.form["rename"] = b["name"].clone();
            a.form["shared"] = b["shared"].clone();
            a.open(value)
        }
        "share-toggle" => toggle(&mut a.form["shared"], value),
        "rename" | "archive" | "unarchive" | "share" => {
            let b = match e.s("action") {
                "rename" => json!({"name":a.form.s("rename").trim()}),
                "share" => json!({"shared":a.form["shared"]}),
                s => json!({"archived":s=="archive"}),
            };
            a.action("bank-updated", "PUT", format!("/banks/{}", a.id), b)
        }
        "bank-updated" => {
            a.notice(
                if a.dialog == "share" {
                    "共享权限已更新"
                } else {
                    "题库已更新"
                },
                false,
            );
            a.close();
            a.reload()
        }
        _ => {}
    }
}
fn search(label: &str, value: &str) -> Markup {
    html! {div.search{(icon("Search"))input type="search" aria-label=(label) placeholder=(label) value=(value) data-bind="search";}}
}
fn collection(a: &App) -> Markup {
    let banks = a.data.arr("banks");
    let scope = a.form.s("scope");
    let query = a.form.s("search").trim().to_lowercase();
    let shown = banks
        .iter()
        .filter(|b| {
            (if scope == "archived" {
                b.yes("archived")
            } else {
                !b.yes("archived")
                    && match scope {
                        "mine" => b.yes("canEdit"),
                        "shared" => !b.yes("canEdit"),
                        _ => true,
                    }
            }) && b.s("name").to_lowercase().contains(&query)
        })
        .collect::<Vec<_>>();
    html! {
        div.collection{
            (title("题库","",html!{
                @if !banks.is_empty(){button.primary data-do="add-bank"{(icon("Plus"))"添加题库"}}
            }))
            @if banks.is_empty(){div.first-start.card{(add(a))}}
            @else{
                div.toolbar{
                    div.tabs{
                        @for (k,t) in [("all","全部"),("mine","我的"),("shared","共享给我"),("archived","已归档")]{
                            button aria-pressed=(if scope==k{"true"}else{"false"}) data-do="input" data-key="scope" data-val=(k){(t)}
                        }
                    }
                    (search("搜索题库",a.form.s("search")))
                }
                div.card.list{
                    @for b in &shown{
                        div.bank-line{
                            a.list-link href=(format!("/banks/{}",b.id())){
                                (icon("Library"))
                                div.grow{h3{(b.s("name"))}p.muted.small{
                                    @if !b.yes("canEdit"){"共享 · "}(b.n("questionCount"))" 题可用 · 已练 "(b.n("learned"))" 题"@if b.yes("archived"){" · 已归档"}
                                }}
                                (icon("ChevronRight"))
                            }
                            @if !b.yes("archived"){
                                @if let Some(j)=a.data.arr("jobs").iter().find(|j|j["parent"]==b["id"]&&!job_label(j).is_empty()){
                                    a.button href=(format!("/imports/{}",j.id())){(job_label(j))(icon("ArrowRight"))}
                                }
                            }
                        }
                    }
                    @if shown.is_empty(){
                        (empty(if query.is_empty(){"这里还没有题库"}else{"没有匹配的题库"},html!{
                            @if !query.is_empty(){button.text data-do="clear-filters"{"清空搜索"}}
                        }))
                    }
                }
            }
            @if a.dialog=="add"{(modal("添加题库",false,add(a)))}
        }
    }
}
pub fn pages(page: usize, len: usize, per: usize, op: &str) -> Markup {
    html! {@if len>per{div.row.between.pagination{
        button disabled[page==0] data-do=(op) data-val=(page.saturating_sub(1)){"上一页"}
        span{(page+1)" / "(len.div_ceil(per))}
        button disabled[(page+1)*per>=len] data-do=(op) data-val=(page+1){"下一页"}
    }}}
}
pub fn dropdown(label: &str, key: &str, value: &str, options: &[(&str, &str)]) -> Markup {
    html! {select aria-label=(label) data-bind=(key){
        @for &(v,t) in options{option value=(v) selected[value==v]{(t)}}
    }}
}
fn panel(a: &App, b: &V, job: Option<&V>) -> Markup {
    match a.dialog.as_str() {
        "manage" => modal(
            "管理题库",
            false,
            html! {
                div.menu-list{
                    button data-do="bank-panel" data-val="rename"{(icon("Pencil"))"重命名"}
                    @if let Some(j)=job.filter(|j|job_label(j).is_empty()){a href=(format!("/imports/{}",j.id())){(icon("FileText"))"查看导入原文"}}
                    button data-do="bank-panel" data-val="share"{(icon("Users"))"分享给成员"}
                    a href=(format!("/api/v1/banks/{}/export",b.id())) download{(icon("Download"))"导出题库 ZIP"}
                    @if !b.yes("archived"){button data-do="bank-panel" data-val="archive"{(icon("Archive"))"归档题库"}}
                }
            },
        ),
        "archive" => modal(
            "归档题库",
            false,
            html! {
                p{"归档后，这个题库会暂停练习、组卷和复习。历史记录仍会保留，可以在「已归档」中恢复。"}
                div.row.end{button data-do="close"{"取消"}button.primary data-do="archive" disabled[a.busy]{"确认归档"}}
            },
        ),
        "rename" => modal(
            "重命名",
            false,
            html! {
                form.stack data-submit="rename"{
                    label{"题库名称" input required maxlength="100" value=(a.form.s("rename")) data-bind="rename";}
                    button.primary disabled[a.form.s("rename").trim().is_empty()||a.busy]{"保存名称"}
                }
            },
        ),
        "share" => modal(
            "分享给成员",
            false,
            html! {
                p.muted{"仅分享题目与配图，不分享个人笔记、记录和 AI 设置。"}
                @if !a.data.arr("members").iter().any(|m|m.id()!=a.user.id()){
                    p.notice{"还没有其他成员。请先由管理员在设置中邀请成员注册。"}
                }@else{
                    div.member-list{
                        @for m in a.data.arr("members").iter().filter(|m|m.id()!=a.user.id()){
                            label.check-line{input type="checkbox" checked[a.form.arr("shared").contains(&m["id"])] data-change="share-toggle" value=(m.id());(m.s("username"))}
                        }
                    }
                    button.primary.wide data-do="share" disabled[a.busy]{"保存分享范围"}
                }
            },
        ),
        _ => html! {},
    }
}
fn detail(a: &App) -> Markup {
    let b = by_id(a.data.arr("banks"), &a.id);
    if b.is_null() {
        return empty("无法访问题库", html! {a href="/banks"{"返回题库"}});
    }
    let qs = a.data.arr("questions");
    let job = a.data.arr("jobs").iter().find(|j| j["parent"] == a.id);
    let (edit, archived, n) = (b.yes("canEdit"), b.yes("archived"), b.n("questionCount"));
    let f = &a.form;
    let chapter = f.s("chapter");
    let status = f.s("status");
    let ty = f.s("type");
    let search_text = f.s("search").trim().to_lowercase();
    let favorites = qs.iter().any(|q| q.yes("favorite"));
    let types = TYPES
        .into_iter()
        .filter(|t| ty == *t || qs.iter().any(|q| q["type"] == *t))
        .collect::<Vec<_>>();
    let items = qs
        .iter()
        .filter(|q| {
            q.s("stem").to_lowercase().contains(&search_text)
                && (chapter.is_empty() || q["chapter"] == chapter)
                && (status.is_empty() || q["status"] == status)
                && (ty.is_empty()
                    || if ty == "favorite" {
                        q.yes("favorite")
                    } else {
                        q["type"] == ty
                    })
        })
        .collect::<Vec<_>>();
    let page = (a.ui.n("page") as usize).min(items.len().saturating_sub(1) / 50);
    let subtitle = format!(
        "{}{}共 {} 题",
        if archived {
            "已归档 · "
        } else if edit {
            ""
        } else {
            "共享给我 · "
        },
        if n as usize == qs.len() {
            String::new()
        } else {
            format!("{n} 题可用，")
        },
        qs.len()
    );
    html! {
        div.collection.bank-detail{
            (back("/banks","题库"))
            (title(b.s("name"),&subtitle,html!{div.row.wrap{
                @if edit{
                    button data-do="bank-panel" data-val="manage"{(icon("Ellipsis"))"管理"}
                    @if !archived{button.primary[n==0] data-do="new-q"{(icon("Plus"))"添加题目"}}
                    @else{button.primary data-do="unarchive"{"取消归档"}}
                }
                @if !archived&&n>0{a.button.primary href=(format!("/?bank={}",a.id)){"练习此题库"(icon("ArrowRight"))}}
            }}))
            @if let Some(j)=job.filter(|x|!archived&&!job_label(x).is_empty()){
                a.notice.between href=(format!("/imports/{}",j.id())){(job_label(j))span{"查看导入进度 →"}}
            }
            @if !qs.is_empty(){div.toolbar.filters{
                (search("搜索题干",f.s("search")))
                @if b.arr("chapters").len()>1||!chapter.is_empty(){
                    select aria-label="筛选章节" data-bind="chapter"{
                        option value="" selected[chapter.is_empty()]{"全部章节"}
                        @for ch in b.arr("chapters"){option selected[ch==chapter]{(text(ch))}}
                    }
                }
                @if types.len()>1||favorites||!ty.is_empty(){
                    select aria-label="筛选题型" data-bind="type"{
                        option value="" selected[ty.is_empty()]{"全部题型"}
                        @if favorites||ty=="favorite"{option value="favorite" selected[ty=="favorite"]{"我的收藏"}}
                        @for t in types{option value=(t) selected[t==ty]{(kind(t))}}
                    }
                }
                @if !status.is_empty()||qs.iter().any(|q|q["status"]=="disabled"){
                    (dropdown("筛选状态","status",status,&[("","全部状态"),("confirmed","可用"),("disabled","已停用")]))
                }
            }}
            div.card.list{
                @for (i,q) in items.iter().enumerate().skip(page*50).take(50){
                    article.question-row{
                        span.question-index{(i+1)}
                        div.grow{
                            h3{(q.s("stem"))}
                            p.muted.small{(q.s("chapter"))" · "(kind(q.s("type")))@if q.yes("favorite"){" · 已收藏"}@if q["status"]!="confirmed"{" · 已停用"}}
                        }
                        @if edit{button.text data-do="edit-q" data-id=(q.id()){"编辑"}}
                        @else{button.text data-do="feedback" data-id=(q.id()){"反馈"}}
                    }
                }
                @if items.is_empty(){(empty(if qs.is_empty(){"暂无题目"}else{"没有匹配的题目"},html!{
                    @if !qs.is_empty(){button.text data-do="clear-filters"{"清空筛选"}}
                }))}
            }
            (pages(page,items.len(),50,"page"))
            (panel(a,b,job))
        }
    }
}
pub fn render(a: &App) -> Markup {
    match a.page.as_str() {
        "banks" => collection(a),
        "bank" => detail(a),
        _ => editor::review(a),
    }
}
