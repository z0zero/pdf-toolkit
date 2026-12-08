# Lists the modules actually loaded by a running qpdf.exe (blocked on "@-" = read args from stdin)
# while it executes a real job afterwards is not possible, so this shows load-time + delay-load state.
param([string]$Qpdf)
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Qpdf; $psi.Arguments = "@-"; $psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.UseShellExecute = $false
$p = [System.Diagnostics.Process]::Start($psi)
Start-Sleep -Milliseconds 800
$p.Refresh()
$p.Modules | Sort-Object FileName | ForEach-Object { $_.FileName }
$p.StandardInput.WriteLine("--version"); $p.StandardInput.Close()
$p.StandardOutput.ReadToEnd().Split("`n")[0]
$p.WaitForExit(); "exit=$($p.ExitCode)"
