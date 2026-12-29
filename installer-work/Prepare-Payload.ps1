param([Parameter(Mandatory=$true)][string]$Destination,
      [Parameter(Mandatory=$true)][string]$NodeDirectory)
$ErrorActionPreference = 'Stop'
$src = Join-Path (Split-Path $PSScriptRoot) 'quiz-site'
$dir = [IO.Path]::GetFullPath($Destination)
if (Test-Path -LiteralPath $dir) {throw '请指定一个尚不存在的暂存目录。'}
$node = Join-Path $NodeDirectory 'node.exe'
$signature=Get-AuthenticodeSignature -LiteralPath $node
if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=OpenJS Foundation,'){throw '请使用 Node.js 官方签名的 Windows x64 版本。'}
$previous = $env:Path
$env:Path = $NodeDirectory + ';' + $env:Path
Push-Location $src
try {
  & $node -e "const [major,minor]=process.versions.node.split('.').map(Number); if(process.arch!='x64'||major<24||(major===24&&minor<16))process.exit(1)"
  if($LASTEXITCODE){throw 'Node.js 版本不符合要求。'}
  pnpm.cmd build
  if($LASTEXITCODE){throw '前端构建失败。'}
  pnpm.cmd run stage $dir
  if($LASTEXITCODE){throw '运行文件准备失败。'}
  [IO.Directory]::CreateDirectory((Join-Path $dir '.runtime'))|Out-Null
  Copy-Item -LiteralPath $node -Destination (Join-Path $dir '.runtime\node.exe')
  Copy-Item -LiteralPath (Join-Path $NodeDirectory 'LICENSE') -Destination (Join-Path $dir '.runtime\LICENSE-node.txt')
} finally {
  Pop-Location
  $env:Path=$previous
}
Write-Output $dir
