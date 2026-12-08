# third_party/go-webview2 — overlay on github.com/wailsapp/go-webview2 v1.0.22 (MIT)

Why: Wails v2.17.1 has no option for extra WebView2 browser arguments and go-webview2 blanks
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` (`webviewloader/env_create.go`). We need arguments for
(a) switching off Chromium background networking in production and (b) `--remote-debugging-port`
for Playwright e2e tests in dev builds.

The overlay is an unmodified copy of the module plus:

| file | change |
|---|---|
| `pkg/edge/chromium.go` | 1 line in `Embed()`: `browserArgs = strings.TrimSpace(browserArgs + " " + pdftkExtraArgs())` |
| `pkg/edge/pdftk_args.go` | new: `pdftkFixedArgs` (production switches) |
| `pkg/edge/pdftk_args_prod.go` | new, `!pdftk_dev`: returns only the fixed switches (no env is read) |
| `pkg/edge/pdftk_args_dev.go` | new, `pdftk_dev`: fixed switches + `PDFTK_WEBVIEW2_ARGS` |

Removed: `webviewloader/{x86,x64,arm64}/WebView2Loader.dll` (no binaries in this repository). They are embedded only by the
legacy loader (`-tags native_webview2loader`, `webviewloader/native_module_*.go`), which this app does not use; the default
build uses the pure-Go loader.

Wired with `replace github.com/wailsapp/go-webview2 => ./third_party/go-webview2` in `go.mod`.

Updating: copy the new module version from `%USERPROFILE%\go\pkg\mod\github.com\wailsapp\go-webview2@<ver>`
over this folder, re-add the 3 `pdftk_args*.go` files and the one line in `chromium.go`
and delete the three `WebView2Loader.dll` files
(`diff -r third_party/go-webview2 <modcache copy>` must show only those differences).
Wails v3 has `application.Options.Windows.AdditionalBrowserArgs`; the overlay disappears if the app moves to v3.
