# Checks signatures with Windows' own cryptography (.NET SignedCms), independently of the app and of OpenSSL.
# First cut the signatures out of the PDF files:
#     node tools/check-signed.mjs --trust root.pem file.pdf --keep C:\some\folder
# then:
#     powershell -File tools\check-signed.ps1 C:\some\folder
# Each signature must be accepted, and must be refused once a single byte of the signed content is changed.
# Only the signature itself is checked here, not whether Windows trusts the signer's certificate.
param([Parameter(Mandatory = $true)][string]$Folder)
Add-Type -AssemblyName System.Security
$pass = 0; $n = 0
foreach ($f in Get-ChildItem $Folder -Filter *.der) {
  $n++
  $sig = [IO.File]::ReadAllBytes($f.FullName)
  $content = [IO.File]::ReadAllBytes(($f.FullName -replace '\.der$', '.content'))
  $line = $f.BaseName + ': '
  try {
    $ci = New-Object System.Security.Cryptography.Pkcs.ContentInfo -ArgumentList (, $content)
    $cms = New-Object System.Security.Cryptography.Pkcs.SignedCms -ArgumentList $ci, $true
    $cms.Decode($sig)
    $cms.CheckSignature($true)
    $who = $cms.SignerInfos[0].Certificate.GetNameInfo('SimpleName', $false)
    $alg = $cms.SignerInfos[0].DigestAlgorithm.FriendlyName
    $bad = $content.Clone(); $i = [int]($bad.Length / 2); $bad[$i] = $bad[$i] -bxor 1
    $ci2 = New-Object System.Security.Cryptography.Pkcs.ContentInfo -ArgumentList (, $bad)
    $cms2 = New-Object System.Security.Cryptography.Pkcs.SignedCms -ArgumentList $ci2, $true
    $cms2.Decode($sig)
    $refused = $false
    try { $cms2.CheckSignature($true) } catch { $refused = $true }
    if ($refused) { $pass++; $line += "PASS  Windows accepts it (signer $who, $alg, $($cms.Certificates.Count) certificate(s)); changed content refused" }
    else { $line += 'FAIL  changed content was still accepted' }
  }
  catch { $line += 'FAIL  ' + $_.Exception.Message }
  $line
}
"$pass of $n signatures passed the Windows (.NET SignedCms) check"
if ($pass -ne $n) { exit 1 }
