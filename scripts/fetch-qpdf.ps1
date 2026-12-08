# Fetches the official qpdf 12.4.3 msvc64 release, verifies its SHA-256 and extracts the
# runtime files (qpdf.exe, qpdf30.dll, VC runtime DLLs) into <repo>\qpdf\ (git-ignored).
#   powershell -File scripts\fetch-qpdf.ps1                  download from the qpdf GitHub release
#   powershell -File scripts\fetch-qpdf.ps1 -FromZip <zip>   use an already downloaded zip (no network)
# Idempotent: does nothing when <repo>\qpdf already holds exactly these files from this zip.
param([string]$FromZip)
$ErrorActionPreference = "Stop"

$Version = "12.4.3"
$Sha256 = "ca71e0cf021ba87613d791ac4c5ce735c10b6e21aee3ed1dae40a87f48cb7e30"
$Url = "https://github.com/qpdf/qpdf/releases/download/v$Version/qpdf-$Version-msvc64.zip"
# Trimmed set: the static imports of qpdf.exe and qpdf30.dll (docs\research\06-validate-shell.md, 5.1).
$Files = "qpdf.exe", "qpdf30.dll", "msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"

$dest = Join-Path (Split-Path -Parent $PSScriptRoot) "qpdf"
$stamp = Join-Path $dest "SOURCE.txt"
$want = "qpdf-$Version-msvc64.zip sha256=$Sha256"

function Assert-Hash([string]$path) {
  $got = (Get-FileHash -Algorithm SHA256 $path).Hash.ToLower()
  if ($got -ne $Sha256) { throw "SHA-256 mismatch for ${path}: got $got, want $Sha256" }
}

# A supplied zip is always verified, even when nothing needs extracting.
if ($FromZip) { Assert-Hash (Resolve-Path $FromZip).Path }

$missing = @($Files | Where-Object { -not (Test-Path (Join-Path $dest $_)) })
if ($missing.Count -eq 0 -and (Test-Path $stamp) -and ((Get-Content $stamp -Raw).Trim() -eq $want)) {
  Write-Host "qpdf $Version already present in $dest"
  exit 0
}

$tmp = $null
if ($FromZip) {
  $zip = (Resolve-Path $FromZip).Path
} else {
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("qpdf-" + [Guid]::NewGuid().ToString("N") + ".zip")
  $zip = $tmp
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $ProgressPreference = "SilentlyContinue"
  Write-Host "downloading $Url"
  Invoke-WebRequest -Uri $Url -OutFile $zip -UseBasicParsing
}

try {
  Assert-Hash $zip

  New-Item -ItemType Directory -Force $dest | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [IO.Compression.ZipFile]::OpenRead($zip)
  try {
    foreach ($f in $Files) {
      $name = "qpdf-$Version-msvc64/bin/$f"
      $entry = $archive.Entries | Where-Object { $_.FullName -eq $name }
      if (-not $entry) { throw "$name not found in $zip" }
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $dest $f), $true)
    }
  } finally {
    $archive.Dispose()
  }
  Set-Content -Path $stamp -Value $want -Encoding ascii
} finally {
  if ($tmp -and (Test-Path $tmp)) { Remove-Item -Force $tmp }
}
Write-Host "qpdf $Version extracted to $dest"
