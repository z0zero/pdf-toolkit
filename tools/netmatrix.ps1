# Network / memory / CPU matrix: WebView2 flag sets x (fresh profile, warm profile) x 3 runs.
# Every run records a Chromium net-log (complete list of URLs / DNS lookups of the network service).
param([string[]]$Only = @("none", "fixed", "noproxy"))
$S = Split-Path -Parent $PSScriptRoot
$env:PDFTK_QPDF = "$S\..\qpdf-native\qpdf-12.4.3-msvc64\bin\qpdf.exe"
$stamp = Get-Date -Format HHmmss
$variants = [ordered]@{
  none    = @{ NoFixed = $true;  Args = "" }
  fixed   = @{ NoFixed = $false; Args = "" }
  noproxy = @{ NoFixed = $false; Args = "--no-proxy-server" }
}
foreach ($k in $Only) {
  $v = $variants[$k]
  foreach ($phase in "fresh", "warm") {
    foreach ($run in 1..3) {
      $ud = if ($phase -eq "fresh") { "$S\ud2\nm$stamp-$k-$run" } else { "$S\ud2\nm$stamp-$k-1" }
      "=== variant=$k phase=$phase run=$run"
      & "$PSScriptRoot\observe.ps1" -Exe "$S\pdftoolkit\build\bin\pdftoolkit-dev.exe" -UserData $ud -BrowserArgs $v.Args -NoFixed:$v.NoFixed `
        -Settle 10 -CpuSeconds 10 -NetSeconds 40 -NetLog "$S\out\netlog\$k-$phase-$run.json" | Select-String "RESULT|IDLE|TCP|UDP|LISTEN|WARNING|waited"
    }
  }
}
