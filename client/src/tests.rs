use super::*;

fn event(a: &mut App, action: &str, params: V) -> V {
    a.process(
        &json!({"action":action,"uuid":"test-id","now":2000,"offset":-480,"perf":500})
            .patch(params),
    )
}
fn start(url: &str, data: V) -> App {
    let mut a = App {
        user: json!({"id":"u","username":"本机用户","dailyGoal":20,"role":"admin","localOnly":true}),
        ..App::default()
    };
    event(&mut a, "enter", json!({"url":url}));
    event(&mut a, "loaded", json!({"data":data}));
    a
}
fn q(id: &str) -> V {
    json!({"id":id,"chapter":"第一章","type":"multi","stem":"题干","options":[{"id":"left","text":"甲"},{"id":"right","text":"乙"}]})
}
fn practice() -> App {
    let mut a = start(
        "/practice/p",
        json!({"p":{"id":"p","status":"active","feedback":"each","questions":[q("a"),q("b")],"drafts":{},"results":{}}}),
    );
    event(&mut a, "stored", json!({"data":{}}));
    a
}
fn op<'a>(response: &'a V, tag: &str) -> &'a V {
    response
        .arr("effects")
        .iter()
        .find(|e| e.s("tag") == tag)
        .unwrap_or(&V::Null)
}
#[test]
fn native_json_and_browser_events_select_same_view() {
    let mut c = Client::default();
    let parse = |s: String| serde_json::from_str::<V>(&s).unwrap();
    let out = parse(c.dispatch_json(r#"{"action":"enter","url":"/"}"#).unwrap());
    assert_eq!(op(&out, "identity")["path"], "/me");
    let out = parse(
        c.dispatch_json(r#"{"action":"identity","data":{"setup":true}}"#)
            .unwrap(),
    );
    assert!(out.s("html").contains("创建本机账号"));
    assert!(c.dispatch_json("incomplete").is_err())
}
#[test]
fn preserve_drafts_revisions_and_return_index() {
    let mut a = start(
        "/practice/p",
        json!({"p":{"feedback":"group","questions":[q("a"),q("b")],"drafts":{"a":{"revision":9,"selected":["left"]}}}}),
    );
    let out = event(
        &mut a,
        "stored",
        json!({"data":{"saved":{"a":{"selected":["right"],"revision":7},"b":{"selected":["right"],"revision":10},"foreign":{"selected":["left"],"revision":55}},"index":1}}),
    );
    assert_eq!(a.ui["drafts"]["a"]["selected"], json!(["left"]));
    assert!(!a.ui["drafts"].has("foreign"));
    assert_eq!(a.ui["index"], 1);
    assert_eq!(op(&out, "draft-saved")["meta"]["id"], "b");
    let out = event(&mut a, "answer", json!({"value":"left"}));
    assert_eq!(out["effects"][0]["key"], "quiz-drafts:u:practices:p");
    assert_eq!(
        op(&out, "draft-saved")["body"]["selected"],
        json!(["right", "left"])
    );
    let second = event(&mut a, "answer", json!({"value":"right"}));
    assert_eq!(op(&second, "draft-saved")["body"]["revision"], 2001);
    assert_eq!(
        op(&second, "draft-saved")["body"]["selected"],
        json!(["left"])
    );
}
#[test]
fn retry_latest_answer_before_leaving() {
    let mut a = practice();
    let out = event(&mut a, "answer", json!({"value":"left"}));
    let meta = op(&out, "draft-saved")["meta"].clone();
    let error = json!({"background":true,"completed":true,"meta":meta,"error":"断开"});
    let out = event(&mut a, "draft-saved", error.clone());
    assert!(out.s("html").contains("重试保存"));
    assert!(out.s("warning").contains("尚未保存"));
    let out = event(&mut a, "exit", json!({}));
    assert!(a.busy);
    assert_eq!(op(&out, "draft-saved")["meta"], meta);
    assert!(!out.arr("effects").iter().any(|x| x["op"] == "nav"));
    event(&mut a, "draft-saved", error);
    assert!(!a.busy);
    assert_eq!(a.toast["bad"], true);
    event(&mut a, "retry-save", json!({}));
    let out = event(
        &mut a,
        "draft-saved",
        json!({"meta":meta,"background":true,"completed":true}),
    );
    assert_eq!(out["warning"], "");
    assert!(!a.busy);
    let out = event(&mut a, "exit", json!({}));
    assert_eq!(out["effects"][0]["op"], "nav");
}
#[test]
fn a_late_save_cannot_release_a_newer_submission() {
    let mut a = practice();
    let first = event(&mut a, "answer", json!({"value":"right"}));
    let last = event(&mut a, "mark", json!({}));
    let f = event(&mut a, "submit-one", json!({}));
    assert!(op(&f, "submitted").is_null());
    let stale = event(
        &mut a,
        "draft-saved",
        json!({"background":true,"meta":op(&first,"draft-saved")["meta"]}),
    );
    assert!(op(&stale, "submitted").is_null());
    let current = event(
        &mut a,
        "draft-saved",
        json!({"background":true,"meta":op(&last,"draft-saved")["meta"]}),
    );
    assert_eq!(
        op(&current, "submitted")["body"],
        json!({"questionId":"a","finish":false})
    );
}
#[test]
fn exam_uses_server_deadline_and_submits_only_once() {
    let mut a = start(
        "/exams/x",
        json!({"p":{"status":"active","serverTime":100000,"deadline":160000,"questions":[q("a")],"answers":{}}}),
    );
    let init = event(&mut a, "stored", json!({"data":{}}));
    assert!(init.s("html").contains("01:00"));
    let before = event(&mut a, "tick", json!({"perf":60499}));
    assert!(op(&before, "submitted").is_null());
    let end = event(&mut a, "tick", json!({"perf":60500}));
    assert_eq!(op(&end, "submitted")["path"], "/exams/x/submit");
    let second = event(&mut a, "tick", json!({"perf":61000}));
    assert!(op(&second, "submitted").is_null());
    let late = event(&mut a, "answer", json!({"value":"left"}));
    assert!(op(&late, "draft-saved").is_null());
}
#[test]
fn already_published_candidates_are_read_only() {
    let mut a = start(
        "/imports/j",
        json!({"job":{"status":"review","candidates":[
            {"id":"1","order":1,"reviewed":true,"published":"question-1"},
            {"id":"2","order":2,"reviewed":false,"issues":[]}
        ]}}),
    );
    assert_eq!(a.form["q"]["id"], "2");
    let out = event(&mut a, "switch-q", json!({"id":"1"}));
    assert!(out.s("html").contains("本题已入库"));
    assert!(!out.s("html").contains("确认本题"));
    assert!(out.s("html").contains("待入库 0"));
    assert!(out.s("html").contains("已入库 1"));
}
#[test]
fn changing_question_type_resets_stale_answers_and_options() {
    let mut a = start(
        "/banks/b",
        json!({"banks":[{"id":"b","canEdit":true}],"questions":[q("x")]}),
    );
    event(&mut a, "edit-q", json!({"id":"x"}));
    event(&mut a, "q-choice", json!({"value":"left"}));
    event(&mut a, "q-choice", json!({"value":"right"}));
    event(&mut a, "option-remove", json!({"id":"left"}));
    assert_eq!(a.form["q"]["answer"], json!(["right"]));
    let output = event(&mut a, "input", json!({"key":"q.type","value":"judge"}));
    assert!(output.yes("dirty"));
    assert_eq!(a.form["q"]["options"], json!([]));
    assert_eq!(a.form["q"]["answer"], json!([]));
    event(&mut a, "input", json!({"key":"q.type","value":"single"}));
    assert_eq!(a.form["q"].arr("options").len(), 2);
}
#[test]
fn saved_text_is_escaped_and_not_revealed_while_browsing_reviews() {
    let mut a = start(
        "/reviews",
        json!({"overview":{"reviews":[{"id":"r","parent":"x","question":q("x"),"wrongActive":true,"personal":{"aiExplanationCount":1}}]}}),
    );
    let page = a.render().into_string();
    assert!(page.contains("已保存的 AI 解答"));
    assert!(page.contains("展开会记为已看答案"));
    let out = event(&mut a, "show-saved", json!({"id":"x"}));
    assert_eq!(op(&out, "revealed")["method"], "POST");
    let out = event(
        &mut a,
        "revealed",
        json!({"meta":{"id":"x"},"data":{"count":1,"items":[{"text":"<script>text</script>"}]}}),
    );
    assert!(!out.s("html").contains("<script>"));
    assert!(out.s("html").contains("&lt;script&gt;"));
}
#[test]
fn ai_changing_provider_clears_the_input_and_test_date_is_visible() {
    let mut a = start(
        "/settings/ai",
        json!({"ai":{"configured":true,"tested":12345,"baseUrl":"https://example.org","model":"test","hasKey":true}}),
    );
    assert!(a.render().into_string().contains("已测试连接"));
    event(&mut a, "input", json!({"key":"apiKey","value":"example"}));
    event(
        &mut a,
        "input",
        json!({"key":"baseUrl","value":"https://new.example.org"}),
    );
    assert_eq!(a.form["apiKey"], "");
    event(&mut a, "input", json!({"key":"preset","value":"deepseek"}));
    assert_eq!(a.form["model"], "deepseek-flash");
}
#[test]
fn pending_restore_requires_acknowledgement_and_file_size_check() {
    let mut a = start("/settings?section=data", json!({"backups":[]}));
    event(
        &mut a,
        "file",
        json!({"key":"backup","name":"a.zip","size":200*1024*1024+1}),
    );
    assert!(a.dialog.is_empty());
    event(
        &mut a,
        "file",
        json!({"key":"backup","name":"a.zip","size":200}),
    );
    let out = event(&mut a, "restore", json!({}));
    assert!(op(&out, "restored").is_null());
    event(&mut a, "input", json!({"key":"approved","value":true}));
    let out = event(&mut a, "restore", json!({}));
    assert_eq!(
        op(&out, "restored")["path"],
        "/admin/restore?confirm=RESTORE"
    )
}
