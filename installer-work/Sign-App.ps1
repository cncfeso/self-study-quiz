param(
  [Parameter(Mandatory=$true)][string]$File,
  [Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-fA-F]{40}$')][string]$Thumbprint
)
$ErrorActionPreference = 'Stop'

# A specific certificate must be selected by the builder. No fallback to a
# different identity, no key export, and no installation into a trust store.
$certificate = Get-Item -LiteralPath "Cert:\CurrentUser\My\$Thumbprint"
$now = Get-Date
if (!$certificate.HasPrivateKey -or $certificate.NotBefore -gt $now -or $certificate.NotAfter -le $now) {
  throw 'The selected signing certificate is unavailable or out of date.'
}
$usages = $certificate.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' } | ForEach-Object { $_.EnhancedKeyUsages.Value }
if ($usages -notcontains '1.3.6.1.5.5.7.3.3') {
  throw 'The selected certificate cannot be used for code signing.'
}
if ($certificate.GetNameInfo('SimpleName',$false) -cne 'cncfeso') {
  throw 'The signing name does not match the configured publisher.'
}
$target = Get-Item -LiteralPath $File
if ($target.PSIsContainer -or ($target.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
  throw 'Expected a regular file.'
}
$signature = Set-AuthenticodeSignature -LiteralPath $target.FullName -Certificate $certificate -HashAlgorithm SHA256 -IncludeChain Signer
if ($signature.SignerCertificate.Thumbprint -ne $Thumbprint -or $signature.SignatureType -ne 'Authenticode') {
  throw "Failed to attach the requested Authenticode signature. $($signature.StatusMessage)"
}
if ($signature.Status -ne 'Valid') {
  # Windows reports UnknownError or NotTrusted for an untrusted self-signed
  # root. Accept that case only for our explicitly selected personal key.
  $chain = New-Object System.Security.Cryptography.X509Certificates.X509Chain
  try {
    [void]$chain.Build($certificate)
    if ($certificate.Subject -ne $certificate.Issuer -or
        $signature.Status -notin @('UnknownError','NotTrusted') -or
        $chain.ChainStatus.Count -ne 1 -or $chain.ChainStatus[0].Status -ne 'UntrustedRoot') {
      throw "Signing failed. $($signature.StatusMessage)"
    }
  } finally {
    $chain.Dispose()
  }
  Write-Host 'Signed by cncfeso (self-signed, not publicly trusted).'
}
