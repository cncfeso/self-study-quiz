//! The three native WebViews run this same application, compiled to WebAssembly.
//! The host bridge only handles DOM updates, browser APIs, files and I/O.
mod banks;
mod editor;
mod learning;
mod notes;
mod records;
mod settings;
mod study;
mod view;

use maud::{html, Markup};
use serde_json::{json, Value as V};
#[cfg(target_arch = "wasm32")]
use std::cell::RefCell;
use view::*;

#[derive(Default)]
struct App {
    user: V,
    setup: bool,
    page: String,
    id: String,
    query: V,
    url: String,
    data: V,
    form: V,
    ui: V,
    dialog: String,
    dirty: bool,
    busy: bool,
    loading: bool,
    error: String,
    toast: V,
    now: i64,
    offset: i64,
    uuid: String,
    touch: bool,
    effects: Vec<V>,
    repaint: bool,
    epoch: u32,
}
impl App {
    fn emit(&mut self, cmd: V) {
        self.effects.push(cmd)
    }
    fn request(&mut self, tag: &str, method: &str, path: impl AsRef<str>, body: V) {
        let mut cmd = json!({"op":"fetch","tag":tag,"method":method,"path":path.as_ref()});
        if !body.is_null() {
            cmd["body"] = body
        }
        self.emit(cmd)
    }
    fn action(&mut self, tag: &str, method: &str, path: impl AsRef<str>, body: V) {
        if self.busy {
            return;
        }
        self.busy = true;
        self.request(tag, method, path, body)
    }
    fn upload(&mut self, tag: &str, path: impl AsRef<str>, key: &str) {
        if self.busy {
            return;
        }
        self.busy = true;
        self.emit(json!({"op":"fetch","path":path.as_ref(),"tag":tag,"method":"POST","file":key}));
    }
    fn load(&mut self, endpoints: V) {
        self.emit(json!({"op":"load","tag":"loaded","paths":endpoints}))
    }
    fn get(&mut self, tag: &str, path: impl AsRef<str>) {
        self.request(tag, "GET", path, V::Null)
    }
    fn later(&mut self, tag: &str, ms: i64) {
        self.emit(json!({"op":"timer","tag":tag,"ms":ms}))
    }
    fn notice(&mut self, msg: impl AsRef<str>, bad: bool) {
        self.toast = json!({"text":msg.as_ref(),"bad":bad});
        self.later("clear-toast", if bad { 7000 } else { 2450 });
    }
    fn navigate(&mut self, path: impl AsRef<str>, replace: bool) {
        self.dirty = false;
        self.emit(json!({"op":"nav","url":path.as_ref(),"replace":replace}))
    }
    fn go(&mut self, path: impl AsRef<str>) {
        self.navigate(path, false)
    }
    fn close(&mut self) {
        self.dialog.clear();
        self.dirty = false;
        self.ui["dialogError"] = V::Null
    }
    fn open(&mut self, name: &str) {
        self.dialog = name.to_owned();
        self.dirty = false;
        self.ui["dialogError"] = V::Null
    }
    fn date(&self, ts: i64) -> String {
        chrono::DateTime::from_timestamp_millis(ts.saturating_sub(self.offset * 60000))
            .map(|t| t.format("%Y/%-m/%-d %H:%M").to_string())
            .unwrap_or_default()
    }
    fn enter(&mut self, url: &str) {
        let (path, search) = url.split_once('?').unwrap_or((url, ""));
        self.url = url.to_owned();
        self.query = V::Object(
            form_urlencoded::parse(search.as_bytes())
                .into_owned()
                .map(|(k, v)| (k, json!(v)))
                .collect(),
        );
        let parts = path.trim_matches('/').split('/').collect::<Vec<_>>();
        self.id = parts.get(1).copied().unwrap_or("").to_owned();
        self.page = match parts.as_slice() {
            [""] => "practice",
            ["practice"] => {
                self.navigate(format!("/?{search}"), true);
                return;
            }
            ["exams", "new"] => {
                self.navigate(format!("/exams?{search}"), true);
                return;
            }
            ["imports"] => {
                self.navigate("/banks?add=1", true);
                return;
            }
            ["stats"] => {
                self.navigate("/records?view=stats", true);
                return;
            }
            ["practice", _] => "study",
            ["exams", _] => "exam",
            ["banks", _] => "bank",
            ["imports", _] => "import",
            ["settings", "ai"] => "ai",
            [p @ ("reviews" | "exams" | "banks" | "records" | "settings")] => p,
            _ => {
                self.navigate("/", true);
                return;
            }
        }
        .into();
        self.epoch = self.epoch.wrapping_add(1);
        self.loading = true;
        self.error.clear();
        self.busy = false;
        self.data = json!({});
        self.form = json!({});
        self.ui = json!({});
        self.close();
        self.emit(json!({"op":"page","title":format!("{} · 自主刷题",self.title())}));
        if !self.toast.is_null() {
            self.later(
                "clear-toast",
                if self.toast.yes("bad") { 7000 } else { 2450 },
            )
        }
        if self.user.is_null() {
            self.get("identity", "/me");
            return;
        }
        self.reload();
    }
    fn reload(&mut self) {
        self.error.clear();
        match self.page.as_str() {
            "practice" | "exams" => learning::load(self),
            "banks" | "bank" | "import" => banks::load(self),
            "records" | "reviews" => records::load(self),
            "study" | "exam" => study::load(self),
            "settings" | "ai" => settings::load(self),
            _ => {}
        }
    }
    fn title(&self) -> &str {
        match self.page.as_str() {
            "practice" => "练习",
            "reviews" => "错题本",
            "exams" => "模拟考试",
            "banks" | "bank" | "import" => "题库",
            "records" => "学习记录",
            "study" | "exam" => "答题",
            _ => "设置",
        }
    }
    fn focused(&self) -> bool {
        matches!(self.page.as_str(), "study" | "exam")
    }
    fn input(&mut self, e: &V) {
        let key = e.s("key");
        let v = e["value"].clone();
        if let Some((group, k)) = key.split_once('.') {
            if !self.form[group].is_object() {
                self.form[group] = json!({})
            }
            self.form[group][k] = v;
        } else {
            self.form[key] = v;
        }
    }
    fn auth(&mut self, action: &str) {
        match action {
            "toggle-auth" => {
                self.ui["join"] = json!(!self.ui.yes("join"));
                self.form = json!({});
                self.ui["show"] = json!(false);
                self.error.clear();
            }
            "show-password" => self.ui["show"] = json!(!self.ui.yes("show")),
            "auth" => {
                self.error.clear();
                let path = if self.setup {
                    "/setup"
                } else if self.ui.yes("join") {
                    "/register"
                } else {
                    "/login"
                };
                self.action("signed", "POST", path, self.form.clone())
            }
            _ => {}
        }
    }
    fn handle(&mut self, e: &V) {
        let action = e.s("action");
        let value = &e["data"];
        self.now = e.n("now");
        self.offset = e.n("offset");
        self.repaint = true;
        self.uuid = e.s("uuid").into();
        self.touch = e.yes("touch");
        if e.yes("completed") && !e.yes("background") {
            self.busy = false;
        }
        if action == "enter" {
            self.enter(e.s("url"));
            return;
        }
        if action == "input" {
            self.input(e)
        }
        if action == "auth" {
            if let Some(fields) = e["fields"].as_object() {
                for (k, v) in fields {
                    if !k.contains('.') && !k.is_empty() {
                        self.form[k] = v.clone()
                    }
                }
            }
        }
        if e.has("error") {
            if e.n("status") == 401 && action != "signed" {
                self.user = V::Null;
                self.setup = false;
                self.loading = false;
                self.busy = false;
                self.form = json!({});
                self.ui = json!({});
                self.data = json!({});
                self.close();
                self.error = "登录已失效，请重新登录。".into();
                self.epoch = self.epoch.wrapping_add(1);
                return;
            }
            if study::error(self, e)
                || learning::error(self, e)
                || notes::error(self, e)
                || banks::error(self, e)
                || settings::error(self, e)
            {
                return;
            }
            if matches!(action, "loaded" | "identity" | "signed") {
                self.error = e.s("error").into();
                self.loading = false;
                self.ui["identityError"] = json!(action == "identity");
            } else {
                self.notice(e.s("error"), true)
            }
            return;
        }
        match action {
            "identity" | "signed" => {
                self.setup = value.yes("setup");
                self.user = value["user"].clone();
                self.loading = false;
                if self.user.is_null() {
                    self.ui["join"] = json!(!self.query.s("invite").is_empty());
                    self.form["token"] = self.query["invite"].clone();
                } else if action == "signed" {
                    self.navigate("/", true)
                } else {
                    self.loading = true;
                    self.reload()
                }
                return;
            }
            "loaded" => {
                self.loading = false;
                self.error.clear();
                self.data = value.clone();
            }
            "logout-done" => {
                self.user = V::Null;
                self.navigate("/", true);
                return;
            }
            "clear-toast" => {
                self.toast = V::Null;
                return;
            }
            "toast" => {
                self.notice(e.s("value"), e.yes("bad"));
                return;
            }
            "retry" => {
                self.loading = true;
                if self.user.is_null() {
                    self.get("identity", "/me")
                } else {
                    self.reload()
                }
                return;
            }
            "close" => {
                if self.busy {
                    return;
                }
                if self.dialog == "add" && self.query.has("add") {
                    self.navigate("/banks", true)
                } else if self.dialog == "edit" && self.query.has("new") {
                    self.navigate(format!("/banks/{}", self.id), true)
                } else {
                    self.close()
                }
                return;
            }
            "refresh" => {
                self.reload();
                self.repaint = false;
                return;
            }
            _ => {}
        }
        if self.user.is_null() {
            self.auth(action);
            return;
        }
        if notes::event(self, e) {
            return;
        }
        if editor::event(self, e) {
            return;
        }
        if banks::shared_event(self, e) {
            return;
        }
        match self.page.as_str() {
            "practice" | "exams" => learning::event(self, e),
            "banks" | "bank" | "import" => banks::event(self, e),
            "records" | "reviews" => records::event(self, e),
            "study" | "exam" => study::event(self, e),
            "settings" | "ai" => settings::event(self, e),
            _ => {}
        }
    }
    fn page_view(&self) -> Markup {
        if self.loading || !self.error.is_empty() && (!self.user.is_null() || self.form.is_null()) {
            return loading(&self.error);
        }
        match self.page.as_str() {
            "practice" | "exams" => learning::render(self),
            "banks" | "bank" | "import" => banks::render(self),
            "records" | "reviews" => records::render(self),
            "study" | "exam" => study::render(self),
            "settings" | "ai" => settings::render(self),
            _ => html! {},
        }
    }
    fn render(&self) -> Markup {
        let focus = self.focused();
        html! {
            @if self.user.is_null(){
                @if self.loading || self.ui.yes("identityError"){(loading(&self.error))}@else{(auth_page(self))}
            }@else{
                div class=(if focus{"app focused"}else{"app"}) {
                    @if !focus{
                        header.app-bar {div.bar-inner {
                            (brand())
                            nav aria-label="主导航" {
                                @for (path,title,ico) in [("/","练习","PenLine"),("/reviews","错题本","NotebookTabs"),("/exams","模拟考试","Timer"),("/banks","题库","Library"),("/records","学习记录","History")]{
                                    a href=(path) aria-current=[(title==self.title()).then_some("page")] {(icon(ico)) span{(title)}}
                                }
                            }
                            a.account href="/settings" aria-label="账号与设置" aria-current=[(self.title()=="设置").then_some("page")] {span{(self.user.s("username"))}(icon("Settings"))}
                        }}
                    }
                    main.page {(self.page_view())}
                }
                (notes::dialogs(self))
                (editor::dialogs(self))
            }
            @if !self.toast.is_null(){
                div.toast.bad[self.toast.yes("bad")] role=(if self.toast.yes("bad"){"alert"}else{"status"}){
                    span{(self.toast.s("text"))}
                    button aria-label="关闭提示" data-do="clear-toast"{(icon("X"))}
                }
            }
        }
    }
    fn process(&mut self, event: &V) -> V {
        self.handle(event);
        let mut out = json!({"epoch":self.epoch,"effects":std::mem::take(&mut self.effects),"dirty":self.dirty,
            "warning":self.ui.s("closeWarning"),"busy":self.busy});
        if self.repaint {
            out["html"] = json!(self.render().into_string())
        }
        out
    }
}

/// Each embedded WebView owns its own UI state. The Android adapter uses the
/// same reducer as WebAssembly, including all validation of the incoming event.
#[derive(Default)]
pub struct Client(App);
impl Client {
    pub fn dispatch_json(&mut self, event: &str) -> serde_json::Result<String> {
        let input: V = serde_json::from_str(event)?;
        serde_json::to_string(&self.0.process(&input))
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;
    // A byte buffer per direction keeps JS values and references out of the ABI.
    // A view returned by input() or dispatch() is consumed before the next call.
    thread_local! {
        static APP:RefCell<App>=RefCell::new(App::default());
        static INPUT:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
        static OUTPUT:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
    }
    #[no_mangle]
    pub extern "C" fn input(len: usize) -> *mut u8 {
        INPUT.with_borrow_mut(|v| {
            v.resize(len, 0);
            v.as_mut_ptr()
        })
    }
    #[no_mangle]
    pub extern "C" fn dispatch() -> *const u8 {
        let e = INPUT.with_borrow(|v| serde_json::from_slice::<V>(v).unwrap_or_default());
        let result = APP.with_borrow_mut(|app| app.process(&e));
        OUTPUT.with_borrow_mut(|v| {
            v.clear();
            serde_json::to_writer(&mut *v, &result).expect("serialize client command");
            v.as_ptr()
        })
    }
    #[no_mangle]
    pub extern "C" fn output_size() -> usize {
        OUTPUT.with_borrow(Vec::len)
    }
}

#[cfg(test)]
mod tests;
