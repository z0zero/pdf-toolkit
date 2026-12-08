# Product-risk probe: quick close->reopen and two simultaneous instances on the SAME user-data folder.
param([string]$Exe, [string]$UserData, [string]$Out)
$env:PDFTK_USERDATA = $UserData
function Start-App([string]$tag) {
  $rep = "$Out\relaunch-$tag.json"; if (Test-Path $rep) { Remove-Item $rep }
  $env:PDFTK_DEV_REPORT = $rep
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process $Exe -PassThru
  while (-not (Test-Path $rep) -and $sw.Elapsed.TotalSeconds -lt 40 -and -not $p.HasExited) { Start-Sleep -Milliseconds 50 }
  Write-Host ("{0}: uiReady={1} after {2:N0} ms, hostAlive={3}" -f $tag, (Test-Path $rep), $sw.ElapsedMilliseconds, (-not $p.HasExited))
  $p
}
function Stale { @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | ? { $_.CommandLine -match [regex]::Escape($UserData) }).Count }
$a = Start-App "A-first"
$b = Start-App "B-second-instance-while-A-open"
[void]$a.CloseMainWindow(); [void]$b.CloseMainWindow(); [void]$a.WaitForExit(5000); [void]$b.WaitForExit(5000)
"closed A and B gracefully; hosts exited: $($a.HasExited) $($b.HasExited); WebView2 processes still alive on the profile: $(Stale)"
foreach ($i in 1..5) {
  $c = Start-App "C$i-reopen-immediately"
  [void]$c.CloseMainWindow(); [void]$c.WaitForExit(5000)
  "  after close: host exited=$($c.HasExited), lingering WebView2=$(Stale)"
}
$sw = [Diagnostics.Stopwatch]::StartNew(); while ((Stale) -gt 0 -and $sw.Elapsed.TotalSeconds -lt 90) { Start-Sleep -Milliseconds 250 }
"lingering WebView2 processes gone after {0:N1} s (remaining {1})" -f $sw.Elapsed.TotalSeconds, (Stale)
