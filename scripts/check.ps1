# Runs every quality gate: gofmt, go vet, go test, TypeScript strict type-check, Vitest.
#   powershell -File scripts\check.ps1
# Needs frontend\node_modules (npm ci) and frontend\dist (npm run build; main.go embeds it).
# Tests that need qpdf or the generated fixtures skip with a message when those are absent
# (scripts\fetch-qpdf.ps1, scripts\gen-fixtures.ps1).
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$env:CGO_ENABLED = "0"

function Invoke-Gate([string]$name, [scriptblock]$run) {
  Write-Host "== $name"
  & $run
  if ($LASTEXITCODE -ne 0) { throw "$name failed (exit code $LASTEXITCODE)" }
}

Push-Location $root
try {
  # gofmt: our own packages only (third_party\go-webview2 is an unmodified upstream copy).
  $goFiles = @(Get-ChildItem -File -Filter *.go $root) + @(Get-ChildItem -Recurse -File -Filter *.go (Join-Path $root "internal"), (Join-Path $root "tools"))
  Write-Host "== gofmt ($($goFiles.Count) files)"
  $unformatted = @(gofmt -l $goFiles.FullName)
  if ($LASTEXITCODE -ne 0) { throw "gofmt failed" }
  if ($unformatted.Count -gt 0) { throw "gofmt: needs formatting: $($unformatted -join ', ')" }

  # Both build variants: production and the dev/e2e build (-tags pdftk_dev).
  Invoke-Gate "go vet" { go vet ./... }
  Invoke-Gate "go vet -tags pdftk_dev" { go vet -tags pdftk_dev ./... }
  Invoke-Gate "go test" { go test -count=1 -v ./... }

  Set-Location (Join-Path $root "frontend")
  Invoke-Gate "tsc --noEmit" { npm.cmd run --silent typecheck }
  Invoke-Gate "vitest" { npm.cmd run --silent test }
} finally {
  Pop-Location
}
Write-Host "== all checks passed"
