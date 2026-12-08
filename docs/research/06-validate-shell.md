# validate-shell — Wails + Go + vanilla TypeScript shell

Scope: targeted validation of the fixed baseline shell (Wails + Go + vanilla TS, qpdf as a side-car exe). Not a survey.

- Skeleton (buildable, with README of exact commands): `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\validate-shell\pdftoolkit`
- Tools: `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\validate-shell\tools` (`bench/`, `observe.ps1`, `netmatrix.ps1`, `netlog-summary.mjs`, `relaunch.ps1`, `mismatch.ps1`, `qpdfmods.ps1`, `peimports/`)
- Raw outputs: `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\validate-shell\out`
- Machine: Windows 11 Pro 26300, Ryzen 3 3200G (4 cores), 32 GB, WebView2 runtime 158.0.4370.61, Go 1.27.3, Node 24.20. **Other agents were benchmarking at the same time; total CPU was between 45 % and 100 % during my runs.** Timings are therefore pessimistic; I give median / min / max and say which load each series ran under.

Tags: [MEASURED] = run here, command given; [PRIMARY-SOURCE] = read in the source/README named; [UNVERIFIED] = not tested.

---

## 1. Wails version

| Claim | Evidence |
|---|---|
| v2 latest is **v2.17.1**; v3 is **GA** (v3.1.0 is the newest tagged release, nightlies are 3.2.0) | [PRIMARY-SOURCE] `go list -m -versions github.com/wailsapp/wails/v2` / `.../v3`; v3 module README line 3: "Wails v3.0.0 is the stable release for desktop applications on Windows, macOS and Linux" (`%USERPROFILE%\go\pkg\mod\github.com\wailsapp\wails\v3@v3.1.0\README.md`) |
| v2.17.1 builds here with `CGO_ENABLED=0`, no gcc | [MEASURED] `wails build -clean -ldflags "-s -w" -webview2 error` -> `build\bin\pdftoolkit.exe`, 34–80 s under load |
| `wails doctor` passes | [MEASURED] "SUCCESS Your system is ready for Wails development!"; WebView2 158.0.4370.61, Node 24.20.0, npm 11.4.1; upx and nsis "Available" = not installed |
| CLI installed with go install | [MEASURED] `go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1` -> `%USERPROFILE%\go\bin\wails.exe` |
| v3.1.0 also builds here without cgo | [MEASURED] `wails3 build` of the untouched vanilla-ts template -> 11.25 MB exe (`validate-shell\v3build.log`). **Built only: not run, not measured.** The size is not comparable with the v2 figure (the template embeds no pdf.js) |

**Recommendation: v2.17.1.** Every number in this report is from v2.17.1 and it meets the requirements. The one thing v2 lacks is an option for extra WebView2 browser arguments (section 6); that costs a 3-file overlay. v3 has that option built in (`application.Options.Windows.AdditionalBrowserArgs`, [PRIMARY-SOURCE] `v3@v3.1.0\pkg\application\application_options.go:309`), so moving to v3 would delete the overlay but would mean re-doing the skeleton and all measurements on a release that went GA six weeks ago. **This is a decision for the human** (see end).

---

## 2. Skeleton

[MEASURED] App created with `wails init -n pdftoolkit -t vanilla-ts`, then reduced to:

- 3 tabs (Merge / Compress / Orientation), a drop zone, a file list, a thumbnail grid (`frontend/index.html`, `frontend/src/main.ts`).
- Go bindings (`app.go`): `OpenPDFs()` (native multi-select dialog), `AddPaths([]string)` (runs `qpdf --show-npages` per file via `internal/qpdf`), and an AssetServer fallback handler `GET /pdf/<id>` with Range support.
- File bytes are only served by id: Go registers paths and hands out ids (`f1`, `f2`, ...); `/pdf/<id>` serves only registered ids ([MEASURED] `app_test.go`: `/pdf/../app.go`, unknown ids and absolute paths all return 404). **Limit:** `AddPaths([]string)` is itself a bound method (drops arrive in JS and are passed to Go), so script running in the webview could register any readable `*.pdf` path and then read it by id. The id scheme narrows the HTTP surface; it is not a sandbox against the app's own script. The protection against foreign script is the CSP (section 8).

---

## 3. Thumbnails: pdf.js inside WebView2

pdfjs-dist **6.5.438** (Apache-2.0). Worker, CMaps, standard fonts and wasm decoders are bundled into `frontend/dist` and served by the Wails asset server; no CDN.

- [MEASURED] `isEvalSupported` no longer exists in pdf.js 6.5: `grep -c isEvalSupported` = 0 in `pdf.mjs`, `pdf.worker.mjs` and both `.min.mjs`; a grep for `new Function` and `eval(` finds nothing in either (one false hit, `new FunctionBasedShading`). So there is nothing to switch off. [MEASURED] The app runs under a CSP **without** `'unsafe-eval'` (only `'wasm-unsafe-eval'` for the JPX/JBIG2/ICC decoders) with zero CSP violations reported (`securitypolicyviolation` listener, `cspViolations: []` in every bench report).
- Lazy rendering: one placeholder per page, `IntersectionObserver` (root margin 300 px), one render at a time, canvas -> JPEG blob URL (228 px wide), canvas released immediately (`frontend/src/pdf/thumbs.ts`).

### 3.1 How bytes get from disk to the webview (40 MB `big.pdf`, 200 pages)

[PRIMARY-SOURCE] Wails buffers **every** asset-server response completely in Go memory before handing it to WebView2 (`wails/v2@v2.17.1/pkg/assetserver/webview/responsewriter_windows.go`: `body *bytes.Buffer` ... `resp.PutByteContent(rw.body.Bytes())`). There is no streaming. A whole-file response of a 40 MB PDF therefore costs hundreds of MB.

[MEASURED] `tools\bench.exe ... PDFTK_DEV_BENCH=<mode>`, n=5 each, medians (earlier build, same code path; `out\bytes-big-*.txt`):

| Transport | doc open | 1st thumb | 24 thumbs | Go host peak working set | JS heap | requests |
|---|---|---|---|---|---|---|
| **Range transport** (`PDFDataRangeTransport`, 256 KB chunks, never an un-ranged GET) | 193 ms | **292 ms** | **1421 ms** | **50 MB** | 3.6 MB | 21, all ranged |
| pdf.js built-in `url` + range (first request is an un-ranged GET) | 771 ms | 877 ms | 2133 ms | 492 MB | 3.6 MB | 22, 21 ranged |
| `fetch()` whole file -> ArrayBuffer | 768 ms | 894 ms | 1467 ms | 490 MB | 3.4 MB | 1 |
| base64 over the Wails bridge | 3351 ms | 3447 ms | 4005 ms | **771 MB** | **195 MB** | 0 |

**Decision: custom Range transport over the AssetServer handler.** It is the fastest and the only one with flat memory. base64 over the bridge is 12x slower to first thumbnail and 15x the memory.

### 3.2 Final build, Range transport

[MEASURED] `tools\bench.exe -n 7 ... PDFTK_DEV_BENCH=transport` (`out\thumbs-*-transport.txt`, `out\thumbs-big-all.txt`), timer starts when the UI receives the file info (after `qpdf --show-npages` has returned) and includes opening the document in pdf.js; CPU 45–100 % busy from other agents:

| File | doc open | 1st thumbnail (median / min / max) | 24 thumbnails (median / min / max) | Go host peak WS | range requests |
|---|---|---|---|---|---|
| `big.pdf` 38.3 MB, 200 p (images) | 251 ms | **383 / 309 / 536 ms** | **1694 / 1311 / 2092 ms** | 50.4 MB | 21 |
| `text2000.pdf` 8.6 MB, 2000 p | 1269 ms | **1433 / 966 / 3140 ms** | **2153 / 1674 / 4113 ms** | 68.7 MB | 35 |
| `big.pdf`, all 200 thumbnails (n=5) | – | – | all 200: **7017 / 6481 / 14389 ms** | 50.4 MB | – |

2000 placeholders mount without a problem; only visible ones render.

### 3.3 Memory with thumbnails (whole process tree, private working set)

[MEASURED] `tools\observe.ps1 -Files <pdf> -Settle 20|40` (`out\mem-thumbs.txt`, `out\mem-thumbs-all.txt`):

| State | Sum private WS | of which renderer | n |
|---|---|---|---|
| idle, no file | 76–78 MB typical (57.5–86.8) | 13–15 MB | 20 |
| `big.pdf`, visible thumbnails only | 131 / 132 / 133 MB | 58–59 MB | 3 |
| `big.pdf`, all 200 thumbnails rendered | 194.5 / 195.4 / 200.3 MB | 116–121 MB | 3 |
| `text2000.pdf`, visible thumbnails only | 195 MB | 122 MB | 1 |

---

## 4. File intake

| Path | Result |
|---|---|
| Native open dialog, multi-select (`runtime.OpenMultipleFilesDialog`) | [MEASURED] `node e2e/dialog.mjs`: CDP clicks "Add PDFs...", the real `#32770` dialog titled "Select PDF files" appears, two file names are set with Win32 messages, the UI lists both with their **real absolute paths**. Output in `out\e2e-dialog.txt` |
| Drag-and-drop with real paths (`DragAndDrop.EnableFileDrop` + `runtime.OnFileDrop`) | [MEASURED] `node e2e/smoke.mjs` step 4: a drop injected with CDP `Input.dispatchDragEvent` (files: `a4-portrait.pdf`) arrives in `OnFileDrop` with the full path `D:\...\fx\a4-portrait.pdf`, Go runs qpdf, the UI shows "3 pages". This goes through WebView2's real drop pipeline and Wails' `postMessageWithAdditionalObjects`, but it is **not a mouse drag from Explorer** — that last step was not performed by a human |
| `DisableWebViewDrop` | [PRIMARY-SOURCE]/[MEASURED earlier in this spike] must stay `false`: `true` calls `AllowExternalDrag(false)` which also kills Wails' own file drop (`frontend.go:497`) |
| Dropping a URL/link instead of a file | [MEASURED] smoke step 5: page stays on `http://wails.localhost/` (no navigation) |

---

## 5. Production build: size, start-up, memory, CPU

### 5.1 Size

[MEASURED] `.\package.ps1 -QpdfBin ...` (`out\package.txt`):

| Item | Bytes | MB |
|---|---|---|
| `pdftoolkit.exe`, `-ldflags "-s -w" -webview2 error` | 14,447,104 | 14.4 |
| same with the default `-webview2 download` strategy (embeds the Microsoft bootstrapper) | 15,937,024 | 15.9 |
| of which embedded frontend (`frontend/dist`): pdf.js worker 1.27 MB, app+pdf.js 0.46 MB, CMaps 1.17 MB, standard fonts 0.77 MB, wasm 0.42 MB | 4,100,244 | 4.1 |
| `qpdf\` trimmed: `qpdf.exe` 19 KB, `qpdf30.dll` 7.42 MB, `msvcp140.dll` 652 KB, `vcruntime140.dll` 176 KB, `vcruntime140_1.dll` 51 KB | 8,314,432 | 8.3 |
| (full official `bin\`: 12 files) | 9,226,240 | 9.2 |
| **Portable folder total** | **22,761,536** | **22.8** |
| **`PDFToolkit.zip`** | **9,255,789** | **9.3** |

- upx: not installed (`wails doctor`), so the `-upx` variant was **not built**, per the brief. Not recommended anyway: the zip already compresses to 9.3 MB and packed Go GUI exes are a classic antivirus false positive [UNVERIFIED].
- CMaps + standard fonts (1.9 MB) could be dropped to save space, at the cost of wrong thumbnails for PDFs with non-embedded CJK or base-14 fonts. Keep.

**Which qpdf DLLs are required** — [MEASURED]:
- Static imports (`tools\peimports`): `qpdf.exe` -> `qpdf30.dll`, `MSVCP140.dll`, `VCRUNTIME140.dll`, `VCRUNTIME140_1.dll` + Windows API sets; `qpdf30.dll` -> the same three + `ADVAPI32`, `CRYPT32`, `USER32`, `KERNEL32`.
- No string reference to `msvcp140_1/_2/_atomic_wait/_codecvt_ids` or `concrt140` in `qpdf.exe`, `qpdf30.dll` or `msvcp140.dll` (`grep -a`), so those five DLLs and `fix-qdf.exe`, `zlib-flate.exe` are not needed.
- Loaded-module list of a running trimmed `qpdf.exe` (`tools\qpdfmods.ps1`): the three VC DLLs load **from the app's `qpdf\` folder**, everything else is a Windows system DLL.
- Limit: this PC also has the VC runtime in System32, so a missing-DLL failure cannot be provoked here. The evidence above (closed import set + app-local load) is why I am confident; it is not a test on a machine without the redistributable.

### 5.2 Cold start

Instrumentation (`tools\bench\main.go`, `devhooks.go`):
- `t0` = just before `CreateProcess`. **Window visible** = first moment `EnumWindows` finds a visible top-level window of the pid (polled every ~1 ms).
- In-app marks are taken relative to the kernel's process-creation time (`GetProcessTimes`) and offset-corrected to `t0`: Go `main()`, Wails `OnStartup` (WebView2 environment exists), `OnDomReady`, **UI ready** = frontend module ran, two `requestAnimationFrame`s passed, then a Go binding call returned.
- The app quits itself 300 ms after reporting; 700 ms pause between runs. "Warm" = WebView2 profile folder already exists (every launch except the very first). "Fresh" = new empty profile folder per run (first launch ever). The OS file cache was warm in all cases; a true after-reboot start was not measured.

[MEASURED] dev-tag build (same code and same WebView2 flags as production + the report hook), `out\startup-warm3.txt`, `out\startup-fresh3.txt`, `out\startup-prod.txt`:

| Series (CPU load from others) | n | spawn -> window visible (median / min / max) | spawn -> UI ready (median / min / max) |
|---|---|---|---|
| Warm profile (45–75 %) | 11 | **999 / 816 / 5968 ms** | **1137 / 927 / 6111 ms** |
| Fresh profile, first launch ever (45–75 %) | 8 | **4600 / 3788 / 5598 ms** | **4843 / 4078 / 5741 ms** |
| Production exe from the portable folder, run 0 fresh then warm (load rising to ~100 %) | 9 | 1987 / 775 / 4761 ms | not instrumented in production |
| Warm, interleaved A/B under ~100 % load: with the fixed flags | 8 | 8805 / 1895 / 58618 ms | 8982 / 2015 / 58926 ms |
| Warm, interleaved A/B under ~100 % load: without flags | 8 | 13350 / 3439 / 31249 ms | 13713 / 3572 / 31975 ms |

Breakdown of the warm median: Go `main()` at 44 ms, WebView2 environment ready at 664 ms, DOM ready 981 ms, UI ready 1137 ms. So ~0.6 s is WebView2 start-up, which no shell built on WebView2 avoids. The window is shown at DOM ready (no white flash, `BackgroundColour` set). On an idle machine expect ~0.8–1.0 s; the first launch ever takes ~4–5 s with no window on screen while WebView2 creates its profile.

The A/B rows give no evidence that the network flags slow start-up (the ranges overlap completely, so they do not show a speed-up either); they mainly show how badly this machine was contended at times.

### 5.3 Idle RAM, process count, CPU

[MEASURED] `tools\observe.ps1`, 10 s settle, then 10 s CPU window; tree = host + every `msedgewebview2.exe` whose command line names this run's user-data folder; memory = perf counter "Working Set - Private" (`out\netmatrix2.txt` 18 runs, `out\prod-observe.txt` 2 runs of the production exe):

| Metric | Value |
|---|---|
| Processes | **7** in all 20 runs: host + WebView2 browser, crashpad-handler, GPU, network service, storage service, renderer |
| Sum private working set | median **77.9 MB**, min 57.5, max 86.8 (n=18); production exe 77.4 and 75.5 MB |
| Per process (production exe) | host 6 MB, browser 23, GPU 24, renderer 14–15, network 5, storage 3, crashpad 1.5 |
| Sum working set (incl. shared pages) / commit | ~345 MB / ~197 MB |
| Idle CPU (10 s window) | production exe 0.00 % and 0.16 % of one core; warm dev runs 0.0–0.8 % in 8 of 9, one at 2.5 % |

---

## 6. Portable packaging, WebView2 data, network

### 6.1 Folder zip vs go:embed + extract

**Recommend the single-folder zip** (`PDFToolkit\pdftoolkit.exe` + `PDFToolkit\qpdf\*`), which is what `package.ps1` produces.

| | Folder + zip | go:embed qpdf, extract to `%LOCALAPPDATA%` on first run |
|---|---|---|
| Code | 0 lines (`qpdf.Locate`: `<exe dir>\qpdf\qpdf.exe`) | extraction, version/hash check, cleanup of old versions, error paths |
| Exe size | 14.4 MB | ~22.7 MB (qpdf's 8.3 MB is carried in the exe and a second time on disk) |
| First run | nothing | writes 5 binaries to disk, then executes them — the pattern antivirus heuristics look for [UNVERIFIED] |
| Benefit | – | "one file" |

For one PC and one user, "one file" is not worth the extra code and failure modes. Embedding was reasoned about, not prototyped.

### 6.2 WebView2 user-data folder

- [PRIMARY-SOURCE] Wails default is `%APPDATA%\<exe name>` (roaming) (`go-webview2 pkg/edge/chromium.go`, `Embed()`).
- [MEASURED] The skeleton sets `windows.Options.WebviewUserDataPath` to `%LOCALAPPDATA%\PDFToolkit\WebView2` (`main.go`, `os.UserCacheDir()`); confirmed by running the production exe with `LOCALAPPDATA` redirected: `...\PDFToolkit\WebView2\EBWebView` is created, 6.8 MB after a few runs. Dev builds use `PDFToolkit-dev` (reason in 6.5).
- The app folder itself stays read-only/portable; nothing is written next to the exe.

### 6.3 WebView2 runtime missing

[PRIMARY-SOURCE] `wails/v2@v2.17.1/internal/wv2installer/*.go`, selected by the `wails build -webview2` flag:
- default **`download`**: asks the user, then **downloads and runs Microsoft's bootstrapper** — unwanted for a local-only app.
- **`error`** (what `package.ps1` uses): shows a message box and exits with "WebView2 runtime not installed". Minimum runtime 94.0.992.31.

Not testable here (the runtime cannot be removed), hence primary source only. On Windows 11 the runtime is part of the OS, so this is a corner case.

### 6.4 Outbound connections

Two methods, both over the whole process tree:
1. `Get-NetTCPConnection` polled for 35–40 s from process start, filtered to the tree's pids. Limits: my loop achieved only ~0.5 Hz (17–22 samples in 40 s), so it misses short connections; UDP/QUIC remote addresses are not visible at all.
2. Chromium's own **net-log** (`--log-net-log`, dev build only): a complete record of every URL request and host lookup made by WebView2's network service. This is the reliable one. Method 1 caught the fresh-profile connection in only 1 of 3 runs; the net-log caught it in 3 of 3.

[MEASURED] `tools\netmatrix.ps1` -> `out\netmatrix2.txt`, `out\netlog\*.json`, `out\netlog-summary.txt`; 3 runs per cell, all 18 runs valid (7 live processes at start and end):

| WebView2 arguments | Profile | Foreign URLs in net-log | Host lookups besides the app | TCP remotes seen by polling |
|---|---|---|---|---|
| none (Wails default) | fresh x3 | **yes, 3/3**: 8x `https://config.edge.skype.com/config/v1/Edge/158.0.4370.61?...` (Edge experiment config; query carries a client id, OS version, install date) and 1x `https://ecs.nel.measure.office.net/api/report` | `config.edge.skype.com`, `wpad` | 150.171.22.17:443 in 1/3 |
| none | warm x3 | none | `wpad` | none |
| `--disable-background-networking --disable-component-update --disable-domain-reliability --no-pings` | fresh x3, warm x3 | **none** | `wpad` (proxy auto-detect, a LAN name lookup) | none |
| the four above **+ `--no-proxy-server`** (= what the skeleton ships) | fresh x3, warm x3 | **none** | **none** | none |

[MEASURED] Production exe from the portable folder (`out\prod-observe.txt`): the browser process command line contains exactly these five switches (plus Wails' own `--disable-features=msSmartScreenProtection`); 0 remote TCP connections, 0 listeners, 0 UDP endpoints in 35 s, fresh and warm.

What remains / limits:
- The app's own Go process makes no network calls (Wails v2 has no updater or telemetry; none was added). The only requests in the net-log are the 7 `http://wails.localhost/...` asset requests, which never leave the process (WebView2 `WebResourceRequested` interception).
- Observation windows were 40 s. A check that Chromium might schedule hours later was not observed; `--disable-background-networking` and `--disable-component-update` are the switches that turn those schedulers off.
- The net-log covers the network service, not `crashpad-handler` (which uploads only after a crash). Not provoked.
- The WebView2 **runtime itself is updated by Windows** (Edge Update service), independent of this app.
- For a hard guarantee, add an outbound Windows Firewall block rule for `pdftoolkit.exe` — [UNVERIFIED] whether a rule on the host exe also covers its `msedgewebview2.exe` children (it should not; they are a different image).

### 6.5 Why a 3-file overlay is needed on v2

[PRIMARY-SOURCE] Wails v2.17.1 exposes no option for extra browser arguments (`frontend.go:472-495` only adds `--disable-gpu` / `--disable-features=`), and go-webview2 blanks the environment variable before creating the environment (`go-webview2@v1.0.22/webviewloader/env_create.go:169`: `os.Setenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "")`). So neither the network switches nor `--remote-debugging-port` for e2e can be passed on stock v2.

Addition: `third_party/go-webview2` = unmodified copy of go-webview2 v1.0.22 (MIT) + one changed line in `pkg/edge/chromium.go` + three small files `pdftk_args*.go`, wired with one `replace` line in `go.mod`. [MEASURED] The stock CLI builds it (`wails build ...`); `diff -rq third_party/go-webview2 %USERPROFILE%\go\pkg\mod\github.com\wailsapp\go-webview2@v1.0.22` (re-run on the final tree) reports exactly: `chromium.go` differs (3 added lines: 2 comment, 1 code) and the three `pdftk_args*.go` files exist only in the overlay.

- Production build: the five switches are a compile-time constant; **no environment variable is read**. [MEASURED] production exe started with `PDFTK_WEBVIEW2_ARGS=--remote-debugging-port=9777` in its environment: no listener, switch absent from the command line.
- `-tags pdftk_dev` build: additionally honours `PDFTK_WEBVIEW2_ARGS`.

[MEASURED] Side effect worth knowing (`tools\mismatch.ps1`, `out\mismatch.txt`): a second instance that uses the **same profile folder with different browser arguments** fails to create its WebView2 and exits without a window. Same arguments are fine: two instances at once and five immediate close-reopen cycles all reached UI-ready (`tools\relaunch.ps1`, `out\relaunch.txt`); WebView2 child processes linger up to ~19 s after the app exits and do not block a relaunch. This is why dev builds get their own profile folder (`PDFToolkit-dev`) and e2e uses a throw-away profile under `frontend\e2e\.profile`.

---

## 7. Testability

All run against the final build; outputs in `out\unit-tests.txt`, `out\e2e-smoke.txt`, `out\e2e-dialog.txt`.

| Layer | Command | Result |
|---|---|---|
| Go against real qpdf | `PDFTK_QPDF=... PDFTK_FIXTURES=... go test -count=1 . ./internal/...` | [MEASURED] PASS: `TestNPages` (3 / 200 / 2000 pages), `TestEncryptedNeedsPassword` (-> `qpdf.ErrPassword`), `TestMissingFile`, `TestServePDFRange` (206 + exact bytes, 404 for unregistered ids and traversal) |
| Frontend logic | `npx vitest run` (Vitest 5.1.2, node environment) | [MEASURED] 3 passed in 0.5 s: page-order model incl. collapsing an order into qpdf `--pages` ranges (`src/lib/order.ts`) |
| Type check | `npx tsc --noEmit` | [MEASURED] ok |
| End to end, real exe | `node e2e/smoke.mjs build\bin\pdftoolkit-dev.exe <fixtures>` | [MEASURED] exit 0, see below |
| Native dialog | `node e2e/dialog.mjs ...` | [MEASURED] ok, two real paths returned |

`e2e/smoke.mjs` (playwright-core 1.65.2, **no browser download**: `chromium.connectOverCDP` to the app's own WebView2 started with `--remote-debugging-port`):

```
ok  file listed: big.pdf - 200 pages - 38.3 MB
ok  tab click -> title: Compress PDF
ok  thumbnails: 13 rendered of 200 placeholders (lazy)
ok  drop delivered real path: D:\...\fx\a4-portrait.pdf | a4-portrait.pdf - 3 pages - 0.0 MB
ok  dropping a URL does not navigate: http://wails.localhost/
info fetch() to a foreign origin: blocked (CSP connect-src 'self')
info window.open(foreign): extra pages = 1
info location.href = foreign -> http://127.0.0.1:26801/ | title: FOREIGN
```

Injecting files in e2e, three ways, all proven above:
1. `PDFTK_DEV_FILES=a.pdf;b.pdf` (dev build): the frontend calls `AddPaths` at start. Simplest; use for most tests.
2. CDP `Input.dispatchDragEvent` with `files: [...]`: exercises the real drop path.
3. Win32 messages to the native dialog (`dialog.mjs`): exercises the real dialog. Slowest and most brittle; keep to one test.

`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` itself does **not** work with Wails v2 (section 6.5); the dev build's `PDFTK_WEBVIEW2_ARGS` replaces it.

---

## 8. Hardening

| Item | State |
|---|---|
| CSP | [MEASURED] injected into the production `index.html` by a 6-line Vite plugin (`frontend/vite.config.ts`): `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'`. Zero violations with pdf.js; `fetch()` to another origin is blocked |
| No inline script/style | [MEASURED] build passes under the CSP above (no `'unsafe-inline'`) |
| Devtools off in production | [PRIMARY-SOURCE] `frontend.go:573` `PutAreDevToolsEnabled(f.devtoolsEnabled)`, false unless built with `-devtools`/`-debug`; default context menu off (`EnableDefaultContextMenu: false`). [MEASURED] production exe opens no debugging port even when the env var asks for it |
| Dev hooks | [MEASURED] `devhooks.go` (env-driven file injection, report file, base64 read, profile/qpdf overrides) is compiled only with `-tags pdftk_dev`; production gets inert stubs with the same binding surface (`devhooks_prod.go`) |
| File access from the webview | bytes only via `/pdf/<id>` for ids Go issued (but `AddPaths` accepts any `*.pdf` path from the app's own script, see section 2); GET/HEAD only; `Cache-Control: no-store`; no `Last-Modified` so no 304 ([PRIMARY-SOURCE] Wails turns a 304 into an error, `responsewriter_windows.go:69-72`) |
| qpdf spawn | `CREATE_NO_WINDOW` (no console flash), arguments passed as an argv array (no shell), exit code 3 treated as success-with-warnings |
| Remote navigation | **Not blocked by the shell.** [MEASURED] script can still do `location.href = <other origin>` and `window.open(...)` (opens a second WebView2 window). CSP cannot stop navigations, and Wails v2 offers no navigation filter; go-webview2 exposes `NavigationStarting`/`NewWindowRequested` only as raw vtable slots. Mitigated rather than blocked (decision 2 at the end): no remote or PDF-supplied script ever runs (CSP `script-src 'self'`), thumbnails are rendered to canvas with `AnnotationMode.DISABLE` (no clickable PDF links), and the UI has no `<a href>`. Binding calls are accepted only from the start origin unless `options.BindingsAllowedOrigins` adds more ([PRIMARY-SOURCE] `frontend.go:110` `originvalidator.NewOriginValidator(startURL, BindingsAllowedOrigins)`; not exercised). Rule for the build phase: never render PDF text/annotation layers or any HTML derived from a PDF |
| Zoom / pinch | disabled (`IsZoomControlEnabled: false`, `DisablePinchZoom: true`) |

---

## VERDICT

**Baseline passes with one minimal addition.**

Wails v2.17.1 + Go (no cgo) + vanilla TypeScript + qpdf side-car meets the shell requirements measured here, with one hardening item not enforced (below): ~1.0 s warm start to a visible window (0.8 s best case), ~78 MB idle private memory across 7 processes, 0 % idle CPU, 22.8 MB portable folder (9.3 MB zipped), first thumbnail of a 40 MB / 200-page PDF in ~0.4 s with 50 MB host memory, real paths from both the native dialog and drag-and-drop, and all three test layers working.

The addition: a **3-file overlay of go-webview2** (one changed line + three ~10-line files, pure Go) so WebView2 browser arguments can be set. It is needed for two things stock v2 cannot do: zero outbound traffic on first launch, and Playwright e2e. No alternative stack was evaluated because nothing failed.

**Not enforced: "no remote navigation".** The brief lists it; I measured that script inside the app can still navigate the window to another origin and open a second window, and Wails v2 has no switch for it. It is mitigated (no foreign script can run, no PDF-derived links are rendered, CSP blocks `fetch`), not blocked. Blocking it properly means adding COM event plumbing to the overlay (`NavigationStarting` / `NewWindowRequested`; not prototyped, size unknown) or whatever Wails v3 offers ([UNVERIFIED]). Whether the mitigation is enough is the second decision for the human.

[MEASURED] The skeleton also builds from a clean copy by following its README (copy without `node_modules`, `frontend\dist`, `frontend\public`, `build\bin`; `npm install`; both `wails build` commands; `go test`): same exe sizes, tests pass (`validate-shell\freshcheck`).

Nothing in this spike touches compression or orientation; those verdicts are in the other reports.

## IMPLEMENTATION NOTES

Start from `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\validate-shell\pdftoolkit` (copy without `node_modules`, `build\bin`, `dist`, `frontend\dist`). Its `README.md` has the exact build, test and package commands.

1. **Build flags**: `wails build -clean -ldflags "-s -w" -webview2 error` (production), add `-tags pdftk_dev -o pdftoolkit-dev.exe` for the e2e build. `CGO_ENABLED=0`. `package.ps1 -QpdfBin <qpdf bin>` produces `dist\PDFToolkit\` and the zip.
2. **PDF bytes** (`frontend/src/pdf/thumbs.ts`): keep `FileRangeTransport` + `getDocument({ range, rangeChunkSize: 262144, disableAutoFetch: true, disableStream: true })`. Never `fetch()` a whole PDF or pass base64 through a binding. Server side is `App.ServeHTTP` in `app.go` (`http.ServeContent` with zero modtime) registered as `AssetServer.Handler`.
3. **Thumbnails**: `ThumbGrid` in the same file (IntersectionObserver, serial queue, JPEG blob URLs, `destroy()` revokes URLs and destroys the loading task). For merge with several files, create one pdf.js document per file id and key thumbnails by `(fileId, page)`; destroy documents not on screen if memory matters (a 2000-page document costs ~120 MB in the renderer).
4. **Page order -> qpdf**: `frontend/src/lib/order.ts` `toQpdfGroups()` already collapses an arbitrary page order into `--pages` range groups (tested). Send `[{fileId, range}]` to Go and map ids to paths there.
5. **File intake**: `OpenPDFs` and `AddPaths` in `app.go`; `OnFileDrop(cb, false)` in `main.ts`. Keep `DisableWebViewDrop: false`. qpdf's "invalid password" is mapped to `qpdf.ErrPassword` in `internal/qpdf/qpdf.go` — surface it as a per-file error.
6. **qpdf wrapper** (`internal/qpdf/qpdf.go`): `Runner.Run(ctx, args...)` already handles `CREATE_NO_WINDOW`, exit code 3, and cancellation via context. Add merge/rotate/compress functions here, each with a `go test` against fixtures. Spawn cost is ~75–115 ms per call (existing benchmark), so call `--show-npages` once per file, as now.
7. **WebView2 arguments**: `third_party/go-webview2/pkg/edge/pdftk_args.go` holds the production switches; `third_party/README.md` describes the overlay and how to re-apply it on an upgrade.
8. **Dev hooks**: everything test-only lives in `devhooks.go` behind `pdftk_dev`; add new test hooks there and a stub in `devhooks_prod.go`.
9. **e2e**: copy the connect/teardown scaffold from `frontend/e2e/smoke.mjs` (random port, temp profile, `taskkill /T` in `finally`).
10. **CSP**: `frontend/vite.config.ts`. If a feature needs a new source type, widen that one directive only.
11. **Long operations** (not prototyped): merge of 4 files to 49.5 MB took ~8.9 s in the existing qpdf benchmark, so run qpdf in a goroutine and report progress with `runtime.EventsEmit`; bindings already run off the UI thread.

## RISKS

| Risk | Likelihood / impact | Mitigation |
|---|---|---|
| Overlay must be re-applied when go-webview2 / Wails v2 is upgraded | low / low — one line + 3 files, documented | pin versions (done in `go.mod`); or move to Wails v3 where it is an option |
| Wails v2 is the previous major line now that v3 is GA; fixes may slow down | medium / low for a single-PC personal app | pinned and working; WebView2 itself is updated by Windows |
| First launch ever takes ~4–5 s with no window (WebView2 profile creation) | certain, once | accept; or show the window before the WebView2 is ready (`StartHidden` is the opposite; would need testing) |
| Start-up numbers were taken on a contended machine | – | medians are pessimistic; minima (0.78–0.93 s) are closer to an idle machine. Re-run `tools\bench.exe` on the idle PC during the test phase |
| A second instance with different WebView2 arguments on the same profile exits silently | only dev vs production side by side | separate dev profile folder (done) |
| Remote navigation is not blocked at shell level | low (no untrusted script or links are ever rendered) | keep the "canvas only, no PDF text/annotation layer" rule; revisit if the UI ever shows PDF-derived HTML |
| Outbound traffic was observed for 40 s windows only; crash reporter and long-interval Chromium jobs not exercised | low | the two scheduler switches are set; optional outbound firewall rule for a hard guarantee |
| Trimmed VC runtime set not proven on a machine without the redistributable | low — imports are closed and load app-locally | the app is for this one PC, which also has the runtime in System32 |
| Real mouse drag from Explorer and after-reboot cold start were not exercised by a human | low | 1-minute manual check in the test phase |
| pdf.js 6.5 is a large dependency (1.7 MB JS + 2.4 MB data) used only for thumbnails | accepted | alternative would be a Go-side renderer, which does not exist without cgo |

### Decisions for the human

1. **Wails v2.17.1 (validated here, needs the small overlay) or Wails v3.1.0 (GA since late October, built here but otherwise unvalidated, no overlay needed)?** My recommendation is v2.17.1 for time-to-delivery: the skeleton, tests and all numbers already exist on it.
2. **Remote navigation: accept the mitigation, or spend extra work to block it in the overlay?** My recommendation is to accept it for a local single-user tool that never renders remote or PDF-supplied content, and keep the "canvas only" rule.

### Housekeeping

- Left in the scratch folder from earlier iterations and safe to delete: `validate-shell\ud`, `validate-shell\ud2` (WebView2 test profiles), `validate-shell\portable` (superseded by `pdftoolkit\dist`), `validate-shell\v3smoke` (v3 build check). A bulk `rm -rf` of the profile folders was refused by the tool's safety check, so I left them.
- `validate-shell\freshcheck` is the clean-copy build check; also safe to delete.
- Written outside the scratchpad: Go/npm module caches; `%USERPROFILE%\go\bin\wails.exe` and `wails3.exe` (CLI installs via `go install`); and eight throw-away WebView2 profiles `D:\ClaudeCode\temp\pdftk-e2e-*` that earlier e2e runs created in the temp folder. I deleted those eight folders and changed the e2e scripts to keep their profile in `frontend\e2e\.profile` and remove it afterwards. The project repo was not touched.
