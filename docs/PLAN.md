# PDF Toolkit — Plan

Status: **awaiting owner approval** (2026-12-08). Evidence for every number here is in [docs/research](research/).

## 1. Scope and decisions

A lightweight, local-only PDF tool for personal use on one Windows 11 PC. Fully offline; no file leaves the machine. No hosting, no server, no installer, no auto-update.

| Decision | Choice | Decided by |
|---|---|---|
| Stack | Wails v2.17.1 + Go (no cgo) + vanilla TypeScript + qpdf 12.4.3 (bundled CLI) | Owner |
| Orientation feature | **Rotate only** (90° left/right, 180°), lossless via `/Rotate` | Owner |
| Compression levels | Light 200 dpi / q85, Balanced 150 dpi / q75 (default), Strong 110 dpi / q60 | Owner |
| UI language | English only | Owner |
| Toolchain | Existing only: no Rust, MSVC, .NET | Owner |
| Distribution | Portable folder + zip, unsigned, this PC only | Owner (scope) |
| Compression engine | qpdf for all PDF read/write + a stdlib-only Go image pass (downsample + JPEG re-encode) through qpdf JSON v2 | Validation: qpdf alone saves ~0% on scans and can enlarge files |
| Thumbnails | pdf.js in the webview, canvas only, lazy, HTTP Range from a local handler | Validation |

## 2. Requirements

### Merge
- Add PDFs by drag-and-drop or the Open dialog; the same file may be added more than once.
- Page-level thumbnail grid across all files; reorder by drag **and** by keyboard/buttons; remove pages; rotate individual pages.
- One qpdf run produces the output. Links and form fields are kept (colliding field names are renamed by qpdf). Bookmarks/outlines are **not** carried over.

### Compress
- One or more files; pick a level; each file is written as a new file. A batch asks once for an output folder and writes `<name>-compressed.pdf` (numeric suffix if that exists).
- Text and vector content is never rasterized. Images that are unsafe to re-encode (masks, CMYK, indexed, 1-bit, JPX/JBIG2/CCITT) are left untouched.
- The result is never larger than the input: when the gain would be under 2% no file is written and the UI reports the file as already small.
- Shows size before/after and percentage saved.

### Rotate
- One file; choose pages: all / portrait only / landscape only / selected pages (click thumbnails).
- Rotate left, right or 180°. Orientation detection respects existing `/Rotate` and CropBox.

### All tools
- Never overwrite an input. Output goes through a Save dialog with a suggested name (`<name>-merged.pdf`, `-compressed.pdf`, `-rotated.pdf`); written to a temp file and renamed on success.
- Encrypted input: prompt for the password per file; a wrong password is a clear error, never a corrupt output. Output is written unencrypted.
- Progress and Cancel for every operation; cancel kills qpdf and leaves no partial file.
- Damaged input that qpdf repairs: finish, and show a warning.
- Errors are shown inline in plain language with the file name.

### Non-functional targets (measured baseline in brackets)
| Metric | Target |
|---|---|
| Warm start to usable window | ≤ 1.5 s (1.0 s) |
| Idle RAM, whole process tree | ≤ 120 MB (78 MB) |
| Idle CPU | 0% |
| Portable folder | ≤ 30 MB (22.8 MB) |
| Rotate 200 pages / 40 MB | ≤ 2 s (0.8 s) |
| Compress 50 MB scan, Balanced | ≤ 15 s (3.8 s idle machine) |
| First thumbnail, 40 MB file | ≤ 1 s (0.4 s) |
| Outbound network connections | none |

Accessibility: full keyboard operation including page reordering, visible focus, labelled controls, status announcements, 4.5:1 text contrast, respects reduced motion and system light/dark.

## 3. Architecture

```
PDFToolkit\
  pdftoolkit.exe        Wails app (Go + embedded frontend)
  qpdf\                 qpdf.exe + qpdf30.dll + VC runtime DLLs
```

```
main.go, app.go            Wails window, bound methods, local /pdf/<id> Range handler, progress events
internal/qpdf              run qpdf (no window, context cancel, exit codes, password error, @argfile, temp+rename)
internal/pdfops            Inspect (page geometry), Merge, Rotate, page selection
internal/compress          image pass (placement → DPI → downsample → JPEG) + qpdf JSON v2 update
frontend/src               vanilla TS: one module per tool, shared file store, thumbnail grid, order model
third_party/go-webview2    3-file overlay to pass WebView2 arguments (no background network, e2e port)
```

- The frontend never sees file bytes except through pdf.js Range requests for thumbnails; all PDF work is done by Go + qpdf on file paths.
- Long work runs in goroutines; progress goes to the UI as Wails events; one operation at a time.
- Security posture for a local tool: strict CSP (`connect-src 'self'`, no remote sources), canvas-only rendering (no PDF text/annotation layer, so no PDF-supplied links or script), file names inserted as text only, devtools off in production, pinned dependency versions, qpdf fetched by a script that verifies the official SHA-256.

## 4. Roadmap

Each milestone is one GitHub issue and one pull request, reviewed by an independent agent before merge.

| # | Milestone | Done when |
|---|---|---|
| M1 | Project foundation: skeleton moved to repo root, qpdf fetch script, lint/test commands, CI | App builds and starts; `go test` and `vitest` pass in CI |
| M2 | Core PDF operations in Go: qpdf runner, inspect, merge, rotate, compress (reviewed prototype + reviewer fixes) | Go tests pass on generated fixtures incl. reviewer break-it cases |
| M3 | UI: app shell, file intake, thumbnail grid, three tool views, progress/cancel, errors | All requirements in section 2 work by hand |
| M4 | End-to-end tests, accessibility pass, performance run on idle machine, no-network check | Acceptance criteria below all pass |
| M5 | Portable package, README/user guide, tagged GitHub release with the zip | Zip extracted to a fresh folder runs and passes the smoke test |

## 5. Acceptance criteria

1. **Merge**: pages from ≥ 3 files in a custom interleaved order, with one page removed and one rotated, produce an output whose page count, order, sizes and extracted text match the expectation; `qpdf --check` is clean; links still work.
2. **Compress**: on the photo, scan and mixed fixtures each level yields a smaller file with identical extracted text and page geometry, `qpdf --check` clean, and image quality above the PSNR floor per level; on text-only and already-optimized files the output is never larger than the input; an image reused at two sizes keeps the larger resolution.
3. **Rotate**: each selection mode changes exactly the intended pages; text and links are intact; rotating four times returns the original orientation.
4. **Safety**: input files are byte-identical after every operation (including output path = input path attempts, which are refused); cancel leaves no partial or temp file; wrong/missing password gives a clear error and no output.
5. **Robustness**: zero-byte, non-PDF, truncated and 1000+-page inputs, non-ASCII and long paths, and a read-only output folder all give a clear message without a crash or hang.
6. **Performance**: all targets in section 2 met on this PC when idle.
7. **Privacy**: no non-loopback connection from the app's process tree during a full run of all three tools.
8. **Accessibility**: every action reachable by keyboard; automated axe scan has no serious or critical issues.
9. **Quality gates**: `go vet`, `go test`, TypeScript strict type-check, Vitest and the end-to-end suite all pass; an independent review of each pull request has no open blocking finding.
10. **Packaging**: the zip, extracted to a new folder, starts and completes one operation per tool.

## 6. Test strategy

| Layer | Tool | Covers |
|---|---|---|
| Go unit | `go test` | PNG/TIFF predictors, downsample, content-stream walk, DPI maths, page selection, merge argument building |
| Go integration | `go test` + real qpdf + generated fixtures | merge, rotate, compress outputs: check, page count, geometry, text, image dimensions |
| Frontend unit | Vitest | order model, selection parsing, formatting |
| End-to-end | Playwright attached to the real app over CDP (dev build) | the three flows, errors, cancel, keyboard reordering, axe |
| Manual | checklist | real drag from Explorer, cold start after reboot, a few of the owner's own PDFs |

Fixtures are generated by scripts (never downloaded) and are not committed.

## 7. Risks

| Risk | Mitigation |
|---|---|
| Go's JPEG encoder is less efficient than mozjpeg (scans ~40% larger at equal settings) | Accepted: still 75–88% saving on scans; no cgo available |
| Images used only inside annotations/patterns could be over-downsampled | Reviewer fix applied: such images get the conservative full-page bound; regression fixture |
| qpdf parses some very large documents slowly (2000 loose pages ≈ 8 s per call) | Progress + cancel; cache page info per file |
| Any rewrite invalidates digital signatures | Stated in the user guide |
| go-webview2 overlay must be re-applied on Wails upgrade | Versions pinned; overlay documented |
| Fixtures are synthetic | Manual check on the owner's own files before release |
| Windows CI minutes on a private repo are billed at a multiple | CI runs unit/integration only; end-to-end and packaging run locally |

## 8. Out of scope

Fit-to-page orientation change, split/extract, OCR, signing, encryption of outputs, installer, code signing, auto-update, multi-language UI, non-Windows platforms.
