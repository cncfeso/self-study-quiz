param([Parameter(Mandatory=$true)][string]$PayloadDir,[string]$OutputDir=(Join-Path (Split-Path $PSScriptRoot) '交付'),[string]$Version='1.1.0',[switch]$TestMode)
$ErrorActionPreference='Stop'
$taskSource=[IO.Path]::GetFullPath($PayloadDir)
$taskOutput=[IO.Path]::GetFullPath($OutputDir)
$taskCompiler=Join-Path $PSScriptRoot 'tools\InnoSetup\ISCC.exe'
$taskCsc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(!(Test-Path -LiteralPath $taskCompiler)){throw '缺少隔离的 Inno Setup 构建工具。请参考 README.md。'}
foreach($taskRequired in @('.runtime\node.exe','server\index.mjs','dist\index.html','node_modules','package.json')){if(!(Test-Path -LiteralPath (Join-Path $taskSource $taskRequired))){throw "缺少运行文件：$taskRequired"}}
if(Test-Path -LiteralPath (Join-Path $taskSource 'data')){throw '构建 payload 中含 data。请只准备程序文件，避免将个人数据打包分享。'}
$taskStage=Join-Path $PSScriptRoot ('stage-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($taskStage)|Out-Null
[IO.Directory]::CreateDirectory($taskOutput)|Out-Null
foreach($taskName in @('.runtime','server','dist','node_modules','package.json')){Copy-Item -LiteralPath (Join-Path $taskSource $taskName) -Destination $taskStage -Recurse -Force}
& $taskCsc /nologo /target:winexe /platform:x64 /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Management.dll /reference:System.Web.Extensions.dll "/win32icon:$PSScriptRoot\quiz.ico" "/win32manifest:$PSScriptRoot\launcher.manifest" "/out:$taskStage\自主刷题.exe" (Join-Path $PSScriptRoot 'Launcher.cs')
if($LASTEXITCODE -ne 0){throw '启动器编译失败'}
[IO.Directory]::CreateDirectory((Join-Path $taskStage 'tools'))|Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'migrate-data.mjs') -Destination (Join-Path $taskStage 'tools\migrate-data.mjs')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '使用说明.html') -Destination $taskStage
$taskMode=if($TestMode){1}else{0}
& $taskCompiler /Q "/DPayloadDir=$taskStage" "/DBuildOutput=$taskOutput" "/DAppVersion=$Version" "/DTestMode=$taskMode" (Join-Path $PSScriptRoot 'QuizSite.iss')
if($LASTEXITCODE -ne 0){throw '安装程序构建失败'}
$taskExe=Join-Path $taskOutput "自主刷题-$Version-Windows-安装程序.exe"
$taskFile=Get-Item -LiteralPath $taskExe
$taskHash=(Get-FileHash -LiteralPath $taskExe -Algorithm SHA256).Hash
[ordered]@{file=$taskFile.Name;version=$Version;bytes=$taskFile.Length;sha256=$taskHash;built=(Get-Date).ToString('s');testMode=[bool]$TestMode;stage=$taskStage;payload=$taskSource}|ConvertTo-Json|Set-Content -LiteralPath ($taskExe+'.manifest.json') -Encoding utf8
Write-Output ([pscustomobject]@{Installer=$taskExe;SHA256=$taskHash;Stage=$taskStage})
