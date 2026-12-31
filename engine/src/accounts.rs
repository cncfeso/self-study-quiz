use crate::common::*;
use crate::store::{password_hash, password_ok};

pub fn initialize(db: &Store) -> Result<()> {
    if !db.has_users()? {
        db.tx(|| {
            if db.has_users()? {
                return Ok(());
            }
            let owner = db.put(
                "users",
                json!({"username":"本机用户","role":"admin","dailyGoal":20,"localOnly":true}),
            )?;
            db.put("settings", json!({"id":"local-owner","userId":owner.id()}))?;
            Ok(())
        })?;
    }
    Ok(())
}
pub fn identity(db: &Store, native: bool, token: &str) -> Result<V> {
    if !token.is_empty() {
        let session = db.get("sessions", &hash(token))?;
        if session.n("expires") > db.now() {
            let u = db.get("users", session.owner())?;
            if !u.is_null() && !u.yes("disabled") {
                return Ok(u);
            }
        }
    }
    if native {
        let settings = db.get("settings", "local-owner")?;
        let u = db.get("users", settings.s("userId"))?;
        if u.yes("localOnly") && u.s("password").is_empty() && !u.yes("disabled") {
            return Ok(u);
        }
    }
    Ok(V::Null)
}
fn public(u: &V) -> V {
    if u.is_null() {
        return V::Null;
    }
    let mut v = u.pick(&["id", "username", "role"]);
    v["dailyGoal"] = num(number(&u["dailyGoal"], 20.));
    v["disabled"] = json!(u.yes("disabled"));
    if u.yes("localOnly") && u.s("password").is_empty() {
        v["localOnly"] = json!(true)
    }
    v
}
fn credentials(name: &str, password: &str) -> Result<String> {
    let name = name.chars().take(40).collect::<String>().trim().to_owned();
    if !re!(r"^[\p{L}\p{N}_-]{2,40}$").is_match(&name) {
        return fail("用户名需为2—40位中文、字母、数字或下划线");
    }
    if !(10..=128).contains(&password.encode_utf16().count()) {
        return fail("密码需为10—128个字符");
    }
    Ok(name)
}
fn cookie(db: &Store, user: &V, tls: bool) -> Result<Reply> {
    let token = hex::encode(bytes::<32>());
    db.put(
        "sessions",
        json!({"id":hash(&token),"owner":user.id(),"expires":db.now()+WEEK}),
    )?;
    let secure = if tls { "; Secure" } else { "" };
    Ok(Reply::Cookie(
        json!({"user":public(user)}),
        format!("quiz_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800{secure}"),
    ))
}
fn revoke(db: &Store, id: &str) -> Result<()> {
    db.db.execute(
        "DELETE FROM records WHERE kind='sessions' AND owner=?",
        [id],
    )?;
    Ok(())
}
pub fn route(db: &Store, c: &Call) -> Result<Reply> {
    let b = c.body;
    let data = match (c.method, c.path) {
        ("GET", ["me"]) => json!({"user":public(c.user),"setup":!db.has_users()?}),
        ("POST", ["setup"]) | ("POST", ["register"]) => {
            let admin = c.path[0] == "setup";
            if admin {
                if db.has_users()? {
                    return reject(409, "管理员已创建");
                }
                if !c.local {
                    return reject(403, "首次初始化只能在本机完成");
                }
            }
            fields(b)?;
            let name = credentials(b.s("username"), b.s("password"))?;
            let invite = if !admin {
                let invite = db.get("invites", b.s("token"))?;
                if invite.is_null()
                    || invite.yes("used")
                    || invite.yes("revoked")
                    || invite.n("expires") < db.now()
                {
                    return fail("邀请已过期、撤销或使用");
                }
                if db.all("users")?.iter().any(|u| u["username"] == name) {
                    return fail("用户名已使用");
                }
                Some(invite)
            } else {
                None
            };
            let password = password_hash(b.s("password"))?;
            return db.tx(||{
                let member=db.put("users",json!({"username":name,"password":password,"role":if admin{"admin"}else{"member"},"dailyGoal":20}))?;
                if let Some(i)=invite{db.put("invites",i.patch(json!({"used":true,"usedBy":member.id()})))?;}
                cookie(db,&member,c.tls)
            });
        }
        ("POST", ["login"]) => {
            fields(b)?;
            let u = db
                .all("users")?
                .into_iter()
                .find(|u| u["username"] == b["username"])
                .unwrap_or_default();
            if u.is_null()
                || u.yes("disabled")
                || !b["password"].is_string()
                || b.s("password").encode_utf16().count() > 128
                || !password_ok(b.s("password"), u.s("password"))
            {
                return reject(401, "用户名或密码错误");
            }
            return cookie(db, &u, c.tls);
        }
        ("POST", ["logout"]) => {
            if !c.session.is_empty() {
                db.del("sessions", &hash(c.session))?;
            }
            return Ok(Reply::Cookie(
                ok(),
                "quiz_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0".into(),
            ));
        }
        ("PUT", ["me"]) => {
            let id = c.authenticated()?;
            fields(b)?;
            let mut u = c.user.clone();
            let change = !b.s("password").is_empty();
            if change {
                let first = c.native && u.yes("localOnly") && u.s("password").is_empty();
                if !first && !password_ok(b.s("currentPassword"), u.s("password")) {
                    return fail("当前密码不正确");
                }
                credentials(u.s("username"), b.s("password"))?;
                u["password"] = json!(password_hash(b.s("password"))?);
                u = u.without(&["localOnly"]);
            }
            u["dailyGoal"] =
                num(number(&b["dailyGoal"], number(&u["dailyGoal"], 20.)).clamp(1., 500.));
            db.tx(|| {
                if change {
                    revoke(db, id)?
                }
                db.put("users", u.clone())
            })?;
            json!({"user":public(&u),"passwordChanged":change})
        }
        ("GET", ["members"]) => {
            c.authenticated()?;
            V::Array(
                db.all("users")?
                    .iter()
                    .filter(|u| !u.yes("disabled"))
                    .map(|u| u.pick(&["id", "username"]))
                    .collect(),
            )
        }
        ("GET", ["admin", "users"]) => {
            c.admin()?;
            V::Array(db.all("users")?.iter().map(public).collect())
        }
        ("PUT", ["admin", "users", id]) => {
            let admin = c.admin()?;
            fields(b)?;
            let mut u = db.get("users", id)?;
            if u.is_null() {
                return Err(missing("账号不存在"));
            }
            if u.id() == admin && b.yes("disabled") {
                return fail("不能停用当前管理员");
            }
            let change = !b.s("password").is_empty();
            if change {
                credentials(u.s("username"), b.s("password"))?;
                u["password"] = json!(password_hash(b.s("password"))?);
                u = u.without(&["localOnly"]);
            }
            if b.has("disabled") {
                u["disabled"] = json!(b.yes("disabled"))
            }
            db.tx(|| {
                if change || b.yes("disabled") {
                    revoke(db, id)?
                }
                db.put("users", u.clone())
            })?;
            public(&u)
        }
        ("GET", ["invites"]) => {
            c.admin()?;
            V::Array(db.all("invites")?)
        }
        ("POST", ["invites"]) => {
            let id = c.admin()?;
            db.put("invites",json!({"id":hex::encode(bytes::<24>()),"owner":id,"expires":db.now()+WEEK,"used":false,"revoked":false}))?
        }
        ("DELETE", ["invites", id]) => {
            c.admin()?;
            let i = db.get("invites", id)?;
            if !i.is_null() {
                db.put("invites", i.patch(json!({"revoked":true})))?;
            }
            ok()
        }
        _ => return Err(missing("接口不存在")),
    };
    Ok(data.into())
}
