# 第三方组件与来源

自主刷题 3.0.0 使用以下组件。各项目及其依赖的版权和许可条款归相应权利人所有。具体版本见 [Cargo.lock](Cargo.lock)、[pnpm-lock.yaml](quiz-site/pnpm-lock.yaml) 和 [Android 依赖](android/package.json)。

| 组件 | 用途 | 来源和随包说明 |
| --- | --- | --- |
| Rust 与依赖库 | 题库、账号、导入、练习、考试、备份、本地服务和界面 | [Rust](https://www.rust-lang.org/)、[服务依赖](engine/Cargo.toml)、[界面依赖](client/Cargo.toml)。随包的 `LICENSE-Rust.txt` 由[构建脚本](quiz-site/scripts/notices.mjs)按锁文件整理版本、作者、来源和可用的许可文本。 |
| SQLite | 本机数据库 | [SQLite](https://www.sqlite.org/)，通过 [rusqlite](https://github.com/rusqlite/rusqlite) 编译进应用。 |
| PDFium | 在设备上提取 PDF 的文字、坐标和页码 | [PDFium](https://pdfium.googlesource.com/pdfium/) 和 [pdfium-binaries 8244](https://github.com/bblanchon/pdfium-binaries/releases/tag/chromium%2F8244)，使用不含 V8 的版本。[下载脚本](tools/pdfium.py)核对 SHA-256。桌面版的 `licenses` 目录和 APK 的 `assets/notices/pdfium` 包含相关声明。 |
| PDF.js 和 Adobe CMap | 原页显示和框选配图 | [PDF.js](https://github.com/mozilla/pdf.js)，随包保留 `LICENSE-PDF.js.txt`、`LICENSE-CMaps.txt` 和字符表。 |
| morphdom、Lucide | 页面局部更新和界面图标 | [morphdom](https://github.com/patrick-steele-idem/morphdom)、[Lucide](https://lucide.dev/)。分别见 `LICENSE-morphdom.txt`、`LICENSE-lucide.txt`。 |
| core-js | Android 系统 WebView 兼容处理 | [core-js](https://github.com/zloirock/core-js)，见 `LICENSE-core-js.txt`。 |
| Android NDK r29 | Android 本地库编译与链接 | [Android NDK](https://developer.android.com/ndk/downloads)，见 APK 内 `assets/notices/android-ndk.txt`。 |
| Microsoft Edge WebView2 | Windows 内嵌浏览器、引导程序或离线运行时 | [SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4443.33) 与 [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)。安装目录含 `WebView2-LICENSE.txt` 与 `WebView2-NOTICE.txt`。 |

页面资源和相应声明位于 Windows 安装目录的 `dist`、macOS 应用的 `Contents/Resources/runtime/dist`，以及 Android APK 的 `assets/runtime.zip` 内的 `dist`。Node.js、Vite 仅用于构建和测试。
