# Probe: second instance on the same user-data folder but with DIFFERENT WebView2 browser arguments.
param([string]$Exe, [string]$UserData, [string]$Out)
$env:PDFTK_USERDATA = $UserData
$env:PDFTK_DEV_REPORT = "$Out\mm-a.json"; Remove-Item "$Out\mm-*.json" -ErrorAction SilentlyContinue
$a = Start-Process $Exe -PassThru
$sw = [Diagnostics.Stopwatch]::StartNew(); while (-not (Test-Path "$Out\mm-a.json") -and $sw.Elapsed.TotalSeconds -lt 40) { Start-Sleep -Milliseconds 100 }
"A (fixed args): uiReady=$(Test-Path "$Out\mm-a.json")"
$env:PDFTK_DEV_REPORT = "$Out\mm-b.json"; $env:PDFTK_WEBVIEW2_ARGS = "--remote-debugging-port=9555"
$b = Start-Process $Exe -PassThru
$sw.Restart(); while (-not (Test-Path "$Out\mm-b.json") -and $sw.Elapsed.TotalSeconds -lt 20 -and -not $b.HasExited) { Start-Sleep -Milliseconds 100 }
Add-Type -AssemblyName UIAutomationClient
$b.Refresh()
"B (different args, same profile): uiReady=$(Test-Path "$Out\mm-b.json") hostExited=$($b.HasExited) mainWindowTitle='$($b.MainWindowTitle)'"
$wins = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $b.Id)))
foreach ($w in $wins) { "  B window: class=$($w.Current.ClassName) name='$($w.Current.Name)'"; $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | % { if ($_.Current.Name) { "     text: $($_.Current.Name)" } } | Select-Object -First 6 }
cmd /c "taskkill /F /T /PID $($a.Id) >nul 2>&1"; cmd /c "taskkill /F /T /PID $($b.Id) >nul 2>&1"
