# Android 通用 APK

[直接下载安装](https://github.com/cncfeso/self-study-quiz/releases/latest) · [使用说明](../docs/使用说明.md)

应用 ID 为 `com.cncfeso.selfstudyquiz`。最低 API 26，目标 API 36，界面使用支持现代 JavaScript 的系统 WebView。正式包同时包含 `arm64-v8a`、`armeabi-v7a`、`x86_64`。应用内置本地引擎和生产依赖，通过系统文件选择器导入和另存，无需开放整机文件访问权限。

## 构建环境

- Node.js 24.24.0、pnpm 11.25.0、Python 3.12 或更高版本、JDK 21。
- Android SDK Platform 36、Build Tools 36.0.0、NDK r29。将 `ANDROID_HOME`、`ANDROID_NDK_HOME` 和 `JAVA_HOME` 指向相应的目录。
- 本地签名库、密钥别名和密码。通过本机凭据管理工具向当前进程传递 `QUIZ_ANDROID_PASSWORD`，用作签名库和密钥的密码。切勿在仓库、构建日志或命令行参数里写入密码。覆盖更新时需要保留原签名身份。

## 构建步骤

以下为 PowerShell 示例。在仓库根目录执行，先把 `QUIZ_ANDROID_KEYSTORE` 指向私有签名库。示例的密钥别名为 `self-study-quiz`。

```powershell
$stage = Join-Path $env:TEMP ('quiz-android-' + [guid]::NewGuid().ToString('N'))
Push-Location .\quiz-site
try {
    pnpm.cmd install --frozen-lockfile --ignore-scripts
    if ($LASTEXITCODE) { throw '安装依赖失败' }
    pnpm.cmd test
    if ($LASTEXITCODE) { throw '测试失败' }
    pnpm.cmd build
    if ($LASTEXITCODE) { throw '编译失败' }
    pnpm.cmd run stage $stage
    if ($LASTEXITCODE) { throw '生成运行目录失败' }
} finally {
    Pop-Location
}
python .\android\build.py --runtime $stage --cache .\android\cache --out .\android\out --keystore $env:QUIZ_ANDROID_KEYSTORE --alias self-study-quiz
```

构建脚本按 SHA-256 校验 [libnode 24.20.0](https://github.com/lakutata/libnode/releases/tag/v24.20.0) 的三个预编译包，编译 JNI 桥与 Java 窗口，执行资源打包、对齐和 APK 签名校验。默认输出完整正式包。`--debug --abi x86_64` 只应用于独立签名的模拟器测试包。

## 运行与验收

首次启动会校验并解压内置资源到私有目录。更新时只替换引擎资源，保留数据目录。应用启动一次本机服务，WebView 使用仅本次进程有效的本机凭证。正式版关闭 WebView 调试。

建议在测试设备上断网首次启动，验证 DOCX 和文字 PDF、系统返回、断点继续、后台考试到期、导出备份、恢复与同签名覆盖更新。安卓卸载会清除应用私有数据，先将备份保存到应用外。
