param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$src=Join-Path $root 'quiz-site'
$dir=[IO.Path]::GetFullPath($Destination)
if (Test-Path -LiteralPath $dir) {throw '请指定一个尚不存在的暂存目录。'}
Push-Location -LiteralPath $root
try {
  $version=(Get-Content -Encoding utf8 -Raw -LiteralPath "$src\package.json" | ConvertFrom-Json).version
  $metadata=cargo metadata --locked --format-version 1 --no-deps | ConvertFrom-Json
  if($LASTEXITCODE -or ($metadata.packages | Where-Object {$_.version -ne $version})){throw 'Rust 与前端版本不一致。'}
  python tools/pdfium.py win-x64
  if($LASTEXITCODE){throw 'PDFium 准备失败。'}
  pnpm.cmd --dir quiz-site install --frozen-lockfile --ignore-scripts
  if($LASTEXITCODE){throw '界面依赖安装失败。'}
  pnpm.cmd --dir quiz-site build
  if($LASTEXITCODE){throw '界面构建失败。'}
  cargo build --locked --release --bin quiz-engine
  if($LASTEXITCODE){throw 'Rust 服务编译失败。'}
  $engine=Join-Path $metadata.target_directory 'release\quiz-engine.exe'
  $pdf=Join-Path $root 'vendor-pdfium\win-x64'
  $null=New-Item -ItemType Directory -Path "$dir\licenses" -Force
  Copy-Item -LiteralPath $engine -Destination $dir
  Copy-Item -LiteralPath "$pdf\bin\pdfium.dll" -Destination $dir
  Copy-Item -LiteralPath "$pdf\LICENSE" -Destination "$dir\licenses\PDFium.txt"
  Copy-Item -LiteralPath "$pdf\licenses" -Destination "$dir\licenses\pdfium" -Recurse
  Copy-Item -LiteralPath "$root\THIRD_PARTY_NOTICES.md" -Destination "$dir\licenses"
  Copy-Item -LiteralPath "$src\dist" -Destination $dir -Recurse
  [IO.File]::WriteAllText("$dir\version.json",(@{version=$version} | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
} finally {Pop-Location}
Write-Output $dir
