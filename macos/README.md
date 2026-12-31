# macOS 通用安装包

[直接下载安装](https://github.com/cncfeso/self-study-quiz/releases/latest) · [使用说明](../docs/使用说明.md)

面向 macOS 14 及以上的 Apple 芯片与 Intel Mac。安装位置为 `/Applications/自主刷题.app`，应用数据在当前用户的 `~/Library/Application Support/cncfeso.self-study-quiz/data`。原生窗口用 AppKit 和 WKWebView 实现。

## 从源码构建

在配有 Xcode 命令行工具、Rust 1.101.0、rustup、Python 3.12 或更高版本、Node.js 24.24.0 和 pnpm 11.25.0 的 Mac 上，从仓库根目录执行以下命令。

```bash
bash macos/build.sh "$PWD/交付"
```

脚本校验通用 PDFium 的 SHA-256，运行 Rust、界面和接口测试，编译两个 Swift 窗口和两个 Rust 服务目标，分别用 `lipo` 合并。应用包含 Rust 编译的 WebAssembly 页面、内置字体映射表与许可文本。使用本地签名并打包为通用 PKG。发布包未使用 Developer ID，也未做 Apple 公证。

## 验收

[构建工作流](../.github/workflows/macos.yml)在 macOS 26 构建，在 Apple 芯片和 Intel 两个环境中，先从经过校验的 2.1.0 发布包解出旧应用，在临时目录运行旧引擎生成测试数据，随后安装同一份新版 PKG。比对题库、已批阅题目、未完成草稿、标记、笔记、学习目标和备份列表，再用新版完成旧练习。以下命令在安装完成后检查应用签名、服务和 PDF 库架构和实际窗口。

```bash
app="/Applications/自主刷题.app"
codesign --verify --deep --strict --verbose=2 "$app"
lipo "$app/Contents/Helpers/quiz-engine" -verify_arch arm64 x86_64
lipo "$app/Contents/Frameworks/libpdfium.dylib" -verify_arch arm64 x86_64
"$app/Contents/MacOS/Quiz" --check-installation
```

验收模式在临时目录打开独立的 WKWebView 会话，检查免登录、新建题库、答题、批阅、备份、恢复和中文 PDF 导入，读取原页画布像素以排查空白预览，退出时清理本次临时数据。常规模式由窗口管理本机服务进程，关闭窗口时停止。
