fn main() {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--version")) {
        println!("quiz-engine {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    if let Err(e) = quiz::run() {
        eprintln!("启动本机学习服务失败：{e}");
        std::process::exit(1);
    }
}
