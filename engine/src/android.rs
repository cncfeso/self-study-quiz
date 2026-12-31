//! Synchronous rendering for Android WebView without a dynamic code exception.
//! No raw pointers cross JNI. A new activity supersedes all older generations.
use jni::{
    objects::{JClass, JString},
    sys::{jlong, jstring},
    JNIEnv,
};
use parking_lot::Mutex;
use quiz_client::Client;

static RENDERER: Mutex<Option<(i64, Client)>> = Mutex::new(None);

#[no_mangle]
pub extern "system" fn Java_com_cncfeso_selfstudyquiz_MainActivity_renderPage(
    mut env: JNIEnv,
    _class: JClass,
    generation: jlong,
    message: JString,
) -> jstring {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Option<jstring> {
        let input: String = env.get_string(&message).ok()?.into();
        let mut owner = RENDERER.lock();
        if owner.as_ref().is_some_and(|(id, _)| *id > generation) {
            return None;
        }
        if owner.as_ref().is_none_or(|(id, _)| *id != generation) {
            *owner = Some((generation, Client::default()));
        }
        let output = owner.as_mut()?.1.dispatch_json(&input).ok()?;
        Some(env.new_string(output).ok()?.into_raw())
    }));
    result.ok().flatten().unwrap_or(std::ptr::null_mut())
}
