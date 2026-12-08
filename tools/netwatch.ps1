# netwatch.ps1: while another command runs (e.g. the end-to-end suite), poll the TCP table about
# twice a second and record every non-loopback remote endpoint owned by the app's processes:
#   - any process whose executable or command line contains -Match (default: this repo's path,
#     which covers pdftoolkit*.exe, the bundled qpdf.exe and the WebView2 processes started with
#     a user-data folder inside the repo), plus their children.
# Limit: polling can miss a connection that lives well under a second; pair it with the Chromium
# net-log (PDFTK_NETLOG, tools\netlog-summary.mjs), which is complete for the WebView2 side.
#
#   powershell -File tools\netwatch.ps1 -Command "npm run e2e" -WorkDir frontend
param(
  [Parameter(Mandatory)] [string]$Command,
  [string]$WorkDir = ".",
  [string]$Match = ""
)
$ErrorActionPreference = "Stop"
if (-not $Match) { $Match = Split-Path -Parent $PSScriptRoot } # not available in a param default on PowerShell 5.1
$key = [regex]::Escape($Match)
$job = Start-Process -FilePath "cmd.exe" -ArgumentList "/c", $Command -WorkingDirectory $WorkDir -PassThru -NoNewWindow
$null = $job.Handle # keeps ExitCode readable after the process has gone
$remote = @{}; $names = @{}; $samples = 0
while (-not $job.HasExited) {
  $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine, ExecutablePath
  $ids = New-Object System.Collections.Generic.HashSet[int]
  foreach ($p in $all) {
    if ($p.ProcessId -eq $PID -or $p.Name -in "node.exe", "cmd.exe", "powershell.exe", "conhost.exe") { continue } # the test driver itself
    if ("$($p.ExecutablePath) $($p.CommandLine)" -match $key) { [void]$ids.Add([int]$p.ProcessId); $names[$p.Name] = 1 }
  }
  do {
    $added = $false
    foreach ($p in $all) {
      if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId)) { [void]$ids.Add([int]$p.ProcessId); $names[$p.Name] = 1; $added = $true }
    }
  } while ($added)
  foreach ($c in (Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids.Contains([int]$_.OwningProcess) })) {
    if ($c.State -eq "Listen" -or $c.RemoteAddress -in "0.0.0.0", "::", "127.0.0.1", "::1") { continue }
    $remote["$($c.RemoteAddress):$($c.RemotePort) pid=$($c.OwningProcess)"] = 1
  }
  $samples++
  Start-Sleep -Milliseconds 400
}
"NETWATCH exit={0} samples={1} processes=[{2}] nonLoopbackRemotes={3}" -f $job.ExitCode, $samples, (($names.Keys | Sort-Object) -join ", "), $remote.Count
$remote.Keys | Sort-Object | ForEach-Object { "  $_" }
if ($remote.Count -gt 0 -or $job.ExitCode -ne 0) { exit 1 }
