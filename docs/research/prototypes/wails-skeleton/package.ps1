# Builds the production exe and assembles the portable folder + zip:
#   dist\PDFToolkit\pdftoolkit.exe
#   dist\PDFToolkit\qpdf\{qpdf.exe, qpdf30.dll, msvcp140.dll, vcruntime140.dll, vcruntime140_1.dll}
# Usage: .\package.ps1 -QpdfBin <...\qpdf-12.4.3-msvc64\bin> [-SkipBuild]
param(
  [Parameter(Mandatory)] [string]$QpdfBin,
  [switch]$SkipBuild
)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$env:CGO_ENABLED = "0"
if (-not $SkipBuild) {
  # -webview2 error: if the WebView2 runtime is missing show a message box and exit;
  #                  never download/run the Microsoft bootstrapper (local-only app).
  wails build -clean -ldflags "-s -w" -webview2 error
  if ($LASTEXITCODE -ne 0) { throw "wails build failed" }
}
$out = Join-Path $PSScriptRoot "dist\PDFToolkit"
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force "$out\qpdf" | Out-Null
Copy-Item "build\bin\pdftoolkit.exe" $out
foreach ($f in "qpdf.exe", "qpdf30.dll", "msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll") {
  Copy-Item (Join-Path $QpdfBin $f) "$out\qpdf"
}
$zip = Join-Path $PSScriptRoot "dist\PDFToolkit.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path $out -DestinationPath $zip -CompressionLevel Optimal
Get-ChildItem -Recurse -File $out | ForEach-Object { "{0,12:N0}  {1}" -f $_.Length, $_.FullName.Substring($out.Length + 1) }
"{0,12:N0}  TOTAL folder" -f (Get-ChildItem -Recurse -File $out | Measure-Object Length -Sum).Sum
"{0,12:N0}  PDFToolkit.zip" -f (Get-Item $zip).Length
