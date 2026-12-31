use super::*;

fn admin(a: &App) -> bool {
    a.user.s("role") == "admin"
}
fn panel(a: &App) -> &str {
    match a.query.s("section") {
        v @ ("data" | "feedback") => v,
        v @ ("members" | "network") if admin(a) => v,
        _ => "account",
    }
}
pub fn load(a: &mut App) {
    if a.page == "ai" {
        a.load(json!({"ai":"/ai"}));
        return;
    }
    let paths = match panel(a) {
        "network" => json!({"network":"/system/network"}),
        "members" => {
            json!({"network":"/system/network","users":"/admin/users","invites":"/invites"})
        }
        "data" if admin(a) => json!({"backups":"/admin/backups"}),
        "feedback" => json!({"feedback":"/feedback"}),
        _ => json!({}),
    };
    a.load(paths)
}
fn preset(v: &str) -> V {
    let (url, model) = match v {
        "deepseek" => ("https://api.deepseek.com", "deepseek-flash"),
        "openai" => ("https://api.openai.com/v1", "gpt-5.4-mini"),
        _ => ("", ""),
    };
    json!({"preset":v,"baseUrl":url,"model":model,"apiKey":""})
}
fn ai_event(a: &mut App, e: &V) {
    match e.s("action") {
        "loaded" => {
            let p = &a.data["ai"];
            if p.s("baseUrl").is_empty() {
                a.form = preset("deepseek")
            } else {
                let k = ["deepseek", "openai"]
                    .into_iter()
                    .find(|k| {
                        let f = preset(k);
                        p["baseUrl"] == f["baseUrl"] && p["model"] == f["model"]
                    })
                    .unwrap_or("custom");
                a.form = preset(k).patch(p.choose(&["baseUrl", "model"]));
            }
            a.ui["changed"] = json!(false);
            a.ui["from"] = e["from"].clone()
        }
        "input" => {
            if e.s("key") == "preset" {
                a.form = preset(e.s("value"))
            } else if e.s("key") == "baseUrl" {
                a.form["apiKey"] = json!("")
            }
            a.ui["changed"] = json!(true);
            a.ui["test"] = V::Null
        }
        "return" => a.emit(json!({"op":"back"})),
        "save-ai" => {
            a.ui["operation"] = json!("save");
            a.action("ai-updated","PUT","/ai",json!({"baseUrl":a.form["baseUrl"],"model":a.form["model"],"apiKey":a.form.s("apiKey").trim()}))
        }
        "test-ai" => {
            a.ui["operation"] = json!("test");
            a.action("ai-tested", "POST", "/ai/test", V::Null)
        }
        "delete-ai" => {
            a.ui["operation"] = json!("delete");
            a.action("ai-deleted", "DELETE", "/ai", V::Null)
        }
        "ai-updated" | "ai-tested" | "ai-deleted" => {
            a.form["apiKey"] = V::Null;
            a.ui["test"] = e["data"]["text"].clone();
            a.notice(
                match e.s("action") {
                    "ai-updated" => "AI 讲解已保存，可以返回题目使用",
                    "ai-tested" => "连接测试成功",
                    _ => "已删除AI配置",
                },
                false,
            );
            a.reload()
        }
        _ => {}
    }
}
pub fn event(a: &mut App, e: &V) {
    if a.page == "ai" {
        ai_event(a, e);
        return;
    }
    let data = &e["data"];
    let v = e.s("value");
    let id = e.id();
    let net = &a.data["network"];
    match e.s("action"){
        "loaded"=>{
            if !a.form.has("dailyGoal"){a.form["dailyGoal"]=json!(a.user.n("dailyGoal").max(1))}
            a.form["ip"]=if net.s("ip").is_empty(){net["interfaces"][0]["ip"].clone()}else{net["ip"].clone()}
        }
        "section"=>a.navigate(format!("/settings?section={v}"),true),
        "logout"=>a.action("logout-done","POST","/logout",V::Null),
        "save-goal"=>a.action("goal-saved","PUT","/me",json!({"dailyGoal":a.form.n("dailyGoal"),"password":a.form.s("password"),"currentPassword":a.form.s("currentPassword")})),
        "goal-saved"=>{
            a.form["password"]=V::Null;a.form["currentPassword"]=V::Null;
            if data.yes("passwordChanged"){
                a.user=V::Null;a.notice("密码已更新，请重新登录",false);a.navigate("/",true)
            }else{a.user=data["user"].clone();a.notice("学习目标已保存",false)}
        }
        "file" if e.s("key")=="personal"=>a.emit(json!({"op":"confirm","message":"将备份记录合并到当前账号？同标识记录保留现有版本。","tag":"personal-restore"})),
        "personal-restore"=>a.upload("personal-restored","/restore/personal","personal"),
        "personal-restored"=>a.notice(format!("已合并 {} 条记录。缺少题库的复习会暂停。",data.n("count")),false),
        "resolve"=>a.action("resolved","PUT",format!("/feedback/{id}"),V::Null),
        "resolved"=>{a.notice("已标为处理完成",false);a.reload()}
        "network"=>a.action(if v=="yes"{"shared"}else{"unshared"},"PUT","/system/network",json!({"enabled":v=="yes","ip":a.form.s("ip")})),
        "shared"|"unshared"=>{a.notice(if e.s("action")=="shared"{"局域网HTTPS已启动"}else{"局域网访问已关闭"},false);a.reload()}
        "copy-url"=>a.emit(json!({"op":"copy","value":net["url"],"message":"访问地址已复制"})),
        "invite"=>a.action("admin-changed","POST","/invites",V::Null),
        "copy-invite"=>a.emit(json!({"op":"copy","value":if net.yes("enabled"){format!("{}/?invite={id}",net.s("url"))}else{id.to_owned()},"message":if net.yes("enabled"){"邀请链接已复制"}else{"口令已复制"}})),
        "revoke"=>a.action("admin-changed","DELETE",format!("/invites/{id}"),V::Null),
        "disable"=>a.action("admin-changed","PUT",format!("/admin/users/{id}"),json!({"disabled":v=="yes"})),
        "admin-changed"=>a.reload(),
        "reset-user"=>{a.ui["member"]=json!(id);a.form["resetPassword"]=V::Null;a.open("reset-user")}
        "reset-password"=>a.action("password-reset","PUT",format!("/admin/users/{}",a.ui.s("member")),json!({"password":a.form.s("resetPassword")})),
        "password-reset"=>{a.close();a.form["resetPassword"]=V::Null;a.notice("密码已重置，原登录已失效",false);a.reload()}
        "backup"=>a.action("backed-up","POST","/admin/backups",V::Null),
        "backed-up"=>{a.notice("整站备份已生成",false);a.reload()}
        "file" if e.s("key")=="backup"&&!a.busy=>{
            if !e.s("name").to_ascii_lowercase().ends_with(".zip")||e.n("size")>200*1024*1024{a.notice("请选择不超过 200 MB 的整站备份 ZIP。",true)}
            else{a.form["approved"]=json!(false);a.ui["backup"]=e["name"].clone();a.open("restore")}
        }
        "restore" if a.dialog=="restore"&&a.form.yes("approved")=>a.upload("restored","/admin/restore?confirm=RESTORE","backup"),
        "restored"=>{a.close();a.user=V::Null;a.navigate("/",true)}
        _=>{}
    }
}
pub fn error(a: &mut App, e: &V) -> bool {
    if e.s("action") == "restored" {
        a.close();
        a.notice(e.s("error"), true);
        return true;
    }
    false
}
fn ai(a: &App) -> Markup {
    let f = &a.form;
    let p = &a.data["ai"];
    let changed = a.ui.yes("changed");
    let op = a.ui.s("operation");
    let keep = p.yes("hasKey") && p.s("baseUrl") == f.s("baseUrl");
    html! {div.compact{
        @if !a.ui.s("from").is_empty(){button.text data-do="return"{(icon("ArrowLeft"))"返回本题"}}
        @else{(back("/settings","设置"))}
        (title("AI 讲解设置","按需配置，不影响正常答题和评分。",html!{}))
        div{form.card.form-card data-submit="save-ai"{
            div.row.between{h2{"我的模型服务"}span.pill.amber[p["tested"].is_null()]{(if !p["tested"].is_null(){"已测试连接"}else if p.yes("configured"){"待测试"}else{"尚未配置"})}}
            p.muted{"练习和考试无需密钥。只有测试连接或主动提问才会请求所选服务，可能产生费用。"}
            label{"服务商" select data-bind="preset"{
                @for (k,l) in [("deepseek","DeepSeek"),("openai","OpenAI"),("custom","其他兼容服务")]{
                    option value=(k) selected[f.s("preset")==k]{(l)}
                }
            }}
            @if f.s("preset")=="custom"{
                label{"API 基础地址" input type="url" required placeholder="https://你的服务地址/v1" data-bind="baseUrl" value=(f.s("baseUrl"));
                    small{"填写服务商给出的基础地址，系统追加 /chat/completions，仅支持公网 HTTPS 地址。"}
                }
                label{"模型名称" input required placeholder="填写服务商提供的模型ID" data-bind="model" maxlength="200" value=(f.s("model"));}
            }@else{small{"已选 "(f.s("model"))" · "(f.s("baseUrl").trim_start_matches("https://").split('/').next().unwrap_or_default())}}
            label{
                (match f.s("preset"){"deepseek"=>"DeepSeek ","openai"=>"OpenAI ",_=>""})"API Key"
                input type="password" aria-label="API Key" autocomplete="new-password" required[!keep] data-bind="apiKey" value=(f.s("apiKey")) placeholder=(if keep{"已保存，留空保留原密钥"}else{"粘贴所选服务商的密钥"});
                small{"密钥加密保存在学习主机上，保存后不回显。切换服务地址需要重新填写。"}
            }
            div.row.wrap{
                button.primary[!p.yes("configured")||changed] disabled[a.busy||!changed]{(if a.busy&&op=="save"{"正在保存…"}else{"保存配置"})}
                button.primary[!changed&&p.yes("configured")] type="button" data-do="test-ai" disabled[a.busy||changed||!p.yes("configured")]{(if a.busy&&op=="test"{"连接中…"}else{"测试连接"})}
                @if !p.s("baseUrl").is_empty(){button.text.danger type="button" disabled[a.busy] data-do="delete-ai" data-confirm="删除自己的AI配置与密钥？"{(icon("Trash2"))"删除配置"}}
            }
            @if changed{p.small.amber-text{"修改后请先保存，再测试。"}}
            @if !a.ui.s("test").is_empty(){div.notice{(icon("CheckCircle2"))span{(a.ui.s("test"))}}}
        }}
    }}
}
fn account(a: &App) -> Markup {
    let user = &a.user;
    let f = &a.form;
    let local = user.yes("localOnly");
    let pass = !f.s("password").is_empty();
    html! {section.card.form-card{
        div.row.between.wrap{
            div{h2{(user.s("username"))}p.muted{(if admin(a){"管理员"}else{"成员"})}}
            @if local{span.pill{"本机免登录"}}@else{button data-do="logout" disabled[a.busy]{"退出登录"}}
        }
        form data-submit="save-goal"{
            label{"每日学习目标（题）" input type="number" min="1" required max="500" data-bind="dailyGoal" value=(val(&f["dailyGoal"]));}
            details{
                summary{(if local{"为本机账号设置密码"}else{"修改登录密码"})}
                @if local{p.muted{"设置后将关闭免登录。请记住用户名「"(user.s("username"))"」和密码。"}}
                @else{label{"当前密码" input type="password" data-bind="currentPassword" value=(f.s("currentPassword")) autocomplete="current-password";}}
                label{"新密码（至少10位）" input type="password" minlength="10" maxlength="128" data-bind="password" value=(f.s("password")) autocomplete="new-password";}
            }
            button.primary disabled[a.busy||!pass&&f.n("dailyGoal")==user.n("dailyGoal")]{(if pass{"保存并重新登录"}else{"保存目标"})}
        }
    }}
}
fn network(a: &App) -> Markup {
    let p = &a.data["network"];
    let enabled = p.yes("enabled");
    let ip = a.form.s("ip");
    html! {section.card.form-card{
        div.row.between{h2{(icon("Wifi"))" 局域网共享"}span.pill{(if enabled{"已开启HTTPS"}else{"仅本机"})}}
        p.muted{"同一局域网内，朋友用自己的账号访问这台主机。主机需要保持运行。"}
        label{"主机网卡地址" select data-bind="ip"{
            option value=""{"选择有效IPv4网卡"}
            @for nic in p.arr("interfaces"){option value=(nic.s("ip")) selected[ip==nic.s("ip")]{(nic.s("name"))" · "(nic.s("ip"))}}
        }}
        div.row.wrap{
            button.primary disabled[a.busy||ip.is_empty()] data-do="network" data-val="yes"{(if enabled{"更新地址与证书"}else{"开启局域网HTTPS"})}
            @if enabled{button disabled[a.busy] data-do="network" data-val="no"{"关闭局域网"}}
        }
        @if enabled{
            div.network-info{
                label{"朋友访问地址" input readonly value=(p.s("url"));}
                button data-do="copy-url"{"复制地址"}
                details{
                    summary{"首次访问的证书与连接说明"}
                    p{"本站使用本机生成的证书。请通过可信方式把证书发给朋友，核对下方 SHA-256 指纹后，在朋友电脑的“当前用户 → 受信任的根证书颁发机构”中导入。网站不会自动安装证书。"}
                    a.button href="/api/v1/system/certificate"{"下载本站证书"}
                    p.small.break{"SHA-256　"(p.s("fingerprint"))}
                    p.muted.small{"若 Windows 防火墙拦截，只对专用网络允许此程序的 3443 端口。不要配置路由器公网端口映射。更换网卡 IP 后需重新获取证书。"}
                }
            }
        }
    }}
}

fn members(a: &App) -> Markup {
    let users = a.data.arr("users");
    let enabled = a.data["network"].yes("enabled");
    html! {
        section.card.form-card{
            h2{(icon("Users"))" 邀请朋友加入本站"}
            p.muted{"邀请7天有效、仅使用一次。加入后，还需在题库“分享”中授权朋友访问。"}
            button.primary data-do="invite" disabled[a.busy]{(icon("Plus"))"生成邀请口令"}
            @for i in a.data.arr("invites").iter().filter(|i|!i.yes("used")&&!i.yes("revoked")&&i.n("expires")>a.now){
                div.invite-item{
                    label{"邀请口令" input readonly value=(i.id());}
                    p.small.muted{"到期 "(a.date(i.n("expires")))}
                    div.row{
                        button data-do="copy-invite" data-id=(i.id()){(if enabled{"复制邀请链接"}else{"复制口令"})}
                        button.text.danger disabled[a.busy] data-do="revoke" data-id=(i.id()){"撤销"}
                    }
                }
            }
        }
        section.card.form-card{
            h2{"本站成员"}
            @for u in users{
                @let owner=u.s("role")=="admin";
                div.member-item{
                    div{strong{(u.s("username"))}p.muted.small{(if owner{"管理员"}else{"成员"})" · "(if u.yes("disabled"){"已停用"}else{"正常"})}}
                    div.row.wrap{
                        @if !owner{
                            button.text data-do="reset-user" data-id=(u.id()){"重置密码"}
                            button.text disabled[a.busy] data-do="disable" data-id=(u.id()) data-val=(if u.yes("disabled"){"no"}else{"yes"}){(if u.yes("disabled"){"启用"}else{"停用"})}
                        }
                    }
                }
            }
        }
        @if a.dialog=="reset-user"{
            (modal(&format!("重置 {} 的密码",by_id(users,a.ui.s("member")).s("username")),false,html!{
                form.stack data-submit="reset-password"{
                    label{"新密码（至少 10 个字符）" input type="password" data-bind="resetPassword" value=(a.form.s("resetPassword")) required minlength="10" maxlength="128" autocomplete="new-password";}
                    button.primary disabled[a.busy]{"确认重置密码"}
                }
            }))
        }
    }
}
fn backups(a: &App) -> Markup {
    html! {
        section.card.form-card{
            h2{"我的数据"}
            p.muted{"导出独立的学习记录。题库请在题库页面单独导出，AI密钥不包含在备份中。"}
            div.row.wrap{
                a.button href="/api/v1/export/personal"{(icon("Download"))"导出个人记录"}
                label.button{"合并个人记录" input.file-control type="file" accept=".json" data-file="personal" disabled[a.busy];}
            }
        }
        @if admin(a){section.card.form-card{
            h2{"整站备份与恢复"}
            p.muted{"备份包含账号、题库、原文件与学习记录，不包含本机加密主密钥。跨设备恢复后，成员需重新配置 AI 密钥。生成后请点下方记录，将 ZIP 保存到应用外。"}
            div.row.wrap{
                button.primary disabled[a.busy] data-do="backup"{"创建整站备份"}
                label.button.danger{"恢复整站" input.file-control disabled[a.busy] type="file" accept=".zip" data-file="backup";}
            }
            @if a.dialog=="restore"{
                (modal("将备份恢复到这台设备？",false,html!{
                    p.backup-name{(a.ui.s("backup"))}
                    p{"当前账号、题库和学习记录将被替换。需要保留的内容请先备份并另存到应用外。"}
                    label.check-line{
                        input type="checkbox" checked[a.form.yes("approved")] disabled[a.busy] data-bind="approved";
                        "我确认要替换当前数据"
                    }
                    div.row.end.wrap{
                        button disabled[a.busy] data-do="close"{"取消"}
                        button.danger disabled[a.busy||!a.form.yes("approved")] data-do="restore"{(if a.busy{"正在恢复…"}else{"替换并恢复"})}
                    }
                }))
            }
            @for b in a.data.arr("backups"){
                a.backup-item href=(format!("/api/v1/admin/backups/{}",b.id())){
                    (icon("Download"))(a.date(b.n("created")))" · "(format!("{:.2}MB",b.n("size") as f64/1048576.))
                }
            }
        }}
    }
}
fn feedback(a: &App) -> Markup {
    html! {section.card.form-card{
        h2{"题目反馈"}
        @if a.data.arr("feedback").is_empty(){p.muted{"尚无反馈。题库所有者可在这里处理成员反馈。"}}
        @for f in a.data.arr("feedback"){
            div.feedback-item{
                p{(f.s("text"))}
                span.muted.small{(a.date(f.n("created")))" · "(if f.yes("resolved"){"已处理"}else{"待处理"})}
                @if !f.yes("resolved"){button.text data-do="resolve" data-id=(f.id()) disabled[a.busy]{"标为已处理"}}
            }
        }
    }}
}
pub fn render(a: &App) -> Markup {
    if a.page == "ai" {
        return ai(a);
    }
    let tab = panel(a);
    html! {div.collection{
        (title("设置","",html!{}))
        div.settings-layout{
            nav.pref-menu aria-label="设置分类"{
                @for (k,name) in [("account","账号与目标"),("data","数据备份"),("feedback","题目反馈"),("members","成员管理"),("network","局域网共享")]{
                    @if admin(a)||!matches!(k,"members"|"network"){
                        button data-do="section" data-val=(k) aria-pressed=(if tab==k{"true"}else{"false"}){(name)}
                    }
                }
                a href="/settings/ai"{"AI 讲解"(icon("ChevronRight"))}
            }
            div.settings-grid{
                (match tab{"data"=>backups(a),"feedback"=>feedback(a),"members"=>members(a),"network"=>network(a),_=>account(a)})
                p.muted.small.version{"自主刷题　"(env!("CARGO_PKG_VERSION"))"　·　cncfeso"}
            }
        }
    }}
}
