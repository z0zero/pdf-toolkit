# observe.ps1: start the app with its own WebView2 user-data folder, let it settle, then report
# for the WHOLE process tree:
#   tree = the host process + every msedgewebview2.exe whose command line names this run's
#          user-data folder (robust: does not depend on the parent chain) + children by parent chain.
#   - process count, private working set (perf counter "Working Set - Private"), working set, commit
#   - idle CPU over -CpuSeconds (sum of user+kernel time deltas / wall)
#   - remote TCP endpoints seen while polling Get-NetTCPConnection (~1 Hz) for -NetSeconds, from t=0
#     (polling starts right after spawn so start-up connections are not missed), TCP listeners,
#     and UDP endpoints owned by the tree (Get-NetUDPEndpoint has no remote address).
# Limits: ~1 Hz polling can miss a connection that lives < 1 s; UDP/QUIC remotes are not visible.
#         Use -NetLog (Chromium --log-net-log, dev build only) for a complete record.
# Needs a dev build (-tags pdftk_dev) for -UserData / -BrowserArgs / -NoFixed / -Files.
param(
  [Parameter(Mandatory)] [string]$Exe,
  [Parameter(Mandatory)] [string]$UserData,
  [string]$BrowserArgs = "",
  [switch]$NoFixed,
  [string]$Files = "",
  [string]$NetLog = "",
  [int]$Settle = 10,
  [int]$CpuSeconds = 10,
  [int]$NetSeconds = 30,
  [int]$MinProcs = 5
)
$ErrorActionPreference = "Stop"
$udKey = [regex]::Escape($UserData.TrimEnd('\'))

function Get-Tree([int]$RootPid) {
  $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine
  $ids = New-Object System.Collections.Generic.HashSet[int]
  if ($all | Where-Object { $_.ProcessId -eq $RootPid }) { [void]$ids.Add($RootPid) }
  foreach ($p in $all) { if ($p.Name -like "msedgewebview2*" -and $p.CommandLine -match $udKey) { [void]$ids.Add([int]$p.ProcessId) } }
  do {
    $added = $false
    foreach ($p in $all) {
      if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId) -and $p.Name -notlike "conhost*") {
        [void]$ids.Add([int]$p.ProcessId); $added = $true
      }
    }
  } while ($added)
  $all | Where-Object { $ids.Contains([int]$_.ProcessId) }
}
function Get-CpuTotal($procs) {
  $t = 0.0
  foreach ($p in $procs) { try { $t += (Get-Process -Id $p.ProcessId -ErrorAction Stop).TotalProcessorTime.TotalMilliseconds } catch {} }
  $t
}

# wait until no WebView2 process from an earlier run still uses this user-data folder
$wsw = [Diagnostics.Stopwatch]::StartNew()
for ($i = 0; $i -lt 450; $i++) {
  $old = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -Property CommandLine | Where-Object { $_.CommandLine -match $udKey })
  if ($old.Count -eq 0) { break }
  Start-Sleep -Milliseconds 200
}
"waited {0:N1} s for earlier WebView2 processes on this user-data folder to exit" -f $wsw.Elapsed.TotalSeconds
if ($old.Count -gt 0) { "WARNING: $($old.Count) stale msedgewebview2 still on this user-data folder" }

$env:PDFTK_USERDATA = $UserData
$a = $BrowserArgs
if ($NetLog) { if (Test-Path $NetLog) { Remove-Item $NetLog -Force }; $a = "$a --log-net-log=`"$NetLog`" --net-log-capture-mode=IncludeSensitive" }
$env:PDFTK_WEBVIEW2_ARGS = $a.Trim()
$env:PDFTK_WEBVIEW2_NOFIXED = $(if ($NoFixed) { "1" } else { "" })
$env:PDFTK_DEV_FILES = $Files
$app = Start-Process -FilePath $Exe -PassThru

$seen = @{}; $listen = @{}; $samples = 0
$tree = @(); $rows = @(); $cpuLine = ""
$sw = [Diagnostics.Stopwatch]::StartNew()
$measured = $false
while ($sw.Elapsed.TotalSeconds -lt [math]::Max($NetSeconds, $Settle + $CpuSeconds + 1)) {
  $ids = @((Get-Tree $app.Id).ProcessId)
  foreach ($c in (Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess })) {
    if ($c.State -eq "Listen") { $listen["$($c.LocalAddress):$($c.LocalPort)"] = 1; continue }
    if ($c.RemoteAddress -in "0.0.0.0", "::") { continue } # bound, not connected
    $seen["$($c.RemoteAddress):$($c.RemotePort) pid=$($c.OwningProcess)"] = 1
  }
  $samples++
  if (-not $measured -and $sw.Elapsed.TotalSeconds -ge $Settle) {
    $measured = $true
    $tree = @(Get-Tree $app.Id)
    $perf = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess, WorkingSetPrivate, WorkingSet, PrivateBytes
    $rows = foreach ($p in $tree) {
      $c = $perf | Where-Object { $_.IDProcess -eq $p.ProcessId } | Select-Object -First 1
      $type = "host"
      if ($p.Name -like "msedgewebview2*") {
        if ($p.CommandLine -match "--type=([a-z\-]+)") { $type = $Matches[1] } else { $type = "browser" }
        if ($p.CommandLine -match "--utility-sub-type=([A-Za-z\._]+)") { $type += ":" + $Matches[1] }
      }
      [pscustomobject]@{ Pid = $p.ProcessId; Name = $p.Name; Type = $type
        PrivateWS_MB = [math]::Round($c.WorkingSetPrivate / 1MB, 1); WS_MB = [math]::Round($c.WorkingSet / 1MB, 1)
        PrivateBytes_MB = [math]::Round($c.PrivateBytes / 1MB, 1) }
    }
    if ($CpuSeconds -gt 0) {
      $c0 = Get-CpuTotal $tree; $csw = [Diagnostics.Stopwatch]::StartNew()
      Start-Sleep -Seconds $CpuSeconds
      $c1 = Get-CpuTotal $tree
      $cpuLine = "IDLE CPU: {0:N0} ms CPU in {1:N1} s wall = {2:N3} % of one core ({3} logical cores)" -f ($c1 - $c0), $csw.Elapsed.TotalSeconds, (($c1 - $c0) / $csw.Elapsed.TotalMilliseconds * 100), [Environment]::ProcessorCount
    }
    continue
  }
  Start-Sleep -Milliseconds 700
}
$ids = @((Get-Tree $app.Id).ProcessId)
$udp = @(Get-NetUDPEndpoint -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess } | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort) pid=$($_.OwningProcess)" })

$rows | Format-Table -AutoSize | Out-String -Width 200 | Write-Output
$valid = ($rows.Count -ge $MinProcs) -and ($ids.Count -ge $MinProcs)
"RESULT valid={0} procs={1} privateWS_MB={2:N1} WS_MB={3:N1} commit_MB={4:N1} aliveAtEnd={5} tcpRemote={6} listeners={7} udp={8} samples={9}" -f `
  $valid, $rows.Count, ($rows | Measure-Object PrivateWS_MB -Sum).Sum, ($rows | Measure-Object WS_MB -Sum).Sum, ($rows | Measure-Object PrivateBytes_MB -Sum).Sum, $ids.Count, $seen.Count, $listen.Count, $udp.Count, $samples
if ($cpuLine) { $cpuLine }
$seen.Keys | Sort-Object | ForEach-Object { "  TCP  $_" }
$listen.Keys | Sort-Object | ForEach-Object { "  LISTEN  $_" }
$udp | ForEach-Object { "  UDP  $_" }

# graceful close first (lets WebView2 flush the net-log), then force
try { [void]$app.CloseMainWindow() } catch {}
if (-not $app.WaitForExit(5000)) { cmd /c "taskkill /F /T /PID $($app.Id) >nul 2>&1" }
exit 0
