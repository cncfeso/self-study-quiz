# Windows 安装程序

[下载最新安装版](https://github.com/cncfeso/self-study-quiz/releases/latest)　·　[应用源码](../quiz-site/README.md)

## 构建环境

在 Windows x64 上使用 PowerShell、系统 .NET Framework 的 64 位 C# 编译器和 pnpm。2.1.0 构建时使用以下工具。

- [Node.js 24.24.0 Windows x64](https://nodejs.org/dist/v24.24.0/) 的官方发行目录，内含签名的 `node.exe` 和 `LICENSE`。
- [Inno Setup 6](https://jrsoftware.org/isinfo.php)，本次使用 6.7.3。将构建工具安装到此目录下的 `tools\InnoSetup`，确认其中有 `ISCC.exe`。
- 解开 [Microsoft.Web.WebView2 1.0.4443.33 NuGet 包](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4443.33)，保留原有的 lib、runtimes、LICENSE.txt 和 NOTICE.txt。
- [Microsoft Edge WebView2 Evergreen Standalone Installer x64](https://go.microsoft.com/fwlink/p/?LinkId=2124701) 的官方签名版本。安装时仅在缺少 WebView2 运行时的情况下执行。

工具和 SDK 在构建机单独准备，不随源码提交。构建脚本会检查 Node、SDK 和 WebView2 安装引导程序的签名。主程序、安装程序和卸载程序的发布者均为 `cncfeso`。

## 构建步骤

在仓库根目录执行。示例中的 `$tools` 指向本机已准备好的工具目录。

```powershell
$tools = 'D:\build-tools'
$out = Join-Path $PWD '交付'
$payload = Join-Path $env:TEMP ('quiz-build-' + [Guid]::NewGuid().ToString('N'))
Push-Location .\quiz-site
try {
    pnpm.cmd install --frozen-lockfile
    if ($LASTEXITCODE) { throw '安装依赖失败' }
    pnpm.cmd test
    if ($LASTEXITCODE) { throw '应用测试失败' }
} finally {
    Pop-Location
}
.\installer-work\Prepare-Payload.ps1 -Destination $payload -NodeDirectory "$tools\node-v24.24.0-win-x64"
$build = @{
    PayloadDir = $payload
    OutputDir = $out
    Version = '2.1.0'
    WebViewSdk = "$tools\webview-sdk"
    WebViewBootstrapper = "$tools\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
}
.\installer-work\Build-Installer.ps1 @build
```

准备脚本根据锁文件安装生产依赖，构建脚本再编译桌面窗口并调用 Inno Setup。完成后自动移除本次窗口编译暂存目录。上例的 `$payload` 是临时构建输入，可在完成全部验收后清理。输出目录只需要分发一个安装程序 EXE。脚本返回文件路径、大小、SHA-256 和是否为验收构建。

## 发布签名

项目的 2.1.0 发行包使用 `cncfeso` 自签名证书。签名可以校验文件完整性，Windows 仍可能提示“未知发布者”。不要把私钥或个人证书文件放进仓库、构建目录或安装包。

上面的命令可用于本地无签名开发构建。签署发行包时，在运行最后一行前执行下面两行。环境变量中填写当前用户个人证书存储区内指定代码签名证书的指纹。构建脚本会检查发布者名称、用途、有效期及私钥是否可用，随后分别为主程序、卸载程序和安装程序签名。

```powershell
if ($env:QUIZ_SIGNING_THUMBPRINT -notmatch '^[A-Fa-f0-9]{40}$') { throw '请指定签名证书指纹' }
$build.SigningThumbprint = $env:QUIZ_SIGNING_THUMBPRINT
```

发布前验证三个 EXE 的 Authenticode 签名与目标证书一致，再将安装程序 SHA-256 与签名证书 SHA-256 指纹写入发布说明。代码签名不需要改动用户的证书信任设置。

## 安装与验收

- 正式安装标识为 `QuizSite.Local.Windows`。默认安装到 `%LOCALAPPDATA%\Programs\自主刷题`。不需要管理员权限，不设置开机自启。
- 个人数据在 `%LOCALAPPDATA%\自主刷题\data`。关闭窗口会停止本机服务。升级和卸载只处理软件本身，保留数据。
- 启动器以数据目录为单位检查单实例，重复运行时唤起同一窗口。默认在 127.0.0.1 上从 3210 端口开始选择可用端口，局域网共享由管理员主动开启。
- 验收时用独立输出目录和 `-TestMode`，其标识是 `QuizSite.Isolated.InstallerQA`。在启动验收安装程序、应用和卸载程序前都应设置独立的 `QUIZ_DATA_DIR`，并把安装位置指向测试专用目录。
- 为隔离测试提供 `--background`、`--data-dir`、`--status` 和 `--stop --quiet`。检查空白安装、覆盖升级、桌面与开始菜单、关闭窗口、卸载、重装、跨版本旧数据和后台进程退出。不得分发带 TestMode 的文件。
