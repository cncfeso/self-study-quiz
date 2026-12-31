# Windows 安装程序

[下载最新安装版](https://github.com/cncfeso/self-study-quiz/releases/latest)　·　[应用源码](../quiz-site/README.md)

## 构建环境

在 Windows x64 上使用 PowerShell、系统 .NET Framework 的 64 位 C# 编译器和 pnpm。3.0.0 构建时使用以下工具。

- [Node.js 24.24.0 Windows x64](https://nodejs.org/dist/v24.24.0/) 与 pnpm 11.25.0，用于构建界面。
- MSVC x64、Windows SDK、Rust 1.101.0（MSVC 工具链）、Python 3.12 或更高版本。
- [Inno Setup 6](https://jrsoftware.org/isinfo.php)，本次使用 6.7.3。将构建工具安装到此目录下的 `tools\InnoSetup`，确认其中有 `ISCC.exe`。
- 解开 [Microsoft.Web.WebView2 1.0.4443.33 NuGet 包](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4443.33)，保留原有的 lib、runtimes、LICENSE.txt 和 NOTICE.txt。
- 轻量包使用 [WebView2 Evergreen Bootstrapper](https://go.microsoft.com/fwlink/p/?LinkId=2124703)，完整离线包使用 [Evergreen Standalone Installer x64](https://go.microsoft.com/fwlink/p/?LinkId=2124701)。根据需要准备一种或两种微软签名的安装文件。

两种安装包都会先检查系统和当前用户的 WebView2 运行时。检测到已安装就跳过。缺少时，轻量包才需要联网补装，完整包直接从内置文件安装。若补装后仍未检测到运行时，安装程序会在关闭旧应用或替换文件前退出。详见 [WebView2 分发说明](https://learn.microsoft.com/zh-cn/microsoft-edge/webview2/concepts/distribution)。

工具和 SDK 在构建机单独准备，不随源码提交。构建脚本会检查 SDK 和 WebView2 安装文件的微软签名。主程序、安装程序和卸载程序的发布者均为 `cncfeso`。

## 构建步骤

在仓库根目录执行。示例中的 `$tools` 指向本机已准备好的工具目录。

```powershell
$tools = 'D:\build-tools'
$out = Join-Path $PWD '交付'
$payload = Join-Path $env:TEMP ('quiz-build-' + [Guid]::NewGuid().ToString('N'))
rustup target add wasm32-unknown-unknown
.\installer-work\Prepare-Payload.ps1 -Destination $payload
$env:QUIZ_PDFIUM = Join-Path $payload 'pdfium.dll'
pnpm.cmd --dir quiz-site test
if ($LASTEXITCODE) { throw '应用测试失败' }
$build = @{
    PayloadDir = $payload
    OutputDir = $out
    Version = '3.0.0'
    WebViewSdk = "$tools\webview-sdk"
    WebViewOnlineBootstrapper = "$tools\MicrosoftEdgeWebview2Setup.exe"
    WebViewOfflineInstaller = "$tools\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
}
.\installer-work\Build-Installer.ps1 @build
```

准备脚本根据锁文件编译 Rust 服务和 WebAssembly 页面，核对 PDFium 文件，构建脚本再编译桌面窗口并调用 Inno Setup。完成后自动移除本次窗口编译暂存目录。上例的 `$payload` 是临时构建输入，可在完成全部验收后清理。

同时传入两个 WebView2 参数时，两个 EXE 共用同一份已编译的程序文件，只需任选一个安装。只传入其中一个参数即可单独构建对应的安装包。旧参数名 `WebViewBootstrapper` 仍指向完整离线包。脚本返回每个安装包的路径、字节数、SHA-256、是否为轻量包和是否为验收构建。

## 发布签名

项目的 3.0.0 发行包使用 `cncfeso` 自签名证书。签名可以校验文件完整性，Windows 仍可能提示“未知发布者”。不要把私钥或个人证书文件放进仓库、构建目录或安装包。

上面的命令可用于本地无签名开发构建。签署发行包时，在运行最后一行前执行下面两行。环境变量中填写当前用户个人证书存储区内指定代码签名证书的指纹。构建脚本会检查发布者名称、用途、有效期及私钥是否可用，随后分别为主程序、卸载程序和安装程序签名。

```powershell
if ($env:QUIZ_SIGNING_THUMBPRINT -notmatch '^[A-Fa-f0-9]{40}$') { throw '请指定签名证书指纹' }
$build.SigningThumbprint = $env:QUIZ_SIGNING_THUMBPRINT
```

发布前验证三个 EXE 的 Authenticode 签名与目标证书一致，再将安装程序 SHA-256 与签名证书 SHA-256 指纹写入发布说明。代码签名不需要改动用户的证书信任设置。

## 安装与验收

- 全新安装标识为 `QuizSite.Local.Windows`。默认安装到 `%LOCALAPPDATA%\Programs\自主刷题`。不需要管理员权限，不设置开机自启。
- 部分历史发行包使用了 `QuizSite.Isolated.InstallerQA` 标识。覆盖安装会沿用已有的标识、目录和卸载记录，系统中显示为「自主刷题」。
- 个人数据在 `%LOCALAPPDATA%\自主刷题\data`。关闭窗口会停止本机服务。升级和卸载只处理软件本身，保留数据。
- 启动器以数据目录为单位检查单实例，重复运行时唤起同一窗口。默认在 127.0.0.1 上从 3210 端口开始选择可用端口，局域网共享由管理员主动开启。
- 验收时用独立输出目录和 `-TestMode`，其标识是 `QuizSite.Isolated.InstallerQA.v2`。在启动验收安装程序、应用和卸载程序前都应设置独立的 `QUIZ_DATA_DIR`，并把安装位置指向测试专用目录。
- 为隔离测试提供 `--background`、`--data-dir`、`--status` 和 `--stop --quiet`。检查空白安装、覆盖升级、桌面与开始菜单、关闭窗口、卸载、重装、跨版本旧数据和后台进程退出。不得分发带 TestMode 的文件。
