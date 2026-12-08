# PDF Toolkit

A lightweight, local-only PDF tool for personal use on Windows 11 with three tools: **Merge** (page-level reorder), **Compress** (Light / Balanced / Strong) and **Rotate** (lossless). Everything runs offline; no file leaves the machine.

Stack: Wails v2.17.1, Go (no cgo), vanilla TypeScript, pdf.js for thumbnails and the bundled qpdf 12.4.3 command line tool. Plan, architecture and acceptance criteria: [docs/PLAN.md](docs/PLAN.md). Evidence: [docs/research](docs/research/).

Status: M1 (foundation). The window, file intake and thumbnails work; the three tools arrive in M2/M3.

## Prerequisites

- Windows 11 (WebView2 runtime is part of the OS)
- Go 1.26 or newer, Node 24 with npm
- Wails CLI: `go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1`
- Python 3.14 (only for generating test fixtures)

No C compiler is needed: every build uses `CGO_ENABLED=0`.

## Setup

```powershell
cd frontend; npm ci; cd ..
powershell -File scripts\fetch-qpdf.ps1      # official qpdf zip, SHA-256 verified -> qpdf\
powershell -File scripts\gen-fixtures.ps1    # test PDFs -> testdata\fixtures\ (about 2 minutes)
```

`fetch-qpdf.ps1 -FromZip <zip>` uses an already downloaded zip (same hash check). `gen-fixtures.ps1 -Python <python.exe>` uses an existing interpreter that has `testdata\gen\requirements.txt` installed instead of creating `.venv`; `-Large` adds a 50 MB scan and a 2000-page file. `qpdf\`, `testdata\fixtures\`, `.venv\` and build output are git-ignored.

## Build and run

```powershell
$env:CGO_ENABLED = "0"
wails build -clean -ldflags "-s -w" -webview2 error    # -> build\bin\pdftoolkit.exe
wails dev -tags pdftk_dev                              # live-reload development
```

The production exe looks for qpdf only in `<exe folder>\qpdf\qpdf.exe` and reads no environment variables; `scripts\package.ps1` assembles that layout. Builds with `-tags pdftk_dev` (and the tests) use `PDFTK_QPDF` if set, else `<repo>\qpdf\qpdf.exe`.

## Test

```powershell
powershell -File scripts\check.ps1    # gofmt, go vet, go test, tsc --noEmit, vitest
```

Needs `frontend\dist` (`npm run build` in `frontend`, or any `wails build`). Tests that need qpdf or fixtures skip with a message when those are missing. Fixtures are found through `PDFTK_FIXTURES`, default `testdata\fixtures`. CI (`.github\workflows\ci.yml`) runs the same script on `windows-latest`.

End-to-end tests against the real app (local only, not in CI; needs qpdf and the fixtures):

```powershell
wails build -ldflags "-s -w" -webview2 error -tags pdftk_dev -o pdftoolkit-dev.exe
cd frontend; npm run e2e     # app.mjs (flows), acceptance.mjs (PLAN section 5 incl. axe), dialog.mjs (native dialog)
npm run perf                 # UI timings against the PLAN targets; run on an idle machine
```

No-network check for a full run (TCP table polling plus the Chromium net-log):

```powershell
$env:PDFTK_NETLOG = "$env:TEMP\pdftk-netlog"
powershell -File tools\netwatch.ps1 -Command "node e2e/app.mjs" -WorkDir frontend
node tools\netlog-summary.mjs $env:PDFTK_NETLOG
```

## Package

```powershell
powershell -File scripts\package.ps1    # -> dist\PDFToolkit\ and dist\PDFToolkit.zip
```

## Layout

| Path | Content |
|---|---|
| `main.go`, `app.go`, `devhooks*.go` | Wails window, bound methods, `/pdf/<id>` Range handler; dev/e2e hooks behind `-tags pdftk_dev` |
| `internal/qpdf` | qpdf runner; `internal/testenv` locates qpdf and fixtures for tests |
| `frontend/` | vanilla TypeScript UI, Vitest tests, e2e scripts |
| `scripts/` | `fetch-qpdf`, `gen-fixtures`, `check`, `package` |
| `testdata/gen` | fixture generators (Python and Node; see `scripts\gen-fixtures.ps1`) |
| `tools/` | measurement helpers for the M4 performance and no-network checks (`bench`, `observe.ps1`, `netlog-summary.mjs`) |
| `third_party/go-webview2` | go-webview2 v1.0.22 plus a 3-file overlay ([third_party/README.md](third_party/README.md)) |

Third-party licences: [LICENSE-THIRD-PARTY.md](LICENSE-THIRD-PARTY.md).
