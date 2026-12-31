//! Deterministic tests of the shipped service code. No test-only HTTP routes,
//! wall-clock waits, network providers, credentials or user directories.
use crate::{accounts, ai, banks, common::*, domain::*, study};
use tempfile::{tempdir, TempDir};

const DAY: i64 = 86_400_000;
fn fixture() -> (Store, TempDir) {
    let tmp = tempdir().unwrap();
    let mut db = Store::open(tmp.path()).unwrap();
    db.set_time(
        chrono::DateTime::parse_from_rfc3339("2026-10-22T15:59:59Z")
            .unwrap()
            .timestamp_millis(),
    );
    db.put(
        "banks",
        json!({"id":"b","owner":"u","name":"题库","shared":[]}),
    )
    .unwrap();
    db.put(
        "users",
        json!({"id":"u","username":"甲用户","role":"admin","localOnly":true,"dailyGoal":20}),
    )
    .unwrap();
    db.put(
        "users",
        json!({"id":"v","username":"乙用户","role":"member","dailyGoal":15}),
    )
    .unwrap();
    (db, tmp)
}
fn q(id: &str) -> V {
    json!({"id":id,"owner":"u","parent":"b","type":"single","chapter":"第一章","stem":"一年有几个月？",
           "options":[{"id":"A","text":"12"},{"id":"B","text":"10"}],
           "answer":["A"],"explanation":"一年有十二个月。","sourceText":"原文","status":"confirmed","version":1})
}
fn api(db: &Store, user: &str, m: &str, url: &str, b: V) -> Result<V> {
    let (p, q) = url.split_once('?').unwrap_or((url, ""));
    let path = p.trim_start_matches('/').split('/').collect::<Vec<_>>();
    let mut query = json!({});
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            query[k] = json!(v)
        }
    }
    let user = db.get("users", user)?;
    let c = Call {
        path: &path,
        query: &query,
        method: m,
        body: &b,
        user: &user,
        session: "",
        native: true,
        local: true,
        tls: false,
        upload: None,
    };
    let reply = match path[0] {
        "banks" | "feedback" => return banks::route(db, &c),
        "questions" if path.get(2) == Some(&"ai-explanations") => ai::route(db, &c)?,
        "questions" if path.get(2) != Some(&"consolidate") => return banks::route(db, &c),
        "ai" => ai::route(db, &c)?,
        "me" | "admin" | "invites" | "members" | "register" | "login" | "logout" | "setup" => {
            accounts::route(db, &c)?
        }
        _ => return study::route(db, &c),
    };
    match reply {
        Reply::Json(v) | Reply::Cookie(v, _) => Ok(v),
        _ => panic!("unexpected I/O in unit test"),
    }
}
fn get(db: &Store, path: &str) -> V {
    api(db, "u", "GET", path, V::Null).unwrap()
}
fn post(db: &Store, path: &str, b: V) -> V {
    api(db, "u", "POST", path, b).unwrap()
}
fn put(db: &Store, path: &str, b: V) -> V {
    api(db, "u", "PUT", path, b).unwrap()
}
fn attempt_one(db: &Store, id: &str, opt: &str, confidence: &str, mutation: &str) -> V {
    attempt(
        db,
        "u",
        &q(id),
        &json!({"selected":[opt],"confidence":confidence,"duration":10}),
        "practice",
        mutation,
    )
    .unwrap()
}

#[test]
fn stable_option_ids_and_exact_set_grading() {
    let mut item = q("x");
    item["options"].as_array_mut().unwrap().reverse();
    assert!(grade(&item, &["A".into()]));
    assert!(!grade(&item, &[]));
    assert!(!grade(&item, &["A".into(), "B".into()]));
    let m = item.patch(json!({"type":"multi","answer":["A","B"]}));
    assert!(grade(&m, &["B".into(), "A".into()]));
    assert!(!grade(&m, &["A".into()]));
    let j = json!({"type":"judge","answer":["false"]});
    assert!(grade(&j, &["false".into()]));
    assert!(!grade(&j, &["true".into()]))
}
#[test]
fn validation_rejects_missing_content() {
    assert!(problems(&q("a")).is_empty());
    for extra in [
        json!({"options":[]}),
        json!({"stem":" "}),
        json!({"answer":[]}),
        json!({"answer":["missing"]}),
        json!({"answer":["A","B"]}),
        json!({"mediaRequired":true}),
        json!({"type":"other"}),
        json!({"type":"judge"}),
        json!({"stem":"题目（A）和题目（B）"}),
        json!({"options":[{"id":"A","text":"A"},{"id":"A","text":"B"}]}),
    ] {
        assert!(!problems(&q("q").patch(extra)).is_empty())
    }
}
#[test]
fn fixed_study_zone_leap_days_and_year_boundaries() {
    let (db, _dir) = fixture();
    assert_eq!(day(db.now()), "2026-10-22");
    assert_eq!(day(db.now() + 1000), "2026-10-23");
    assert_eq!(add_days("2024-02-28", 1), "2024-02-29");
    assert_eq!(add_days("2024-02-29", 1), "2024-03-01");
    assert_eq!(add_days("2026-12-31", 1), "2027-01-01");
}
#[test]
fn wrong_guess_retry_archive_reset_and_pause() {
    let (mut db, _dir) = fixture();
    db.put("questions", q("x")).unwrap();
    let record = |db: &Store| db.get("reviews", "u:x").unwrap();
    let wrong = attempt_one(&db, "x", "B", "certain", "1");
    assert_eq!(wrong, attempt_one(&db, "x", "A", "certain", "1"));
    assert!(wrong.yes("first"));
    assert!(!wrong.yes("correct"));
    assert_eq!(record(&db)["due"], "2026-10-23");
    assert_eq!(record(&db)["wrongCount"], 1);
    assert!(!attempt_one(&db, "x", "A", "certain", "2").yes("independent"));
    db.set_time(db.now() + 2000);
    attempt_one(&db, "x", "A", "guess", "3");
    assert_eq!(record(&db)["stage"], 0);
    assert!(record(&db).yes("uncertain"));
    assert_eq!(record(&db)["due"], "2026-10-24");
    db.set_time(db.now() + DAY);
    attempt_one(&db, "x", "A", "certain", "4");
    assert!(record(&db).yes("wrongActive"));
    db.set_time(db.now() + DAY);
    attempt_one(&db, "x", "A", "certain", "5");
    assert!(!record(&db).yes("wrongActive"));
    assert!(record(&db).yes("archived"));
    assert_eq!(record(&db)["stage"], 2);
    db.set_time(db.now() + DAY);
    attempt_one(&db, "x", "B", "certain", "6");
    assert_eq!(record(&db)["stage"], 0);
    assert!(record(&db).yes("wrongActive"));
    put(&db, "banks/b", json!({"archived":true}));
    assert_eq!(get(&db, "stats")["paused"], 1);
    assert!(select(&db, "u", &json!({}), false).unwrap().is_empty());
}
#[test]
fn repeated_practice_does_not_advance_a_day() {
    let (mut db, _dir) = fixture();
    db.put("questions", q("x")).unwrap();
    for (i, interval) in [1, 3, 7, 14, 30, 30].iter().enumerate() {
        let a = attempt_one(&db, "x", "A", "certain", &i.to_string());
        assert!(a.yes("independent"));
        assert_eq!(a.yes("first"), i == 0);
        assert_eq!(
            db.get("reviews", "u:x").unwrap()["due"],
            add_days(&day(db.now()), *interval)
        );
        assert!(!attempt_one(&db, "x", "A", "certain", &format!("r{i}")).yes("independent"));
        db.set_time(db.now() + DAY);
    }
    let stats = get(&db, "stats");
    assert_eq!(stats["first"]["total"], 1);
    assert_eq!(stats["review"]["total"], 5);
    assert_eq!(stats["duration"], 120);
}
#[test]
fn skip_is_not_an_attempted_question() {
    let (mut db, _dir) = fixture();
    db.put("questions", q("x")).unwrap();
    let skipped = attempt(&db, "u", &q("x"), &V::Null, "practice", "1").unwrap();
    assert!(!skipped.yes("answered") && !skipped.yes("first"));
    assert_eq!(get(&db, "unanswered")[0]["questionId"], "x");
    assert_eq!(
        get(&db, "reviews?overview=1")["unanswered"],
        get(&db, "unanswered")
    );
    assert_eq!(
        post(&db, "practices/preview", json!({"filter":"new"}))["total"],
        1
    );
    assert_eq!(get(&db, "reviews"), json!([]));
    post(&db, "questions/x/consolidate", V::Null);
    assert_eq!(
        post(&db, "practices/preview", json!({"filter":"due"}))["total"],
        1
    );
    db.set_time(db.now() + DAY);
    assert!(attempt_one(&db, "x", "B", "certain", "2").yes("first"));
    assert_eq!(get(&db, "unanswered"), json!([]));
    assert_eq!(
        post(&db, "practices/preview", json!({"filter":"new"}))["total"],
        0
    );
}
#[test]
fn history_capped_and_partitioned_by_member() {
    let (db, _dir) = fixture();
    db.put("questions", q("x")).unwrap();
    for i in 0..18 {
        attempt_one(&db, "x", "B", "certain", &i.to_string());
    }
    let ov = get(&db, "reviews?overview=1");
    assert_eq!(ov["reviews"], get(&db, "reviews"));
    assert_eq!(ov["reviews"][0].arr("history").len(), 10);
    assert_eq!(ov["reviews"][0]["wrongCount"], 18);
    assert_eq!(api(&db, "v", "GET", "reviews", V::Null).unwrap(), json!([]));
    put(&db, "reviews/x", json!({"archived":true}));
    assert_eq!(
        post(&db, "practices/preview", json!({"filter":"wrong"}))["total"],
        0
    );
    put(&db, "reviews/x", json!({"archived":false}));
    assert_eq!(
        post(&db, "practices/preview", json!({"filter":"wrong"}))["total"],
        1
    );
}
#[test]
fn time_allocation_and_shortages() {
    let (db, _dir) = fixture();
    for i in 0..40 {
        db.put("questions", q(&i.to_string())).unwrap();
    }
    let v = json!({"mode":"time","minutes":10,"types":["single"],"counts":{"single":1,"multi":1,"judge":1}});
    let result = build_exam(&db, "u", &v, false).unwrap();
    assert_eq!(result["minutes"], 10);
    assert_eq!(result["total"], 12);
    assert_eq!(result["counts"]["multi"], 0);
    assert_eq!(
        result.clone().without(&["questions"]),
        build_exam(&db, "u", &v, true).unwrap()
    );
    let shortage = post(
        &db,
        "exams/preview",
        json!({"counts":{"single":41,"multi":0,"judge":0}}),
    );
    assert!(!shortage.yes("ok"));
    assert_eq!(shortage["shortages"][0]["missing"], 1);
    for bad in [
        json!({"counts":{"single":301}}),
        json!({"types":[]}),
        json!({"counts":{"single":"abc"}}),
    ] {
        assert_eq!(
            api(&db, "u", "POST", "exams/preview", bad)
                .unwrap_err()
                .status(),
            400
        )
    }
}
#[test]
fn timed_exam_retries_snapshots_and_exact_deadline() {
    let (mut db, _dir) = fixture();
    db.put("questions", q("x")).unwrap();
    let b = json!({"name":"测试","counts":{"single":1,"multi":0,"judge":0},"points":{"single":5},"finalMinutes":1,"mutationId":"m"});
    let id = post(&db, "exams", b.clone());
    assert_eq!(id, post(&db, "exams", b));
    assert_eq!(get(&db, "exams").as_array().unwrap().len(), 1);
    let p = format!("exams/{}", id.id());
    let deadline = db.now() + 60_000;
    assert_eq!(db.next_deadline().unwrap(), Some(deadline));
    let detail = get(&db, &p);
    for k in ["answer", "explanation", "sourceText"] {
        assert!(!detail["questions"][0].has(k))
    }
    put(
        &db,
        &format!("{p}/answers"),
        json!({"questionId":"x","selected":["A"],"revision":4,"marked":true}),
    );
    put(
        &db,
        &format!("{p}/answers"),
        json!({"questionId":"x","selected":["B"],"revision":3}),
    );
    assert_eq!(get(&db, "exams?active=1")[0]["answered"], 1);
    assert!(get(&db, &p)["answers"]["x"].yes("marked"));
    db.set_time(deadline - 1);
    study::expire(&db).unwrap();
    assert_eq!(get(&db, &p)["status"], "active");
    db.set_time(deadline);
    study::expire(&db).unwrap();
    assert_eq!(db.next_deadline().unwrap(), None);
    assert_eq!(get(&db, &p)["score"], 5);
    assert_eq!(
        api(
            &db,
            "u",
            "PUT",
            &format!("{p}/answers"),
            json!({"questionId":"x","revision":5,"selected":["B"]})
        )
        .unwrap_err()
        .status(),
        409
    );
    post(&db, &format!("{p}/submit"), V::Null);
    assert_eq!(db.mine("attempts", "u").unwrap().len(), 1);
    assert_eq!(get(&db, "stats")["duration"], 0);
}
#[test]
fn group_practice_no_leaks_and_draft_resume() {
    let (db, dir) = fixture();
    db.put("questions", q("x")).unwrap();
    let p = format!(
        "practices/{}",
        text(&post(
            &db,
            "practices",
            json!({"count":1,"feedback":"group"})
        ))
    );
    let body = json!({"questionId":"x","marked":true,"selected":["A"],"revision":9,"confidence":"uncertain","duration":19});
    put(&db, &format!("{p}/draft"), body.clone());
    put(
        &db,
        &format!("{p}/draft"),
        json!({"questionId":"x","selected":["B"],"revision":8}),
    );
    assert_eq!(get(&db, "practices?active=1")[0]["answered"], 1);
    assert_eq!(
        api(
            &db,
            "u",
            "POST",
            &format!("{p}/submit"),
            json!({"questionId":"x"})
        )
        .unwrap_err()
        .status(),
        400
    );
    drop(db);
    let db = Store::open(dir.path()).unwrap();
    let saved = get(&db, &p);
    assert_eq!(saved["drafts"]["x"], body.without(&["questionId"]));
    assert!(saved["questions"][0].get("answer").is_none());
    assert_eq!(saved["results"], json!({}));
    assert!(api(&db, "v", "GET", &p, V::Null).is_err());
    let result = post(&db, &format!("{p}/submit"), json!({"finish":true}));
    assert!(result["results"]["x"].yes("correct"));
    assert_eq!(get(&db, "practices?active=1"), json!([]));
    assert_eq!(result, get(&db, &p));
}
#[test]
fn completed_answer_cannot_be_modified_by_a_late_retry() {
    let (db, _dir) = fixture();
    for id in ["x", "y"] {
        db.put("questions", q(id)).unwrap();
    }
    let p = format!(
        "practices/{}",
        text(&post(&db, "practices", json!({"count":2})))
    );
    put(
        &db,
        &format!("{p}/draft"),
        json!({"questionId":"x","selected":["B"],"revision":9}),
    );
    let result = post(&db, &format!("{p}/submit"), json!({"questionId":"x"}));
    assert!(!result["results"]["x"].yes("correct"));
    assert_eq!(result["status"], "active");
    put(
        &db,
        &format!("{p}/draft"),
        json!({"questionId":"x","selected":["A"],"revision":10}),
    );
    assert_eq!(get(&db, &p)["drafts"]["x"]["selected"], json!(["B"]));
    assert_eq!(
        post(&db, &format!("{p}/submit"), json!({"finish":true}))["results"]["x"],
        result["results"]["x"]
    );
}

#[test]
fn local_identity_is_never_given_to_a_lan_client() {
    let tmp = tempdir().unwrap();
    let db = Store::open(tmp.path()).unwrap();
    accounts::initialize(&db).unwrap();
    accounts::initialize(&db).unwrap();
    assert!(accounts::identity(&db, false, "").unwrap().is_null());
    let user = accounts::identity(&db, true, "").unwrap();
    assert!(user.yes("localOnly"));
    assert_eq!(user["role"], "admin");
    assert_eq!(user["username"], "本机用户");
    assert_eq!(db.all("users").unwrap().len(), 1);
    assert!(api(
        &db,
        user.id(),
        "PUT",
        "me",
        json!({"password":"short","dailyGoal":50})
    )
    .is_err());
    assert!(api(
        &db,
        user.id(),
        "PUT",
        "me",
        json!({"password":"sample temporary pass","dailyGoal":50})
    )
    .unwrap()
    .yes("passwordChanged"));
    assert!(accounts::identity(&db, true, "").unwrap().is_null());
    drop(db);
    let db = Store::open(tmp.path()).unwrap();
    accounts::initialize(&db).unwrap();
    assert!(accounts::identity(&db, true, "").unwrap().is_null());
    assert_eq!(db.all("users").unwrap().len(), 1);
    let me = post(
        &db,
        "login",
        json!({"username":"本机用户","password":"sample temporary pass"}),
    );
    assert_eq!(me["user"]["dailyGoal"], 50);
    assert!(!me["user"].has("password"))
}
#[test]
fn permissions_and_member_feedback_follow_the_owner() {
    let (db, _dir) = fixture();
    db.put("questions", q("x")).unwrap();
    let browse = || api(&db, "v", "GET", "banks/b/questions?edit=1", V::Null);
    assert_eq!(browse().unwrap_err().status(), 403);
    put(&db, "banks/b", json!({"shared":["v","v","u","absent"]}));
    let qs = browse().unwrap();
    assert_eq!(qs[0]["canEdit"], false);
    assert!(!qs[0].has("answer"));
    assert_eq!(
        api(&db, "v", "PUT", "questions/x", q("x"))
            .unwrap_err()
            .status(),
        403
    );
    api(
        &db,
        "v",
        "POST",
        "questions/x/feedback",
        json!({"text":"请核对题目"}),
    )
    .unwrap();
    let msg = get(&db, "feedback")[0].clone();
    assert_eq!(msg["text"], "请核对题目");
    put(&db, &format!("feedback/{}", msg.id()), V::Null);
    assert!(get(&db, "feedback")[0].yes("resolved"));
    put(&db, "banks/b", json!({"shared":[]}));
    assert_eq!(browse().unwrap_err().status(), 403);
    assert!(api(&db, "v", "POST", "practices", json!({"questionIds":["x"]})).is_err());
    assert!(api(&db, "v", "GET", "admin/users", V::Null).is_err());
}
#[test]
fn invitation_is_single_use_and_revocable() {
    let (db, _dir) = fixture();
    let invite = post(&db, "invites", V::Null);
    let body =
        json!({"token":invite.id(),"username":"学习成员","password":"temporary sample password"});
    let v = api(&db, "", "POST", "register", body.clone()).unwrap();
    assert_eq!(v["user"]["role"], "member");
    assert!(api(
        &db,
        "",
        "POST",
        "register",
        body.clone().patch(json!({"username":"第二成员"}))
    )
    .is_err());
    let second = post(&db, "invites", V::Null);
    api(
        &db,
        "u",
        "DELETE",
        &format!("invites/{}", second.id()),
        V::Null,
    )
    .unwrap();
    assert!(api(
        &db,
        "",
        "POST",
        "register",
        body.patch(json!({"token":second.id(),"username":"第三成员"}))
    )
    .is_err());
    let member = v["user"].id();
    put(
        &db,
        &format!("admin/users/{member}"),
        json!({"disabled":true}),
    );
    assert_eq!(db.mine("sessions", member).unwrap().len(), 0);
}
#[test]
fn preview_and_selection_use_the_same_catalog() {
    let (db, _dir) = fixture();
    db.put(
        "banks",
        json!({"id":"c","owner":"v","name":"分享","shared":["u"]}),
    )
    .unwrap();
    db.put(
        "questions",
        q("1").patch(json!({"order":1,"chapter":"第三章"})),
    )
    .unwrap();
    db.put(
        "questions",
        q("2").patch(json!({"order":2,"chapter":"第一章"})),
    )
    .unwrap();
    db.put(
        "questions",
        q("3").patch(json!({"parent":"c","owner":"v","chapter":"第三章"})),
    )
    .unwrap();
    db.put(
        "questions",
        q("4").patch(json!({"status":"disabled","chapter":"第三章"})),
    )
    .unwrap();
    let opts = json!({"bankIds":["b","c"],"chapters":["第三章"]});
    let count = post(&db, "practices/preview", opts.clone());
    assert_eq!(count["total"], 2);
    assert_eq!(get(&db, "practices"), json!([]));
    assert!(!count.has("questions"));
    assert_eq!(select(&db, "u", &opts, false).unwrap().len(), 2);
    let bank = get(&db, "banks")
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b.id() == "b")
        .unwrap()
        .clone();
    assert_eq!(bank["activeChapters"], json!(["第三章", "第一章"]));
    api(&db, "v", "PUT", "banks/c", json!({"shared":[]})).unwrap();
    assert_eq!(post(&db, "practices/preview", opts)["total"], 1);
    let first = db.get("questions", "1").unwrap();
    assert_eq!(
        api(&db, "u", "PUT", "questions/1", json!({"version":0}))
            .unwrap_err()
            .status(),
        409
    );
    put(
        &db,
        "questions/1",
        first.patch(json!({"status":"disabled"})),
    );
    assert_eq!(get(&db, "banks")[0]["activeChapters"], json!(["第一章"]));
}
#[test]
fn edit_keeps_attempt_snapshot_and_stable_option_identity() {
    let (db, _dir) = fixture();
    let item = post(&db, "banks/b/questions", q("ignored"));
    assert_ne!(item.id(), "ignored");
    let path = format!("questions/{}", item.id());
    let p = format!(
        "practices/{}",
        text(&post(&db, "practices", json!({"count":1})))
    );
    let mut edited = item.clone();
    edited["options"].as_array_mut().unwrap().reverse();
    edited["stem"] = json!("改过的题目");
    let current = put(&db, &path, edited);
    assert_eq!(current["version"], 2);
    assert_eq!(current["answer"], json!(["A"]));
    put(
        &db,
        &format!("{p}/draft"),
        json!({"questionId":item.id(),"selected":["A"],"revision":1}),
    );
    let r = post(&db, &format!("{p}/submit"), json!({"finish":true}));
    assert_eq!(r["results"][item.id()]["question"]["stem"], item["stem"]);
    assert!(r["results"][item.id()].yes("correct"));
}
#[test]
fn saved_ai_is_private_versioned_and_deduplicated() {
    let (mut db, _dir) = fixture();
    db.put("questions", q("x")).unwrap();
    let a = attempt_one(&db, "x", "B", "certain", "m");
    let path = "questions/x/ai-explanations";
    let b = json!({"text":"示例讲解","model":"test","attemptId":a.id()});
    assert!(api(&db, "v", "POST", path, b.clone()).is_err());
    assert!(api(&db, "u", "POST", "questions/y/ai-explanations", b.clone()).is_err());
    let saved = post(&db, path, b.clone());
    assert_eq!(saved, post(&db, path, b));
    assert_eq!(saved["entry"]["questionVersion"], 1);
    assert_eq!(get(&db, path)["count"], 1);
    assert!(!get(&db, path)["items"][0].has("text"));
    assert_eq!(api(&db, "v", "GET", path, V::Null).unwrap()["count"], 0);
    assert!(!get(&db, "questions/x/personal").has("aiExplanations"));
    put(
        &db,
        "questions/x/personal",
        json!({"favorite":true,"note":"独立笔记","aiExplanations":[]}),
    );
    assert_eq!(get(&db, path)["count"], 1);
    db.set_time(db.now() + DAY);
    let exposure = format!("u:x:{}", day(db.now()));
    assert!(db.get("exposures", &exposure).unwrap().is_null());
    let items = post(&db, &format!("{path}/reveal"), V::Null);
    assert_eq!(items["items"][0]["text"], "示例讲解");
    assert!(!db.get("exposures", &exposure).unwrap().is_null());
    assert!(!attempt_one(&db, "x", "A", "certain", "m2").yes("independent"));
    let url = format!("{path}/{}", saved["entry"].id());
    let hidden = api(&db, "u", "DELETE", &url, V::Null).unwrap();
    assert_eq!(hidden["count"], 0);
    assert_eq!(hidden["lastRemoved"]["id"], saved["entry"]["id"]);
    assert_eq!(post(&db, &format!("{url}/restore"), V::Null)["count"], 1);
    assert_eq!(get(&db, "questions/x/personal")["note"], "独立笔记");
}
#[test]
fn provider_change_never_reuses_or_returns_a_secret() {
    let (db, _dir) = fixture();
    let config =
        json!({"baseUrl":"https://ai.example.com/v1","model":"test","apiKey":"local-example-key"});
    put(&db, "ai", config.clone());
    let profile = get(&db, "ai");
    assert!(profile.yes("hasKey"));
    assert!(!profile.has("secret") && !profile.has("apiKey"));
    let sealed = db.get("ai", "u").unwrap();
    assert_ne!(sealed["secret"], config["apiKey"]);
    assert_eq!(db.unseal(sealed.s("secret")).unwrap(), "local-example-key");
    let mut updated = config.patch(json!({"apiKey":"","model":"other"}));
    put(&db, "ai", updated.clone());
    assert_eq!(db.get("ai", "u").unwrap()["secret"], sealed["secret"]);
    updated["baseUrl"] = json!("https://another.example.com/v1");
    assert!(api(&db, "u", "PUT", "ai", updated).is_err());
    assert!(!api(&db, "v", "GET", "ai", V::Null)
        .unwrap()
        .yes("configured"));
    api(&db, "u", "DELETE", "ai", V::Null).unwrap();
    assert!(!get(&db, "ai").yes("configured"));
}
#[test]
fn unrelated_transactions_rollback_and_future_versions_are_refused() {
    let (db, dir) = fixture();
    let failure: Result<()> = db.tx(|| {
        db.put("questions", q("x"))?;
        fail("回滚")
    });
    assert!(failure.is_err());
    assert!(db.get("questions", "x").unwrap().is_null());
    db.db.pragma_update(None, "user_version", 9).unwrap();
    drop(db);
    assert!(Store::open(dir.path()).is_err());
    let db = rusqlite::Connection::open(dir.path().join("quiz.sqlite")).unwrap();
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        9
    );
}

fn archive_bytes(db: &Store) -> Vec<u8> {
    let id = crate::archives::backup(db, "u").unwrap();
    fs::read(db.dir.join(format!("backups/{}.zip", id.id()))).unwrap()
}
fn sample_attachment(db: &Store) {
    fs::write(db.dir.join("files/one.docx"), b"original").unwrap();
    fs::write(db.dir.join("media/one.bin"), b"illustration").unwrap();
    db.put("files",json!({"id":"one","owner":"u","parent":"b","path":"files/one.docx",
                           "media":[{"id":"img","supported":true,"mime":"image/png","path":"media/one.bin"}]})).unwrap();
}
#[test]
fn backup_restores_across_devices_and_resets_transient_fields() {
    let (source, _d) = fixture();
    sample_attachment(&source);
    source
        .put("sessions", json!({"id":"session","owner":"u"}))
        .unwrap();
    source
        .put("settings", json!({"id":"network","enabled":true}))
        .unwrap();
    source
        .put(
            "ai",
            json!({"id":"u","owner":"u","secret":source.seal("example").unwrap(),"tested":99}),
        )
        .unwrap();
    attempt_one(&source, "x", "A", "certain", "correct");
    let bytes = archive_bytes(&source);
    let dir = tempdir().unwrap();
    let target = Store::open(dir.path()).unwrap();
    crate::archives::restore(&target, &bytes).unwrap();
    for k in ["sessions", "backups"] {
        assert!(target.all(k).unwrap().is_empty())
    }
    assert!(target.get("settings", "network").unwrap().is_null());
    let ai = target.get("ai", "u").unwrap();
    assert!(ai["secret"].is_null() && ai["tested"].is_null());
    assert_eq!(target.get("banks", "b").unwrap()["name"], "题库");
    assert!(target.get("attempts", "u:correct").unwrap().yes("correct"));
    assert_eq!(
        fs::read(dir.path().join("media/one.bin")).unwrap(),
        b"illustration"
    );
    crate::archives::restore(&source, &bytes).unwrap();
    assert_eq!(
        source
            .unseal(source.get("ai", "u").unwrap().s("secret"))
            .unwrap(),
        "example"
    );
}
#[test]
fn failed_restore_leaves_files_and_database_in_place() {
    let (db, _dir) = fixture();
    sample_attachment(&db);
    let buf = archive_bytes(&db);
    let original = db.dir.join("files/one.docx");
    fs::write(&original, b"different").unwrap();
    put(&db, "banks/b", json!({"name":"新题库"}));
    assert!(crate::archives::restore(&db, &buf)
        .unwrap_err()
        .message()
        .contains("冲突"));
    assert!(crate::archives::restore(&db, &buf[..buf.len() / 2]).is_err());
    let invalid = zip_files(&[("manifest.json", b"not json")]);
    assert!(crate::archives::restore(&db, &invalid).is_err());
    assert_eq!(db.get("banks", "b").unwrap()["name"], "新题库");
    assert_eq!(fs::read(original).unwrap(), b"different");
    assert_eq!(fs::read_dir(db.dir.join("backups")).unwrap().count(), 1);
}
#[test]
fn incomplete_backup_cannot_be_published() {
    let (db, _dir) = fixture();
    sample_attachment(&db);
    fs::remove_file(db.dir.join("media/one.bin")).unwrap();
    assert!(crate::archives::backup(&db, "u")
        .unwrap_err()
        .message()
        .contains("缺少"));
    assert_eq!(fs::read_dir(db.dir.join("backups")).unwrap().count(), 0);
    assert!(db.all("backups").unwrap().is_empty());
    for path in [
        "../quiz.sqlite",
        "files/../../../one.docx",
        "files/secret.key",
        "media/../one.png",
        "media/nested/x",
        "media\\a.png",
        "media/x:y",
    ] {
        assert!(
            !crate::archives::valid_path(path, true) && !crate::archives::valid_path(path, false)
        )
    }
}

fn zip_files(files: &[(&str, &[u8])]) -> Vec<u8> {
    use std::io::{Cursor, Write};
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in files {
        zip.start_file(*name, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}
fn word(body: &str, extra: &[(&str, &[u8])]) -> crate::documents::DocumentData {
    let doc = format!(
        r#"<w:document xmlns:w="urn:doc" xmlns:r="urn:rel" xmlns:a="urn:pic" xmlns:m="urn:formula"><w:body>{body}</w:body></w:document>"#
    );
    let mut entries = vec![("word/document.xml", doc.as_bytes())];
    entries.extend_from_slice(extra);
    crate::documents::extract(&zip_files(&entries), "docx", "test", Path::new(""), &|| {
        false
    })
    .unwrap()
}
#[test]
fn word_chapter_answers_and_unassigned_retain_source() {
    let doc = word(
        r#"
        <w:p><w:r><w:t>导言</w:t></w:r></w:p>
        <w:p><w:r><w:t>第一章 时间单位</w:t></w:r></w:p>
        <w:p><w:r><w:t>单选题</w:t></w:r></w:p>
        <w:p><w:r><w:t>1. 一年有多少个月？（B）</w:t></w:r></w:p>
        <w:p><w:r><w:t>A. 10 个月</w:t><w:br/><w:t>B. 12 个月</w:t></w:r></w:p>
        <w:p><w:r><w:t>判断题</w:t></w:r></w:p>
        <w:p><w:r><w:t>2. 一天有二十四小时。（√）</w:t></w:r></w:p>"#,
        &[],
    );
    assert_eq!(doc.candidates.len(), 2);
    assert_eq!(doc.unassigned.len(), 1);
    let q = &doc.candidates[0];
    assert_eq!(q["chapter"], "第一章 时间单位");
    assert_eq!(q["answer"], json!(["B"]));
    assert_eq!(q["options"][0]["text"], "10 个月");
    assert_eq!(q.arr("source").len(), 2);
    assert!(q.arr("issues").is_empty());
    assert!(!q.yes("reviewed"));
    assert_eq!(doc.candidates[1]["answer"], json!(["true"]));
}
#[test]
fn word_external_media_and_formulas_require_review_but_links_do_not() {
    let body = r#"
        <w:p><w:t>判断题</w:t></w:p>
        <w:p><w:t>1. 含图。（√）</w:t><a:blip r:embed="missing"/></w:p>
        <w:p><w:t>2. 公式。（×）</w:t><m:oMath/></w:p>
        <w:p><w:hyperlink r:id="url"><w:t>3. 链接。（√）</w:t></w:hyperlink></w:p>
        <w:p><w:t>4. 嵌入。（√）</w:t><a:blip r:embed="internal"/></w:p>
        <w:p><w:t>5. 格式。（√）</w:t><a:blip r:embed="unsupported"/></w:p>"#;
    let rel = r#"<Relationships>
        <Relationship Id="missing" Target="media/external.png" TargetMode="External"/>
        <Relationship Id="internal" Target="media/picture.png"/>
        <Relationship Id="unsupported" Target="media/image.emf"/>
        </Relationships>"#;
    let doc = word(
        body,
        &[
            ("word/_rels/document.xml.rels", rel.as_bytes()),
            ("word/media/picture.png", b"image"),
            ("word/media/image.emf", b"unknown"),
        ],
    );
    let qs = doc.candidates;
    assert_eq!(qs.len(), 5);
    assert!(qs[0].yes("mediaRequired"));
    assert!(qs[1].arr("issues").iter().any(|s| text(s).contains("公式")));
    assert!(qs[2].arr("issues").is_empty());
    assert_eq!(qs[3].arr("media").len(), 1);
    assert!(qs[4].yes("mediaRequired"));
}
#[test]
fn corrupt_or_cancelled_import_is_rejected() {
    assert!(
        crate::documents::extract(b"not a document", "docx", "x", Path::new(""), &|| false)
            .is_err()
    );
    let buf = zip_files(&[("word/document.xml", b"<doc/>")]);
    assert!(crate::documents::extract(&buf, "docx", "x", Path::new(""), &|| true).is_err());
    assert!(crate::documents::extract(&buf, "other", "x", Path::new(""), &|| false).is_err());
}
#[test]
fn importing_in_stages_does_not_duplicate_a_published_question() {
    let (db, _dir) = fixture();
    db.put(
        "jobs",
        json!({"id":"job","owner":"u","parent":"b","status":"review"}),
    )
    .unwrap();
    for id in ["x", "y"] {
        db.put(
            "candidates",
            q(id).patch(json!({"parent":"job","bankId":"b","issues":[],"reviewed":false})),
        )
        .unwrap();
    }
    let invoke = |user: &str, method: &str, path: &[&str], b: V| -> Result<V> {
        let who = db.get("users", user)?;
        let c = Call {
            method,
            path,
            body: &b,
            query: &V::Null,
            user: &who,
            session: "",
            native: true,
            local: true,
            tls: false,
            upload: None,
        };
        match crate::imports::route(&db, &c)? {
            Reply::Json(v) => Ok(v),
            _ => panic!(),
        }
    };
    let clean = ["imports", "job", "confirm-clean"];
    assert!(invoke("v", "POST", &clean, json!({"ack":true,"ids":["x"]})).is_err());
    assert!(invoke("u", "POST", &clean, json!({"ids":["x"]})).is_err());
    invoke("u", "POST", &clean, json!({"ack":true,"ids":["x"]})).unwrap();
    for n in [1, 0] {
        assert_eq!(
            invoke(
                "u",
                "POST",
                &["imports", "job", "publish"],
                json!({"ids":["x"]})
            )
            .unwrap()["count"],
            n
        )
    }
    let job = &invoke("u", "GET", &["imports"], V::Null).unwrap()[0];
    assert_eq!(job["published"], 1);
    assert_eq!(job["pending"], 1);
    assert_eq!(job["ready"], 0);
    assert!(db.get("candidates", "x").unwrap()["published"].is_string());
    assert_eq!(db.all("questions").unwrap().len(), 1);
}

#[test]
fn statistics_separate_first_review_repeat_skips_and_exam_duration() {
    let (mut db, _dir) = fixture();
    for id in ["a", "b", "c"] {
        db.put("questions", q(id)).unwrap();
    }
    attempt_one(&db, "a", "B", "guess", "1");
    attempt_one(&db, "a", "A", "certain", "2");
    attempt(&db, "u", &q("b"), &json!({"duration":4}), "practice", "3").unwrap();
    db.set_time(db.now() + DAY);
    attempt_one(&db, "a", "A", "certain", "4");
    attempt(
        &db,
        "u",
        &q("c"),
        &json!({"selected":["A"],"duration":999}),
        "exam",
        "5",
    )
    .unwrap();
    let result = get(&db, "stats");
    assert_eq!(result["first"], json!({"total":2,"correct":1}));
    assert_eq!(result["review"], json!({"total":1,"correct":1}));
    assert_eq!(result["todayDone"], 2);
    assert_eq!(result["duration"], 34);
    assert_eq!(result["days"], 2);
    assert_eq!(result["learned"], 2);
    assert_eq!(result["total"], 3);
    assert_eq!(result["chapters"][0]["attempted"], 2);
    assert_eq!(result["chapters"][0]["correct"], 1);
    assert_eq!(
        get(&db, "reviews?overview=1")["unanswered"],
        get(&db, "unanswered")
    );
    assert_eq!(get(&db, "unanswered").as_array().unwrap().len(), 1);
}
#[test]
fn archived_or_revoked_banks_pause_reviews_without_losing_attempts() {
    let (db, _dir) = fixture();
    let shared = json!({"id":"shared","owner":"v","shared":["u"],"name":"共享题库"});
    db.put("banks", shared.clone()).unwrap();
    let shared_q = q("shared-q").patch(json!({"parent":"shared","owner":"v","order":1}));
    db.put("questions", shared_q.clone()).unwrap();
    db.put("questions", q("owned-q").patch(json!({"order":2})))
        .unwrap();
    let scope = json!({"bankIds":["b","shared"],"random":false});
    assert_eq!(post(&db, "practices/preview", scope.clone())["total"], 2);
    let p = post(&db, "practices", scope.clone());
    let path = format!("practices/{}", text(&p));
    let first = get(&db, &path);
    assert_eq!(first["questions"][0].id(), "shared-q");
    put(
        &db,
        &format!("{path}/draft"),
        json!({"questionId":"shared-q","selected":["B"],"revision":1}),
    );
    let result = post(&db, &format!("{path}/submit"), json!({"finish":true}));
    let attempt = &result["results"]["shared-q"];
    assert!(!attempt.yes("correct"));
    let endpoint = "questions/shared-q/ai-explanations";
    let answer = json!({"attemptId":attempt.id(),"text":"已保存的解答"});
    post(&db, endpoint, answer.clone());
    for update in [json!({"archived":true}), json!({"shared":[]})] {
        db.put("banks", shared.clone().patch(update)).unwrap();
        assert_eq!(post(&db, "practices/preview", scope.clone())["total"], 1);
        assert_eq!(get(&db, "stats")["paused"], 1);
        assert!(get(&db, "reviews")[0].yes("paused"));
        assert_eq!(
            post(&db, &format!("{endpoint}/reveal"), V::Null)["items"][0]["text"],
            answer["text"]
        );
        assert_eq!(get(&db, &path)["results"]["shared-q"], *attempt);
    }
}
#[test]
fn saved_reply_uses_the_attempt_version_and_never_an_incomplete_group() {
    let (db, _dir) = fixture();
    let old = attempt_one(&db, "x", "A", "certain", "past");
    let revised = q("x").patch(json!({"version":2,"stem":"已修改的题目"}));
    db.put("questions", revised.clone()).unwrap();
    let path = "questions/x/ai-explanations";
    let text = "<strong>普通文本</strong>";
    let req = json!({"attemptId":old.id(),"text":text});
    assert!(api(
        &db,
        "u",
        "POST",
        path,
        req.clone().patch(json!({"text":" \n "}))
    )
    .is_err());
    assert_eq!(post(&db, path, req)["entry"]["questionVersion"], 1);
    let newer = attempt(
        &db,
        "u",
        &revised,
        &json!({"selected":["A"]}),
        "practice",
        "new",
    )
    .unwrap();
    let hidden = json!({"id":"group","owner":"u","feedback":"group","status":"active","results":{"x":newer}});
    db.put("practices", hidden.clone()).unwrap();
    let req = json!({"attemptId":newer.id(),"text":text});
    assert!(api(&db, "u", "POST", path, req.clone()).is_err());
    db.put("practices", hidden.patch(json!({"status":"completed"})))
        .unwrap();
    assert_eq!(post(&db, path, req)["entry"]["questionVersion"], 2);
    let shown = post(&db, &format!("{path}/reveal"), V::Null);
    assert_eq!(shown.n("count"), 2);
    assert!(shown.arr("items").iter().all(|r| r["text"] == text));
}

#[test]
fn question_order_preserves_inserted_copies() {
    let (db, _dir) = fixture();
    for (id, order) in [("copy", 1.01), ("next", 2.0), ("first", 1.0)] {
        db.put("questions", q(id).patch(json!({"order":order})))
            .unwrap();
    }
    let questions = select(&db, "u", &json!({"random":false}), false).unwrap();
    assert_eq!(
        questions.iter().map(Record::id).collect::<Vec<_>>(),
        ["first", "copy", "next"]
    );
}

#[test]
#[ignore = "Opt-in release benchmark. Run pnpm bench from quiz-site."]
fn benchmark_catalog() {
    use std::time::Instant;
    fn measured(repeat: u32, mut f: impl FnMut()) -> f64 {
        let start = Instant::now();
        for _ in 0..repeat {
            f();
        }
        start.elapsed().as_secs_f64() * 1000. / f64::from(repeat)
    }
    let mut results: [[f64; 5]; 4] = [[0.; 5]; 4];
    for run in 0..5 {
        let (db, _dir) = fixture();
        let now = db.now();
        let questions = (0..3000)
            .map(|i| {
                q(&format!("q-{i}")).patch(json!({
            "order":i,"chapter":format!("第{}章",i/30),"parent":format!("bank-{}",i/300),
            "stem":format!("第 {} 题，请选择正确的选项。",i+1),
            "options":(["A","B","C","D"]).map(|id|json!({"id":id,"text":format!("选项 {id}")}))
        }))
            })
            .collect::<Vec<_>>();
        db.tx(||{
            for i in 0..10{db.put("banks",json!({"id":format!("bank-{i}"),"owner":"u","archived":false,"shared":[]}))?;}
            for v in &questions{db.put("questions",v.clone())?;}
            for i in 0..5000{
                let v=&questions[300+i%2500];
                db.put("attempts",json!({"id":format!("u:past-{i}"),"owner":"u","question":v,"parent":v.id(),"questionId":v.id(),
                  "selected":["A"],"correct":true,"answered":true,"independent":true,"first":i<2500,"mode":"practice",
                  "duration":10,"created":now-2*DAY+i as i64,"date":day(now-if i<2500{2*DAY}else{DAY})}))?;
            }
            for (i,paper) in questions.chunks(50).enumerate(){
                let records=paper.iter().map(|q| json!({"question":q,"questionId":q.id(),"correct":true,"answered":true,"selected":["A"]})).collect::<Vec<_>>();
                db.put("exams",json!({"id":format!("paper-{i}"),"owner":"u","status":"submitted","name":"历史考试","start":now-7200000,
                 "deadline":now-3600000,"submitted":now-3600000,"total":50,"questions":paper,"answers":{},"results":records}))?;
            }
            Ok(())
        }).unwrap();
        let scope = json!({"bankIds":["bank-0"],"random":false,"count":300,"feedback":"group"});
        post(&db, "practices/preview", scope.clone());
        results[0][run] = measured(3, || {
            assert_eq!(post(&db, "practices/preview", scope.clone())["total"], 300)
        });
        results[1][run] = measured(2, || assert_eq!(get(&db, "stats")["learned"], 2500));
        results[2][run] = measured(10, || study::expire(&db).unwrap());
        let id = post(&db, "practices", scope);
        let mut practice = db.get("practices", text(&id)).unwrap();
        for v in &questions[..300] {
            practice["drafts"][v.id()] =
                json!({"selected":["A"],"confidence":"certain","revision":1});
        }
        db.put("practices", practice).unwrap();
        results[3][run] = measured(1, || {
            let result = post(
                &db,
                &format!("practices/{}/submit", text(&id)),
                json!({"finish":true}),
            );
            assert_eq!(result["status"], "completed");
            assert_eq!(
                result["results"]
                    .as_object()
                    .unwrap()
                    .values()
                    .filter(|v| v.yes("first") && v.yes("correct"))
                    .count(),
                300
            );
        });
    }
    for (label, mut samples) in ["preview", "stats", "deadlineCheck", "grade300"]
        .iter()
        .zip(results)
    {
        let original = samples;
        samples.sort_by(f64::total_cmp);
        println!(
            "{label} median {:.3} ms, samples {original:.3?}",
            samples[2]
        );
    }
}
