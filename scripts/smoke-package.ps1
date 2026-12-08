# Smoke test of the PACKAGED production app: one operation per tool, driven like a user would,
# with no test hooks. Buttons inside the window are pressed through Windows UI Automation (the
# same interface a screen reader uses); the native Open / Save dialogs are answered by
# frontend\e2e\filedialog.ps1. Outputs are checked with the package's own qpdf.
#
#   powershell -File scripts\smoke-package.ps1 [-Dir <folder with pdftoolkit.exe>] [-Zip <PDFToolkit.zip>]
#
# -Zip extracts the archive to a new temp folder first and tests that copy.
param(
  [string]$Dir = "",
  [string]$Zip = "",
  [string]$Fixtures = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Fixtures) { $Fixtures = Join-Path $root "testdata\fixtures" }
$work = Join-Path ([IO.Path]::GetTempPath()) ("pdftk-smoke-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Force $work | Out-Null
if ($Zip) {
  Expand-Archive -Path $Zip -DestinationPath (Join-Path $work "app")
  $Dir = (Get-ChildItem -Recurse -Filter pdftoolkit.exe (Join-Path $work "app") | Select-Object -First 1).DirectoryName
  "extracted $Zip -> $Dir"
} elseif (-not $Dir) { $Dir = Join-Path $root "dist\PDFToolkit" }
$exe = Join-Path $Dir "pdftoolkit.exe"
$qpdf = Join-Path $Dir "qpdf\qpdf.exe"
if (-not (Test-Path $exe) -or -not (Test-Path $qpdf)) { throw "pdftoolkit.exe or qpdf\qpdf.exe missing in $Dir" }
$out = Join-Path $work "out"
New-Item -ItemType Directory -Force $out | Out-Null

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$AE = [Windows.Automation.AutomationElement]
$dots = [string][char]0x2026   # the ellipsis used in button labels (kept out of this ASCII file)
$sw = [Diagnostics.Stopwatch]::StartNew()
$app = Start-Process -FilePath $exe -PassThru
try {
  for ($i = 0; $i -lt 150 -and $app.MainWindowHandle -eq 0; $i++) { Start-Sleep -Milliseconds 100; $app.Refresh() }
  if ($app.MainWindowHandle -eq 0) { throw "the app window did not appear" }
  "window visible after {0:N1} s" -f $sw.Elapsed.TotalSeconds
  $win = $AE::FromHandle($app.MainWindowHandle)

  function Find([string]$Name, [int]$Seconds = 30) {
    $cond = New-Object Windows.Automation.PropertyCondition($AE::NameProperty, $Name)
    for ($t = 0; $t -lt $Seconds * 4; $t++) {
      $e = $win.FindFirst([Windows.Automation.TreeScope]::Descendants, $cond)
      if ($e -and $e.Current.IsEnabled) { return $e }
      Start-Sleep -Milliseconds 250
    }
    throw "control '$Name' not found or not enabled"
  }
  function Press([string]$Name) {
    $e = Find $Name
    $p = $null
    if ($e.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke() }
    elseif ($e.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select() }
    else { throw "control '$Name' cannot be pressed" }
  }
  # Presses a button that opens a native file dialog and answers the dialog.
  function PressAndAnswer([string]$Button, [string]$Title, [string]$Text) {
    $helper = Start-Process powershell -PassThru -WindowStyle Hidden -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
      "`"$root\frontend\e2e\filedialog.ps1`"", "-ProcessId", $app.Id, "-Title", "`"$Title`"", "-Text", "`"$($Text.Replace('"', '\"'))`"")
    Press $Button
    if (-not $helper.WaitForExit(40000)) { $helper.Kill(); throw "dialog '$Title' was not answered" }
    if ($helper.ExitCode -ne 0) { throw "dialog '$Title' did not appear" }
  }
  function WaitFile([string]$Path, [int]$Seconds = 60) {
    for ($t = 0; $t -lt $Seconds * 4; $t++) {
      if (Test-Path $Path) { & $qpdf --check $Path *> $null; if ($LASTEXITCODE -eq 0) { return } }
      Start-Sleep -Milliseconds 250
    }
    throw "$Path was not written (or qpdf --check failed)"
  }
  function Pages([string]$Path) { [int](& $qpdf --show-npages $Path) }

  $a4 = Join-Path $Fixtures "pages\a4-portrait.pdf"; $land = Join-Path $Fixtures "pages\landscape.pdf"
  $photos = Join-Path $Fixtures "compress\photos.pdf"
  $before = @($a4, $land, $photos | ForEach-Object { (Get-FileHash $_).Hash })

  # Merge: two files -> four pages
  PressAndAnswer "Choose files$dots" "Select PDF files" "`"$a4`" `"$land`""
  PressAndAnswer "Merge and save$dots" "Save PDF as" (Join-Path $out "merged.pdf")
  WaitFile (Join-Path $out "merged.pdf")
  if ((Pages (Join-Path $out "merged.pdf")) -ne 4) { throw "merge: expected 4 pages" }
  "ok  merge: 2 files -> 4 pages"

  # Compress: a photo PDF gets much smaller
  Press "Compress"
  PressAndAnswer "Choose files$dots" "Select PDF files" "`"$photos`""
  PressAndAnswer "Compress$dots" "Save PDF as" (Join-Path $out "small.pdf")
  WaitFile (Join-Path $out "small.pdf")
  $s0 = (Get-Item $photos).Length; $s1 = (Get-Item (Join-Path $out "small.pdf")).Length
  if ($s1 -gt $s0 / 2 -or (Pages (Join-Path $out "small.pdf")) -ne 6) { throw "compress: $s1 of $s0 bytes" }
  "ok  compress: {0:N1} MB -> {1:N2} MB" -f ($s0 / 1MB), ($s1 / 1MB)

  # Rotate: turn the single landscape page right
  Press "Rotate"
  PressAndAnswer "Choose a file$dots" "Select PDF files" "`"$land`""
  Press "All"
  Press ([string][char]0x27F3 + " Right")
  PressAndAnswer "Save as$dots" "Save PDF as" (Join-Path $out "rotated.pdf")
  WaitFile (Join-Path $out "rotated.pdf")
  $rot = (& $qpdf --json --json-key=pages (Join-Path $out "rotated.pdf") | Out-String)
  $objId = (($rot | ConvertFrom-Json).pages[0].object -split " ")[0..1] -join ","   # "5 0 R" -> "5,0"
  $dict = (& $qpdf "--show-object=$objId" (Join-Path $out "rotated.pdf") | Out-String)
  if ($dict -notmatch "/Rotate 90") { throw "rotate: page is not turned: $dict" }
  "ok  rotate: page turned right (/Rotate 90)"

  $after = @($a4, $land, $photos | ForEach-Object { (Get-FileHash $_).Hash })
  if (Compare-Object $before $after) { throw "an input file was modified" }
  "ok  inputs unchanged"
  "PACKAGE SMOKE TEST PASSED: $Dir"
} finally {
  if (-not $app.HasExited) { taskkill /F /T /PID $app.Id *> $null }
  Start-Sleep -Milliseconds 800
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
