# Generates the test fixtures into <repo>\testdata\fixtures (git-ignored; never downloaded):
#   compress\  text photos photos300 png scan mixed optimized edge   (gen_compress.mjs)
#              realphoto scanreal (gen_fixtures.py), cases (gen_cases.py),
#              a_reuse b_rotcrop c_variants d_screenshot (gen_break.py), scan50 with -Large
#   pages\     a4-portrait landscape mixed rot cropbox annots annots2 outlines inherited nocontents
#              shared big enc-* (gen_pages.mjs), pat strayq rotcrop (gen_orient_break.py),
#              text2000 with -Large
# Needs Node (npm), qpdf (scripts\fetch-qpdf.ps1) and Python with testdata\gen\requirements.txt.
#   powershell -File scripts\gen-fixtures.ps1                    creates/uses <repo>\.venv
#   powershell -File scripts\gen-fixtures.ps1 -Python <python>   uses an existing interpreter
#   -Large   also writes scan50.pdf (~50 MB) and text2000.pdf (2000 pages)
#   -Out     other output folder (point PDFTK_FIXTURES at it for the tests)
param(
  [string]$Python,
  [switch]$Large,
  [string]$Out
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$gen = Join-Path $root "testdata\gen"
if (-not $Out) { $Out = Join-Path $root "testdata\fixtures" }
$compress = Join-Path $Out "compress"
$pages = Join-Path $Out "pages"

function Invoke-Step([string]$exe, [string[]]$arguments) {
  Write-Host "> $(Split-Path -Leaf $exe) $($arguments -join ' ')"
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "$exe failed with exit code $LASTEXITCODE" }
}

$qpdf = $env:PDFTK_QPDF
if (-not $qpdf) { $qpdf = Join-Path $root "qpdf\qpdf.exe" }
if (-not (Test-Path $qpdf)) { throw "qpdf not found at $qpdf - run scripts\fetch-qpdf.ps1 first (or set PDFTK_QPDF)" }

if (-not $Python) {
  $Python = Join-Path $root ".venv\Scripts\python.exe"
  if (-not (Test-Path $Python)) {
    Invoke-Step "python" @("-m", "venv", (Join-Path $root ".venv"))
    Invoke-Step $Python @("-m", "pip", "install", "--disable-pip-version-check", "-q", "-r", (Join-Path $gen "requirements.txt"))
  }
}

if (-not (Test-Path (Join-Path $gen "node_modules"))) {
  Push-Location $gen
  try { Invoke-Step "npm.cmd" @("ci", "--no-audit", "--no-fund") } finally { Pop-Location }
}

$sw = [Diagnostics.Stopwatch]::StartNew()
Invoke-Step "node" @((Join-Path $gen "gen_compress.mjs"), $compress)
$pagesArgs = @((Join-Path $gen "gen_pages.mjs"), $pages, $qpdf)
if ($Large) { $pagesArgs += "--large" }
Invoke-Step "node" $pagesArgs
Invoke-Step $Python @((Join-Path $gen "gen_fixtures.py"), $compress)
Invoke-Step $Python @((Join-Path $gen "gen_cases.py"), $compress)
Invoke-Step $Python @((Join-Path $gen "gen_break.py"), $compress)
Invoke-Step $Python @((Join-Path $gen "gen_orient_break.py"), $pages)
if ($Large) { Invoke-Step $Python @((Join-Path $gen "gen_scan50.py"), $compress) }

# Every fixture must be readable by qpdf. Exit 3 = warnings (some fixtures are deliberately odd).
$failed = @()
$files = @(Get-ChildItem -Recurse -File -Filter *.pdf $Out | Sort-Object FullName)
foreach ($f in $files) {
  $checkArgs = @("--check")
  if ($f.Name -like "enc-user-*") { $checkArgs += "--password=user-pw" }
  $checkArgs += $f.FullName
  # stderr is left alone: redirecting it would turn qpdf's messages into terminating errors (PS 5.1).
  & $qpdf @checkArgs | Out-Null
  $rel = $f.FullName.Substring($Out.Length + 1)
  if ($LASTEXITCODE -eq 0) { $state = "ok" } elseif ($LASTEXITCODE -eq 3) { $state = "ok (qpdf warnings)" } else { $state = "FAILED (exit $LASTEXITCODE)"; $failed += $rel }
  Write-Host ("{0,12:N0}  {1,-36} qpdf --check: {2}" -f $f.Length, $rel, $state)
}
if ($failed.Count -gt 0) { throw "qpdf --check failed for: $($failed -join ', ')" }
Write-Host ("{0} fixtures in {1} ({2:N0} s)" -f $files.Count, $Out, $sw.Elapsed.TotalSeconds)
