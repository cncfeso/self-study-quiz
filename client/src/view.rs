use super::*;
pub const TYPES: [&str; 3] = ["single", "multi", "judge"];
pub trait Fields {
    fn s(&self, key: &str) -> &str;
    fn id(&self) -> &str {
        self.s("id")
    }
    fn n(&self, key: &str) -> i64;
    fn yes(&self, key: &str) -> bool;
    fn has(&self, key: &str) -> bool;
    fn arr(&self, key: &str) -> &[V];
    fn patch(self, v: V) -> V;
    fn choose(&self, keys: &[&str]) -> V;
}
impl Fields for V {
    fn s(&self, k: &str) -> &str {
        text(&self[k])
    }
    fn n(&self, k: &str) -> i64 {
        self[k].as_i64().unwrap_or_else(|| decimal(&self[k]) as i64)
    }
    fn yes(&self, k: &str) -> bool {
        self[k].as_bool() == Some(true)
    }
    fn has(&self, k: &str) -> bool {
        self.get(k).is_some()
    }
    fn arr(&self, k: &str) -> &[V] {
        list(&self[k])
    }
    fn patch(mut self, v: V) -> V {
        if !self.is_object() {
            self = json!({})
        }
        if let (Some(target), V::Object(map)) = (self.as_object_mut(), v) {
            target.extend(map)
        }
        self
    }
    fn choose(&self, keys: &[&str]) -> V {
        let mut out = json!({});
        for k in keys {
            if self.has(k) {
                out[*k] = self[*k].clone();
            }
        }
        out
    }
}
pub fn list(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
pub fn text(v: &V) -> &str {
    v.as_str().unwrap_or("")
}
pub fn decimal(v: &V) -> f64 {
    v.as_f64()
        .or_else(|| text(v).trim().parse::<f64>().ok())
        .filter(|x| x.is_finite())
        .unwrap_or_default()
}
pub fn val(v: &V) -> String {
    if v.is_null() {
        return String::new();
    }
    if v.is_string() {
        return text(v).to_owned();
    }
    v.to_string()
}
pub fn by_id<'a>(xs: &'a [V], id: &str) -> &'a V {
    xs.iter().find(|v| v.id() == id).unwrap_or(&V::Null)
}
pub fn toggle(xs: &mut V, value: &str) {
    if !xs.is_array() {
        *xs = json!([])
    }
    let items = xs.as_array_mut().unwrap();
    if items.iter().any(|x| x == value) {
        items.retain(|x| x != value)
    } else {
        items.push(json!(value))
    }
}
pub fn percent(n: i64, d: i64) -> String {
    if d <= 0 {
        "—".into()
    } else {
        format!("{}%", (100. * n as f64 / d as f64).round())
    }
}
pub fn kind(k: &str) -> &'static str {
    match k {
        "single" => "单选题",
        "multi" => "多选题",
        "judge" => "判断题",
        _ => "未分类",
    }
}
pub fn feeling(k: &str) -> &'static str {
    match k {
        "guess" => "猜的",
        "uncertain" => "不确定",
        _ => "确定",
    }
}
pub fn filter(k: &str) -> &'static str {
    match k {
        "all" => "全部题目",
        "new" => "未练过",
        "favorite" => "我的收藏",
        "wrong" => "错题",
        "uncertain" => "不确定",
        "due" => "到期复习",
        _ => "",
    }
}
pub fn icon(name: &str) -> Markup {
    html! {svg class="lucide" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"{ use href=(format!("/icons.svg#{name}")) {} }}
}
pub fn brand() -> Markup {
    html! {span.brand{img src="/mark.svg" alt="" width="32" height="32";"自主刷题"}}
}
pub fn back(path: &str, label: &str) -> Markup {
    html! {a.back href=(path){(icon("ArrowLeft"))(label)}}
}
pub fn title(name: &str, subtitle: &str, action: Markup) -> Markup {
    html! {div.page-title{div{h1{(name)}@if !subtitle.is_empty(){p.muted{(subtitle)}}}(action)}}
}
pub fn loading(error: &str) -> Markup {
    html! {div.card.loading{
        @if error.is_empty(){span.spinner{}p{"正在加载…"}}
        @else{(icon("AlertCircle"))p{(error)}button data-do="retry"{"重试"}}
    }}
}
pub fn empty(name: &str, body: Markup) -> Markup {
    html! {div.empty{(icon("BookOpen"))h3{(name)}(body)}}
}
pub fn modal(title: &str, dirty: bool, content: Markup) -> Markup {
    html! {div.modal-overlay data-overlay=""{
        div.modal.card tabindex="-1" role="dialog" data-unsaved=[dirty.then_some("true")] aria-modal="true" aria-label=(title){
            header.row.between{h2{(title)}button.icon type="button" aria-label="关闭" data-do="close"{(icon("X"))}}
            (content)
        }
    }}
}
pub fn segments(label: &str, key: &str, options: &[(&str, &str)], active: &str) -> Markup {
    html! {div.segments role="group" aria-label=(label){
        @for &(value,name) in options{
            button type="button" aria-pressed=(if active==value{"true"}else{"false"}) data-do="input" data-key=(key) data-val=(value){(name)}
        }
    }}
}
pub fn auth_page(a: &App) -> Markup {
    let join = a.ui.yes("join");
    let create = a.setup || join;
    let show = a.ui.yes("show");
    html! {
        main.auth{section{
            (brand())
            h1{(if a.setup{"创建本机账号"}else if join{"使用邀请口令注册"}else{"登录"})}
            p.muted{(if a.setup{"这是这台设备的第一个账号，可以管理题库和成员。"}else if join{"输入管理员发给你的口令，设置自己的用户名和密码。"}else{"用你的账号继续上次的学习。"})}
            form.stack data-submit="auth"{
                @if join&&!a.setup{label{"邀请口令" input name="token" data-bind="token" required value=(a.form.s("token"));}}
                label{"用户名" input name="username" data-bind="username" autocomplete="username" required autofocus[!a.touch] minlength="2" maxlength="40" placeholder=(if create{"2 到 40 个字符"}else{"请输入用户名"}) value=(a.form.s("username"));}
                div.password{
                    label for="password"{"密码"}
                    input #password type=(if show{"text"}else{"password"}) name="password" data-bind="password" autocomplete=(if create{"new-password"}else{"current-password"}) required minlength=(if create{10}else{1}) maxlength="128" placeholder=(if create{"至少 10 个字符"}else{"请输入密码"}) value=(a.form.s("password"));
                    button.icon type="button" aria-label=(if show{"隐藏密码"}else{"显示密码"}) data-do="show-password"{(icon(if show{"EyeOff"}else{"Eye"}))}
                }
                @if !a.error.is_empty(){p.error role="alert"{(a.error)}}
                button.primary.tall disabled[a.busy]{(if a.busy{"请稍候…"}else if a.setup{"创建账号并进入"}else if join{"注册并进入"}else{"登录"})(icon("ArrowRight"))}
            }
            @if !a.setup{button.text data-do="toggle-auth"{(if join{"已有账号，返回登录"}else{"我有邀请口令"})}}
        }}
    }
}
