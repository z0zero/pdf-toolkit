# Third-party software

PDF Toolkit ships with, or links against, the following components. Each remains under its own licence.

| Component | Version | Licence | How it is used | Source |
|---|---|---|---|---|
| qpdf | 12.4.3 | Apache-2.0 | Unmodified official Windows binaries (`qpdf.exe`, `qpdf30.dll`) run as a separate process; fetched by `scripts\fetch-qpdf.ps1`, not stored in this repository | https://github.com/qpdf/qpdf |
| pdf.js (`pdfjs-dist`) | 6.5.438 | Apache-2.0 | Bundled into the frontend for page thumbnails | https://github.com/mozilla/pdf.js |
| Wails | 2.17.1 | MIT | Application framework, compiled into the exe | https://github.com/wailsapp/wails |
| go-webview2 | 1.0.22 | MIT | WebView2 binding, vendored in `third_party/go-webview2` with a small overlay (`third_party/README.md`); its licence text is `third_party/go-webview2/LICENSE` | https://github.com/wailsapp/go-webview2 |

Notes:

- The qpdf release zip also contains the Microsoft Visual C++ runtime DLLs (`msvcp140.dll`, `vcruntime140.dll`, `vcruntime140_1.dll`), which are copied next to `qpdf.exe` and are covered by Microsoft's redistribution terms for the Visual C++ runtime.
- Wails pulls in further Go modules (see `go.mod`), and pdf.js bundles CMaps, standard fonts and wasm decoders that carry their own notices inside `pdfjs-dist`. `scripts\package.ps1` copies the licence texts of qpdf, pdf.js (including CMaps, fonts and wasm decoders), Go and every Go module compiled into the exe into the `licenses` folder of the portable package.
- The packages in `testdata/gen/package.json` and `testdata/gen/requirements.txt` are used only to generate test fixtures and are not part of the app.
