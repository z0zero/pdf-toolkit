# Builds the production exe and assembles the portable folder + zip (git-ignored):
#   dist\PDFToolkit\pdftoolkit.exe
#   dist\PDFToolkit\qpdf\{qpdf.exe, qpdf30.dll, msvcp140.dll, vcruntime140.dll, vcruntime140_1.dll}
#   dist\PDFToolkit\USER-GUIDE.txt
#   dist\PDFToolkit\licenses\...        licence texts of everything inside the package
#   dist\PDFToolkit.zip
# Usage: powershell -File scripts\package.ps1 [-SkipBuild]     (run scripts\fetch-qpdf.ps1 first)
param([switch]$SkipBuild)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$env:CGO_ENABLED = "0"
$qpdf = Join-Path $root "qpdf"
if (-not (Test-Path (Join-Path $qpdf "qpdf.exe"))) { throw "qpdf not found in $qpdf - run scripts\fetch-qpdf.ps1 first" }
if (-not $SkipBuild) {
  # -webview2 error: if the WebView2 runtime is missing show a message box and exit;
  #                  never download/run the Microsoft bootstrapper (local-only app).
  wails build -clean -ldflags "-s -w" -webview2 error
  if ($LASTEXITCODE -ne 0) { throw "wails build failed" }
}
$out = Join-Path $root "dist\PDFToolkit"
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force "$out\qpdf", "$out\licenses" | Out-Null
Copy-Item "build\bin\pdftoolkit.exe" $out
foreach ($f in "qpdf.exe", "qpdf30.dll", "msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll") {
  Copy-Item (Join-Path $qpdf $f) "$out\qpdf"
}
Copy-Item "docs\USER-GUIDE.md" "$out\USER-GUIDE.txt"

# ---- licence texts -------------------------------------------------------------
$lic = "$out\licenses"
Copy-Item "LICENSE-THIRD-PARTY.md" "$lic\README.txt"
$pdfjs = "frontend\node_modules\pdfjs-dist"
Copy-Item "$pdfjs\LICENSE" "$lic\pdfjs-Apache-2.0.txt"
Copy-Item "$pdfjs\LICENSE" "$lic\qpdf-Apache-2.0.txt"   # qpdf is under the same Apache License 2.0
Copy-Item "$pdfjs\cmaps\LICENSE" "$lic\pdfjs-cmaps.txt"
Copy-Item "$pdfjs\standard_fonts\LICENSE_FOXIT" "$lic\pdfjs-fonts-foxit.txt"
Copy-Item "$pdfjs\standard_fonts\LICENSE_LIBERATION" "$lic\pdfjs-fonts-liberation.txt"
Get-ChildItem "$pdfjs\wasm" -Filter "LICENSE*" | ForEach-Object { Copy-Item $_.FullName "$lic\pdfjs-wasm-$($_.Name).txt" }
Copy-Item (Join-Path (go env GOROOT) "LICENSE") "$lic\go.txt"
# every Go module compiled into the exe (read back from the exe itself)
$mods = go version -m "$out\pdftoolkit.exe" | ForEach-Object { if ($_ -match "^\s+dep\s+(\S+)\s+(\S+)") { $Matches[1] } }
foreach ($m in $mods) {
  $dir = go list -m -f "{{.Dir}}" $m
  $files = @(Get-ChildItem $dir -File | Where-Object { $_.Name -match "^(LICEN[SC]E|COPYING|NOTICE)" })
  if ($files.Count -eq 0) { throw "no licence file found for Go module $m in $dir" }
  foreach ($f in $files) { Copy-Item $f.FullName ("$lic\go-" + ($m -replace "[/~]", "_") + "-" + $f.BaseName + ".txt") }
}

$zip = Join-Path $root "dist\PDFToolkit.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path $out -DestinationPath $zip -CompressionLevel Optimal
Get-ChildItem -File $out, "$out\qpdf" | ForEach-Object { "{0,12:N0}  {1}" -f $_.Length, $_.FullName.Substring($out.Length + 1) }
"{0,12:N0}  licenses\ ({1} files)" -f (Get-ChildItem -File $lic | Measure-Object Length -Sum).Sum, (Get-ChildItem -File $lic).Count
"{0,12:N0}  TOTAL folder" -f (Get-ChildItem -Recurse -File $out | Measure-Object Length -Sum).Sum
"{0,12:N0}  PDFToolkit.zip" -f (Get-Item $zip).Length
