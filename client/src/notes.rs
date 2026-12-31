//! Private notes, question feedback and opt-in AI explanations.
//! Metadata alone must never mark a question as seen.
use super::*;

fn base(id: &str) -> String {
    format!("/questions/{id}/ai-explanations")
}
fn personal(a: &mut App) {
    a.ui["dialogError"] = V::Null;
    let id = a.ui.s("noteId");
    a.emit(
        json!({"op":"fetch","method":"GET","path":format!("/questions/{id}/personal"),
        "latest":"personal","tag":"personal","meta":{"id":id},"background":true}),
    );
}
fn reveal(a: &mut App, id: &str) {
    a.ui["saved"][id]["loading"] = json!(true);
    a.ui["saved"][id]["error"] = V::Null;
    a.emit(
        json!({"op":"fetch","method":"POST","path":format!("{}/reveal",base(id)),
        "latest":format!("reveal-{id}"),"background":true,"tag":"revealed","meta":{"id":id}}),
    )
}
pub fn for_result(a: &mut App, id: &str, attempt: &str) {
    if attempt.is_empty() || a.ui.s("attempt") == attempt {
        return;
    }
    a.ui["attempt"] = json!(attempt);
    a.ui["aiId"] = json!(id);
    a.ui["saved"][id]["open"] = json!(true);
    reveal(a, id)
}
pub fn reset_chat(a: &mut App) {
    for k in [
        "attempt", "aiId", "aiOpen", "history", "asking", "saving", "aiError",
    ] {
        a.ui[k] = V::Null
    }
    a.form["message"] = V::Null
}
fn profile(a: &mut App) {
    a.ui["aiError"] = V::Null;
    a.emit(json!({"op":"fetch","method":"GET","path":"/ai","latest":"study-ai","tag":"ai-profile","background":true}))
}
pub fn open_ai(a: &mut App) {
    a.ui["aiOpen"] = json!(true);
    if a.ui["profile"].is_null() {
        profile(a)
    }
}
fn undo(a: &mut App, id: &str, removed: &str) {
    if removed.is_empty() {
        a.ui["saved"][id]["busy"] = json!(false);
        a.notice("暂无可恢复的 AI 解答", true);
        return;
    }
    a.emit(
        json!({"op":"fetch","method":"POST","path":format!("{}/{removed}/restore",base(id)),
        "tag":"ai-restored","meta":{"id":id},"background":true}),
    )
}
pub fn event(a: &mut App, e: &V) -> bool {
    let data = &e["data"];
    let meta = &e["meta"];
    let id = e.id();
    let qid = meta.id();
    match e.s("action") {
        "note" => {
            a.open("note");
            a.ui["noteId"] = json!(id);
            a.form["note"] = V::Null;
            personal(a)
        }
        "retry-personal" => personal(a),
        "personal" => {
            if a.dialog == "note" && a.ui.s("noteId") == qid {
                let v = json!({"note":data.s("note"),"reason":data.s("reason"),"favorite":data.yes("favorite")});
                a.ui["original"] = v.clone();
                a.form["note"] = v
            }
        }
        "input" if e.s("key").starts_with("note.") => a.dirty = a.form["note"] != a.ui["original"],
        "save-note" => a.action(
            "note-saved",
            "PUT",
            format!("/questions/{}/personal", a.ui.s("noteId")),
            a.form["note"].clone(),
        ),
        "note-saved" => {
            a.close();
            a.notice("笔记已保存", false);
            if a.page == "reviews" {
                a.reload()
            }
        }
        "feedback" => {
            a.ui["feedbackId"] = json!(id);
            a.form["feedback"] = V::Null;
            a.open("feedback")
        }
        "send-feedback" => a.action(
            "sent-feedback",
            "POST",
            format!("/questions/{}/feedback", a.ui.s("feedbackId")),
            json!({"text":a.form.s("feedback").trim()}),
        ),
        "sent-feedback" => {
            a.close();
            a.notice("已发给题库所有者", false)
        }
        "show-saved" => {
            let open = !a.ui["saved"][id].yes("open");
            a.ui["saved"][id]["open"] = json!(open);
            if open {
                reveal(a, id)
            }
        }
        "retry-saved" => reveal(a, id),
        "revealed" => {
            a.ui["saved"][qid]["loading"] = json!(false);
            a.ui["saved"][qid]["meta"] = data.clone()
        }
        "remove-ai" => {
            a.ui["saved"][id]["busy"] = json!(true);
            a.emit(
                json!({"op":"fetch","method":"DELETE","path":format!("{}/{}",base(id),e.s("value")),
                "tag":"ai-removed","meta":{"id":id},"background":true}),
            )
        }
        "restore-ai" => {
            a.ui["saved"][id]["busy"] = json!(true);
            let removed = a.ui["saved"][id]["meta"]["lastRemoved"].id().to_owned();
            if removed.is_empty() {
                a.emit(json!({"op":"fetch","method":"GET","path":base(id),"tag":"find-removed","meta":{"id":id},"background":true}))
            } else {
                undo(a, id, &removed)
            }
        }
        "find-removed" => undo(a, qid, data["lastRemoved"].id()),
        "ai-restored" | "ai-removed" | "saved-reply" => {
            a.ui["saved"][qid]["busy"] = json!(false);
            let is_reply = e.s("action") == "saved-reply";
            a.ui["saved"][qid]["meta"] = if is_reply {
                data["metadata"].clone()
            } else {
                data.clone()
            };
            if is_reply && a.ui.s("attempt") == meta.s("attempt") {
                a.ui["saving"] = V::Null;
                if let Some(msg) = a.ui["history"]
                    .as_array_mut()
                    .and_then(|xs| xs.iter_mut().find(|x| x.id() == meta.s("reply")))
                {
                    msg["savedId"] = data["entry"]["id"].clone()
                }
            }
            a.notice(
                match e.s("action") {
                    "ai-restored" => "已恢复到本题的 AI 解答",
                    "ai-removed" => "解答已移除，可撤销最近一次移除",
                    _ => "已保存到本题，下次可以直接查看",
                },
                false,
            );
            if a.ui["saved"][qid].yes("open") {
                reveal(a, qid)
            }
        }
        "show-ai" => {
            if a.ui.yes("aiOpen") {
                a.ui["aiOpen"] = json!(false)
            } else {
                open_ai(a)
            }
        }
        "configure-ai" => {
            a.emit(json!({"op":"storage","remember":a.ui["aiId"]}));
            a.emit(json!({"op":"nav","url":"/settings/ai","from":a.url}))
        }
        "retry-profile" => profile(a),
        "ai-profile" => a.ui["profile"] = data.clone(),
        "ask-ai" => {
            if a.ui.yes("asking") {
                return true;
            }
            a.ui["asking"] = json!(true);
            let msg = a.form.s("message").trim();
            let msg = if msg.is_empty() {
                "请解释这道题，并说明易错点。"
            } else {
                msg
            };
            let history =
                a.ui.arr("history")
                    .iter()
                    .map(|x| x.choose(&["role", "content"]))
                    .collect::<Vec<_>>();
            a.emit(json!({"op":"fetch","method":"POST","path":"/ai/explain","tag":"ai-answered","background":true,
                "body":{"attemptId":a.ui["attempt"],"message":msg,"history":history},"meta":{"attempt":a.ui["attempt"],"message":msg}}))
        }
        "ai-answered" if a.ui.s("attempt") == meta.s("attempt") => {
            a.ui["asking"] = json!(false);
            a.form["message"] = V::Null;
            if !a.ui["history"].is_array() {
                a.ui["history"] = json!([])
            }
            a.ui["history"].as_array_mut().unwrap().extend([
                json!({"role":"user","content":meta["message"]}),
                json!({"role":"assistant","id":a.uuid,"content":data["text"],"model":data["model"]})
            ])
        }
        "save-reply" => {
            if !a.ui.s("saving").is_empty() {
                return true;
            }
            a.ui["saving"] = json!(id);
            let item = by_id(a.ui.arr("history"), id);
            a.emit(json!({"op":"fetch","method":"POST","path":base(a.ui.s("aiId")),"tag":"saved-reply","background":true,
                "body":{"attemptId":a.ui["attempt"],"text":item["content"],"model":item["model"]},
                "meta":{"id":a.ui["aiId"],"attempt":a.ui["attempt"],"reply":id}}))
        }
        _ => return false,
    }
    true
}
pub fn error(a: &mut App, e: &V) -> bool {
    let meta = &e["meta"];
    match e.s("action") {
        "personal" => a.ui["dialogError"] = e["error"].clone(),
        "revealed" => {
            a.ui["saved"][meta.id()]["error"] = e["error"].clone();
            a.ui["saved"][meta.id()]["loading"] = json!(false)
        }
        "ai-restored" | "ai-removed" | "find-removed" => {
            a.ui["saved"][meta.id()]["busy"] = json!(false);
            a.notice(e.s("error"), true)
        }
        "ai-profile" => a.ui["aiError"] = e["error"].clone(),
        "saved-reply" | "ai-answered" => {
            if a.ui.s("attempt") == meta.s("attempt") {
                a.ui[if e.s("action") == "ai-answered" {
                    "asking"
                } else {
                    "saving"
                }] = V::Null;
                a.notice(e.s("error"), true)
            }
        }
        _ => return false,
    }
    true
}
pub fn dialogs(a: &App) -> Markup {
    match a.dialog.as_str() {
        "note" => {
            let n = &a.form["note"];
            modal(
                "我的笔记与错因",
                a.dirty,
                html! {
                    @if !a.ui.s("dialogError").is_empty(){p.error{(a.ui.s("dialogError"))}button data-do="retry-personal"{"重试"}}
                    @else if n.is_null(){(loading(""))}
                    @else{
                        label{"错因" select data-bind="note.reason"{
                            option value=""{"尚未标记"}
                            @for reason in ["知识点不熟","概念混淆","审题疏忽","计算出错","原题存疑","其他"]{option selected[reason==n.s("reason")]{(reason)}}
                        }}
                        label{"学习笔记" textarea rows="5" data-bind="note.note"{(n.s("note"))}}
                        label.check-line{input type="checkbox" checked[n.yes("favorite")] data-bind="note.favorite";"收藏这道题"}
                        button.primary disabled[a.busy||!a.dirty] data-do="save-note"{(if a.busy{"保存中…"}else{"保存笔记"})}
                    }
                },
            )
        }
        "feedback" => modal(
            "反馈题目问题",
            false,
            html! {
                form.stack data-submit="send-feedback"{
                    label{"问题描述" textarea rows="4" required maxlength="1000" data-bind="feedback" placeholder="请说明题干、答案或配图的问题"{(a.form.s("feedback"))}}
                    div.row.end{
                        button type="button" data-do="close"{"取消"}
                        button.primary disabled[a.form.s("feedback").trim().is_empty()||a.busy]{"提交反馈"}
                    }
                }
            },
        ),
        _ => html! {},
    }
}

pub fn saved(a: &App, id: &str, version: i64, info: &V) -> Markup {
    let s = &a.ui["saved"][id];
    let meta = &s["meta"];
    let open = s.yes("open");
    let n = if meta.is_null() {
        info.n("aiExplanationCount")
    } else {
        meta.n("count")
    };
    let removed =
        !meta["lastRemoved"].is_null() || meta.is_null() && info.yes("hasRemovedAIExplanation");
    if n == 0 && !removed && s.s("error").is_empty() {
        return html! {};
    }
    html! {section.saved-ai-answers aria-label="本题已保存的AI解答"{
        div.saved-ai-toolbar{
            button.text.saved-ai-toggle data-do="show-saved" data-id=(id) aria-expanded=(if open{"true"}else{"false"}){
                (icon("BookmarkCheck"))span{"已保存的 AI 解答（"(n)"）"}(icon(if open{"ChevronUp"}else{"ChevronDown"}))
            }
            @if removed{button.text.small disabled[s.yes("busy")] data-do="restore-ai" data-id=(id){(icon("RotateCcw"))"撤销最近移除"}}
        }
        @if !open{p.saved-ai-hint.small.muted{"作答前展开会记为已看答案，今天再做这道题不会推进复习。"}}
        @else{div.saved-ai-content{
            p.small.muted{"只有你能看到这些解答。"}
            @if s.yes("loading"){p.small.muted role="status"{"正在读取已保存的解答…"}}
            @else if !s.s("error").is_empty(){div.notice role="alert"{(s.s("error"))button.text data-do="retry-saved" data-id=(id){"重试读取"}}}
            @else if n==0{p.saved-ai-empty.small.muted{"还没有保存解答。向 AI 提问后，点击回复下方的“保存解答”。"}}
            @for item in meta.arr("items").iter().filter(|v|v.has("text")){
                article.saved-ai-entry{
                    div.saved-ai-entry-header{
                        div.small.muted{span{(a.date(item.n("savedAt").max(item.n("created"))))}@if !item.s("model").is_empty(){span{" · "(item.s("model"))}}}
                        button.text.small disabled[s.yes("busy")||s.yes("loading")] data-do="remove-ai" data-id=(id) data-val=(item.id()){(icon("Trash2"))"移除"}
                    }
                    @if version!=0&&item.has("questionVersion")&&item.n("questionVersion")!=version{
                        p.notice.small.saved-ai-version{"此解答对应题目第 "(item.n("questionVersion"))" 版，当前展示第 "(version)" 版，请核对题意与答案。"}
                    }
                    div.saved-ai-answer-text{(item.s("text"))}
                }
            }
        }}
    }}
}
pub fn chat(a: &App) -> Markup {
    if !a.ui.yes("aiOpen") {
        return html! {};
    }
    let p = &a.ui["profile"];
    let history = a.ui.arr("history");
    let saving = a.ui.s("saving");
    let asking = a.ui.yes("asking");
    let items = a.ui["saved"][a.ui.s("aiId")]["meta"].arr("items");
    html! {
        @if !a.ui.s("aiError").is_empty(){p.error{(a.ui.s("aiError"))}button data-do="retry-profile"{"重试"}}
        @else if p.is_null(){(loading(""))}
        @else if !p.yes("configured"){
            p.small.muted{"使用自己的 AI 服务获取解答。" a href="/settings/ai" data-do="configure-ai"{"配置 AI 服务"}}
        }@else{
            section.ai-panel{
                div.row.between{h3{"AI 讲解"}a.text href="/settings/ai" data-do="configure-ai"{"服务设置"}}
                p.muted.small{"发送本题文字、选项、作答与本框对话，暂不发送配图。回答供学习参考，评分依据仍是已确认答案。"}
                @for m in history{
                    @let user=m.s("role")=="user";
                    div.chat-message.user[user].assistant[!user]{
                        strong{(if user{"我"}else{"AI"})}p{(m.s("content"))}
                        @if !user{
                            div.saved-ai-chat-actions{
                                @if m.has("savedId")&&items.iter().any(|item|item.id()==m.s("savedId")){
                                    span.small.muted{(icon("Check"))" 已保存"}
                                }@else{
                                    button.small disabled[!saving.is_empty()] data-do="save-reply" data-id=(m.id()){
                                        (icon("Bookmark"))(if saving==m.id(){"正在保存…"}else{"保存解答"})
                                    }
                                }
                            }
                        }
                    }
                }
                form.row data-submit="ask-ai"{
                    input aria-label="向AI提问" placeholder="这道题为什么选这个答案？" data-bind="message" value=(a.form.s("message")) maxlength="3000";
                    button disabled[asking]{(if asking{"思考中…"}else if history.is_empty(){"讲解本题"}else{"追问"})(icon("Send"))}
                }
            }
        }
    }
}
