param(
  [Parameter(Mandatory=$true)][string]$PayloadDir,
  [string]$OutputDir=(Join-Path (Split-Path $PSScriptRoot) '交付'),
  [ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version,
  [switch]$TestMode,
  [Parameter(Mandatory=$true)][string]$WebViewSdk,
  [Alias('WebViewOfflineInstaller')][string]$WebViewBootstrapper,
  [ValidatePattern('^[a-fA-F0-9]{40}$')][string]$SigningThumbprint,
  [string]$WebViewOnlineBootstrapper
)
$ErrorActionPreference='Stop'
$taskSource=[IO.Path]::GetFullPath($PayloadDir)
$taskOutput=[IO.Path]::GetFullPath($OutputDir)
$taskCompiler=Join-Path $PSScriptRoot 'tools\InnoSetup\ISCC.exe'
$taskCsc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(!(Test-Path -LiteralPath $taskCompiler)){throw '缺少隔离的 Inno Setup 构建工具。请参考 README.md。'}
foreach($taskRequired in @('quiz-engine.exe','pdfium.dll','licenses','dist\index.html','dist\quiz.wasm','version.json')){if(!(Test-Path -LiteralPath (Join-Path $taskSource $taskRequired))){throw "缺少运行文件：$taskRequired"}}
$packageVersion = (Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $taskSource 'version.json') | ConvertFrom-Json).version
if (!$Version) { $Version = $packageVersion }
if ($packageVersion -ne $Version) {throw '安装包与应用版本不一致。'}
$signScript = Join-Path $PSScriptRoot 'Sign-App.ps1'
$compilerSigning = @()
if ($SigningThumbprint) {
  $shell = if ($PSVersionTable.PSEdition -eq 'Core') { Join-Path $PSHOME 'pwsh.exe' } else { Join-Path $PSHOME 'powershell.exe' }
  $command = '/SQuizSign=$q' + $shell + '$q -NoLogo -NoProfile -NonInteractive -File $q' + $signScript + '$q -Thumbprint ' + $SigningThumbprint + ' -File $f'
  $compilerSigning = @('/DSignApp=1', $command)
}
if(Get-ChildItem -LiteralPath $taskSource -Attributes ReparsePoint -Force -Recurse){throw '构建文件中不能包含目录链接。'}
if(Test-Path -LiteralPath (Join-Path $taskSource 'data')){throw '构建 payload 中含 data。请只准备程序文件，避免将个人数据打包分享。'}
# The original -WebViewBootstrapper parameter selects the offline installer.
$packages = @()
if ($WebViewOnlineBootstrapper) {
  $packages += @{ Source=$WebViewOnlineBootstrapper; Kind='轻量安装程序'; Online=$true }
}
if ($WebViewBootstrapper) {
  $packages += @{ Source=$WebViewBootstrapper; Kind='安装程序'; Online=$false }
}
if (!$packages.Count) {throw '请提供 WebViewOnlineBootstrapper 或 WebViewOfflineInstaller。'}
foreach ($package in $packages) {
  $runtime = Get-Item -LiteralPath $package.Source
  $signature = Get-AuthenticodeSignature -LiteralPath $runtime.FullName
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,' -or
      $runtime.VersionInfo.OriginalFilename -ne 'MicrosoftEdgeUpdateSetup.exe') {
    throw "WebView2 安装文件或微软签名无效：$($runtime.Name)"
  }
  # Both Microsoft installers share the same PE metadata. Reject an accidental swap.
  if ($package.Online -ne ($runtime.Length -lt 32MB)) {
    throw "WebView2 安装文件与所选分发模式不符：$($runtime.Name)"
  }
  $package.Source=$runtime.FullName
}
$taskStage=Join-Path $PSScriptRoot ('stage-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($taskStage)|Out-Null
try {
  [IO.Directory]::CreateDirectory($taskOutput)|Out-Null
  foreach($taskName in @('quiz-engine.exe','pdfium.dll','dist','licenses','version.json')){Copy-Item -LiteralPath (Join-Path $taskSource $taskName) -Destination $taskStage -Recurse -Force}
  $sdkFiles=@('lib\net462\Microsoft.Web.WebView2.Core.dll','lib\net462\Microsoft.Web.WebView2.WinForms.dll','runtimes\win-x64\native\WebView2Loader.dll')
  foreach($rel in $sdkFiles){
   $source=Join-Path $WebViewSdk $rel
   $signature=Get-AuthenticodeSignature -LiteralPath $source
   if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,'){throw "WebView2 文件签名无效 $rel"}
   Copy-Item -LiteralPath $source -Destination $taskStage
  }
  foreach($txt in @('LICENSE.txt','NOTICE.txt')){Copy-Item -LiteralPath (Join-Path $WebViewSdk $txt) -Destination (Join-Path $taskStage "WebView2-$txt")}
  & $taskCsc /nologo /codepage:65001 "/reference:$taskStage\Microsoft.Web.WebView2.Core.dll" "/reference:$taskStage\Microsoft.Web.WebView2.WinForms.dll"  /target:winexe /platform:x64 /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll "/win32icon:$PSScriptRoot\quiz.ico" "/win32manifest:$PSScriptRoot\launcher.manifest" "/out:$taskStage\自主刷题.exe" (Join-Path $PSScriptRoot 'Launcher.cs')
  if($LASTEXITCODE -ne 0){throw '启动器编译失败'}
  $launcher = Get-Item -LiteralPath (Join-Path $taskStage '自主刷题.exe')
  if ($launcher.VersionInfo.FileVersion -ne "$Version.0" -or $launcher.VersionInfo.CompanyName -ne 'cncfeso') {
    throw '主程序版本或发布者与安装程序不一致。'
  }
  if ($SigningThumbprint) {
    & $signScript -File (Join-Path $taskStage 'quiz-engine.exe') -Thumbprint $SigningThumbprint
    & $signScript -File $launcher.FullName -Thumbprint $SigningThumbprint
  }
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot '使用说明.html') -Destination $taskStage
  $taskMode=if($TestMode){1}else{0}
  # Compile from the same signed files so the app installed by either EXE is identical.
  foreach ($package in $packages) {
    $variant = @()
    if ($package.Online) { $variant = @('/DLightweight=1') }
    & $taskCompiler /Q @compilerSigning @variant "/DWebViewBootstrapper=$($package.Source)" "/DPayloadDir=$taskStage" "/DBuildOutput=$taskOutput" "/DAppVersion=$Version" "/DTestMode=$taskMode" (Join-Path $PSScriptRoot 'QuizSite.iss')
    if($LASTEXITCODE -ne 0){throw '安装程序构建失败'}
    $taskExe=Join-Path $taskOutput "自主刷题-$Version-Windows-$($package.Kind).exe"
    $taskFile=Get-Item -LiteralPath $taskExe
    if ($SigningThumbprint -and (Get-AuthenticodeSignature -LiteralPath $taskExe).SignerCertificate.Thumbprint -ne $SigningThumbprint) {
      throw '安装程序签名与指定证书不一致。'
    }
    $taskHash=(Get-FileHash -LiteralPath $taskExe -Algorithm SHA256).Hash
    Write-Output ([pscustomobject]@{Installer=$taskExe;SHA256=$taskHash;Bytes=$taskFile.Length;TestMode=[bool]$TestMode;Lightweight=$package.Online;Signer=$SigningThumbprint})
  }
} finally {
  $folder = Get-Item -LiteralPath $taskStage -Force
  if ($folder.Parent.FullName -ne (Resolve-Path -LiteralPath $PSScriptRoot).Path -or
      $folder.Name -notmatch '^stage-[0-9a-f]{32}$' -or $folder.FullName -ne $taskStage -or
      ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      (Get-ChildItem -LiteralPath $folder.FullName -Attributes ReparsePoint -Recurse -Force)) {
    throw '暂存路径有变化，已停止清理。'
  }
  Remove-Item -LiteralPath $folder.FullName -Recurse -Force
}
