# PDF Toolkit — shell skeleton (Wails v2.17.1 + Go + vanilla TypeScript + qpdf)

Validated spike skeleton. Local-only: no CDN, no telemetry, no update check.
All commands are run from this folder in PowerShell unless noted. No gcc/cgo needed.

## Prerequisites

| tool | version used | note |
|---|---|---|
| Go | 1.27.3 | `CGO_ENABLED=0` works (Wails v2 on Windows is pure Go) |
| Node / npm | 24.20 / 11.4 | |
| Wails CLI | v2.17.1 | `go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1`, then `wails doctor` |
| WebView2 runtime | 158 | part of Windows 11 |
| qpdf | 12.4.3 msvc64 | official zip, `bin\` folder |

## Layout

```
main.go               Wails options (window, asset server, drag-and-drop, WebView2 user-data folder)
app.go                bound methods: OpenPDFs (native multi-select dialog), AddPaths; GET /pdf/<id> with Range
devhooks.go           dev/test hooks, compiled only with -tags pdftk_dev
devhooks_prod.go      production stubs (no env is read)
internal/qpdf/        qpdf.exe wrapper (no Wails import) + go tests
third_party/go-webview2/   3-file overlay for WebView2 browser arguments (see third_party/README.md)
frontend/src/main.ts       UI wiring (3 tabs, drop zone, file list)
frontend/src/pdf/thumbs.ts pdf.js: Range transport + lazy thumbnail grid (IntersectionObserver)
frontend/src/lib/order.ts  pure page-order model -> qpdf --pages groups (+ Vitest)
frontend/scripts/copy-pdfjs.mjs  copies pdf.js cmaps/fonts/wasm into public/ (served locally)
frontend/vite.config.ts    CSP injected into the production index.html
frontend/e2e/*.mjs         Playwright-over-CDP tests against the real exe
package.ps1                build + portable folder + zip
```

## Build

```powershell
$env:CGO_ENABLED = "0"
cd frontend; npm install; cd ..

# production exe -> build\bin\pdftoolkit.exe
wails build -clean -ldflags "-s -w" -webview2 error

# dev/e2e exe (honours PDFTK_* env, see devhooks.go) -> build\bin\pdftoolkit-dev.exe
wails build -ldflags "-s -w" -tags pdftk_dev -o pdftoolkit-dev.exe

# portable folder + zip -> dist\PDFToolkit\, dist\PDFToolkit.zip
.\package.ps1 -QpdfBin <path>\qpdf-12.4.3-msvc64\bin
```

Live development: `wails dev -tags pdftk_dev` with `$env:PDFTK_QPDF = "<path>\qpdf.exe"`.

The production exe looks for `qpdf\qpdf.exe` next to itself (see `internal/qpdf.Locate`).

## Tests

```powershell
# Go: handler unit test + qpdf integration tests (frontend\dist must exist: run a build once)
$env:PDFTK_QPDF = "<path>\qpdf-12.4.3-msvc64\bin\qpdf.exe"
$env:PDFTK_FIXTURES = "<path>\spike-orient-merge\fx"
go test -count=1 . ./internal/...

# frontend unit tests
cd frontend; npx vitest run

# end-to-end against the real app (dev build; no browser download, attaches to WebView2 over CDP)
node e2e/smoke.mjs  ..\build\bin\pdftoolkit-dev.exe $env:PDFTK_FIXTURES
node e2e/dialog.mjs ..\build\bin\pdftoolkit-dev.exe $env:PDFTK_FIXTURES
```

## Dev-build environment variables (ignored by the production build)

| variable | effect |
|---|---|
| `PDFTK_QPDF` | qpdf.exe to use instead of `<exe dir>\qpdf\qpdf.exe` |
| `PDFTK_USERDATA` | WebView2 user-data folder (default `%LOCALAPPDATA%\PDFToolkit\WebView2`) |
| `PDFTK_WEBVIEW2_ARGS` | extra WebView2 arguments, e.g. `--remote-debugging-port=9333` |
| `PDFTK_WEBVIEW2_NOFIXED` | leave out the fixed production switches (A/B measurements) |
| `PDFTK_DEV_FILES` | `;`-separated PDF paths added at start (e2e replacement for dialog/drop) |
| `PDFTK_DEV_REPORT`, `PDFTK_DEV_BENCH`, `PDFTK_DEV_QUIT_MS` | benchmark hooks, see `devhooks.go` and `..\tools\bench` |

## Rules the build phase should keep

- PDF bytes reach pdf.js only through `GET /pdf/<id>` **with a Range header** (`FileRangeTransport`).
  Wails buffers each response fully in Go memory; an un-ranged GET of a 40 MB file costs ~490 MB peak.
- File bytes are served by id only (`/pdf/<id>`), never by path. Note `AddPaths` is a bound method:
  the app's own script can register any `*.pdf` path. Keep the CSP strict so no other script runs.
- Render PDFs to canvas only (no pdf.js text/annotation layer, no PDF-derived HTML): the shell does
  not block navigation to other origins.
- `DragAndDrop.DisableWebViewDrop` must stay `false` (true also disables Wails' own file drop).
- qpdf is spawned with `CREATE_NO_WINDOW`; exit code 3 = success with warnings.
