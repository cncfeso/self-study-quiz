# 自主刷题开发说明

普通用户可直接[下载安装包](https://github.com/cncfeso/self-study-quiz/releases/latest)并查看[使用说明](../docs/使用说明.md)。三端打包步骤见 [Windows](../installer-work/README.md)、[macOS](../macos/README.md)、[Android](../android/README.md)。

## 代码结构

| 路径 | 职责 |
| --- | --- |
| [engine/src](../engine/src) | Rust 本地服务。Axum 提供接口，SQLite 读写账号、题库与学习记录。包含选题、评分、考试计时、间隔复习、统计、AI 请求、文件迁移与局域网共享。 |
| [client/src](../client/src) | Rust 页面、状态与事件。桌面和浏览器运行 WebAssembly，Android 窗口通过 JNI 调用同一份 Rust 代码。 |
| [src/bridge.js](src/bridge.js) | 系统 WebView 的 DOM 更新、文件选择、网络、定时器、本机缓存和键盘事件。 |
| [src/pdf-view.js](src/pdf-view.js) | 校对时按需载入 PDF.js，显示原页并框选配图。解析由服务端 PDFium 负责，内置字符表供页面离线显示。 |
| [installer-work](../installer-work)、[macos](../macos)、[android](../android) | 原生窗口、系统文件选择、服务生命周期和安装包。 |

## 开发与测试

在仓库根目录准备 Rust 1.101.0、Python 3.12 以上、Node.js 24.24.0 和 pnpm 11.25.0。Windows 使用 MSVC x64 和 Windows SDK，在开发者 PowerShell 中执行下列命令。

```powershell
rustup target add wasm32-unknown-unknown
python tools/pdfium.py win-x64
$env:QUIZ_PDFIUM = (Resolve-Path 'vendor-pdfium/win-x64/bin/pdfium.dll').Path
pnpm.cmd --dir quiz-site install --frozen-lockfile --ignore-scripts
pnpm.cmd --dir quiz-site build
pnpm.cmd --dir quiz-site test
pnpm.cmd --dir quiz-site start
```

macOS 使用 Xcode 命令行工具，在仓库根目录执行。

```bash
rustup target add wasm32-unknown-unknown
python3 tools/pdfium.py mac-univ
export QUIZ_PDFIUM="$PWD/vendor-pdfium/mac-univ/lib/libpdfium.dylib"
pnpm --dir quiz-site install --frozen-lockfile --ignore-scripts
pnpm --dir quiz-site build
pnpm --dir quiz-site test
pnpm --dir quiz-site start
```

开发服务默认在 `http://127.0.0.1:3210`，数据位于 `quiz-site/data`。可通过 `QUIZ_PORT` 和 `QUIZ_DATA_DIR` 指定端口和独立目录。修改页面后运行 `pnpm dev` 会重建页面并启动调试服务。首次在浏览器中访问时建立管理员账号。

`pnpm test` 运行整个工作区的 Rust 测试，编译调试服务，再用临时目录和合成样本验证真实 HTTP 接口、PDF 字符映射和文件迁移。可在仓库根目录另行执行 `cargo fmt --all -- --check` 和 `cargo clippy --locked --workspace --all-targets -- -D warnings`。安卓旧版 WebView 兼容性测试见[安卓构建步骤](../android/README.md)。

可选的 `pnpm bench` 在发布优化模式下运行五轮独立测试，每轮构造 3,000 道题、5,000 条历史作答与 60 场考试，检查题量预览、学习统计、到期检查和 300 题整组批阅。输出为 Rust 服务内部操作的中位耗时，不包含网页渲染、网络传输或安装启动时间。

## 数据与版本兼容

安装版由原生窗口传递随机的本机凭证。空数据库自动建立「本机用户」，已有密码的账号和局域网访客仍需独立认证。局域网模式默认关闭。不要在日志或分享链接中传递本机凭证。

服务沿用原数据库、备份格式和用户数据路径。[备份与恢复](../engine/src/archives.rs)检查清单、资源与数据库，恢复时清理失效会话、共享配置和无法解密的 AI 密钥。个人笔记与 AI 解答按用户和题目分开存储，查看、移除和撤销已保存的解答无需再请求服务商。请在独立目录中验证旧版数据，避免对日常使用的数据库执行恢复测试。
