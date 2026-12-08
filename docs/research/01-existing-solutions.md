# Competitor research: PDF tools (merge / compress / orientation) — 2026-12-08

Tags: **[MEASURED]** = I ran the command or read the source at a pinned commit. **[PRIMARY-SOURCE]** = the vendor's own live page says so, read through a page summarizer (a vendor claim, not verified behaviour). **[UNVERIFIED]** = inference or secondary source.

Scratch work is in `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\competitors` (shallow clones of BentoPDF and PDFCraft, Stirling controller files, a pdf-lib experiment). The project repo was not touched.

## 1. Headline findings

- **Every open-source client-side toolkit that does real image recompression uses an AGPL engine.** Of the tools examined, the only permissive engine in use is Ghostscript-free structural work (pdf-lib, qpdf-wasm). BentoPDF uses its own AGPL "Hyper Compress" WASM; PDFCraft uses PyMuPDF on Pyodide plus coherentpdf; omni-tools uses Ghostscript WASM.
- **"Rotate" everywhere means setting `/Rotate`.** BentoPDF, PDFCraft, omni-tools and Stirling all just add a multiple of 90 to the page rotation. None of them labels anything "orientation".
- **True re-layout onto a new page shape exists, but as a separate "Fix Page Size" tool** in BentoPDF and PDFCraft (and "Adjust page scale" in Stirling, "Resize" in Sejda). It is built on pdf-lib `embedPage`/`drawPage`, which drops link annotations and, in BentoPDF's version, ignores an existing `/Rotate`.
- **All five commercial tools state server-side processing**, with deletion windows of 1–2 hours and free-tier caps.

## 2. Open-source projects (metadata)

All [MEASURED] via `gh api repos/OWNER/REPO --jq '{stargazers_count,pushed_at,archived,license}'` on 2026-12-08.

| Repo | Stars | Last push | Licence | Model |
|---|---|---|---|---|
| Stirling-Tools/Stirling-PDF | 98,350 | 2026-12-08 | MIT core + proprietary directories (LICENSE file) | Server (Java/PDFBox), Docker/desktop |
| alam00000/bentopdf | 16,637 | 2026-12-07 | AGPL-3.0, commercial licence $79 lifetime (README) | Client-side, Vite + vanilla TS |
| PDFCraftTool/pdfcraft | 9,951 | 2026-12-01 | AGPL-3.0 | Client-side, Next.js 15 + React 19 |
| iib0011/omni-tools | 10,863 | 2026-12-07 | MIT | Client-side general toolbox with PDF tools |
| alam00000/bentopdf-hyper-compress | 52 | 2026-12-01 | AGPL-3.0 | Compression engine |
| laurentmmeyer/ghostscript-pdf-compress.wasm | 108 | 2026-01-15 | AGPL-3.0 | Demo: Ghostscript WASM compress |
| krmanik/local-pdf-tools | 64 | 2025-08-17 | AGPL-3.0 | Ghostscript WASM |
| Hopding/pdf-lib | 8,716 | 2024-07-17 | MIT | Library every client-side tool relies on |
| cantoo-scribe/pdf-lib (fork) | 372 | 2026-11-18 | MIT | Maintained fork |
| LibPDF-js/core | 1,864 | 2026-12-07 | MIT | Newer TS PDF library |
| neslinesli93/qpdf-wasm | 40 | 2026-11-03 | ISC | qpdf WASM build |
| 1kvsn/pdflince, Er4nant/pdfoss | 0, 1 | 2026-10, 2026-08 | MIT | Negligible traction |

- Name collision: `storytold/pdfcraft` (22,736 stars, Rust, Apache-2.0) is an unrelated project.
- PDFCraft's README credits BentoPDF as a reference for its core logic (README lines 400–402) [MEASURED]. Its compress algorithm names ("Condense", "Photon") match BentoPDF's former ones (BentoPDF issue #882 refers to "Condense").

### npm engine facts [MEASURED: `npm view <pkg> version license time.modified dist.unpackedSize`]

| Package | Version | Licence | Last modified | Unpacked |
|---|---|---|---|---|
| pdf-lib | 1.17.1 | MIT | 2022-05-12 | 19.5 MB |
| @cantoo/pdf-lib | 2.11.1 | MIT | 2026-09-15 | 26.3 MB |
| @neslinesli93/qpdf-wasm | 0.3.1 | ISC | 2026-11-03 | 1.4 MB |
| pdfjs-dist | 6.5.438 | Apache-2.0 | 2026-11-01 | 37.6 MB |
| coherentpdf | 2.5.5 | AGPL-3.0-or-later | 2022-08-18 | 8.9 MB |
| mupdf | 1.28.6 | AGPL-3.0-or-later | 2026-11-09 | 14.3 MB |
| @bentopdf/pymupdf-wasm | 0.11.16 | AGPL-3.0-only | 2026-02-26 | 56.3 MB |
| @bentopdf/gs-wasm | 0.1.1 | AGPL-3.0-only | 2026-01-20 | 15.6 MB |
| hyper-compress-wasm | 1.2.2 | AGPL-3.0-only | 2026-11-16 | 8.7 MB |

## 3. How the open-source tools implement each feature

### 3.1 Compression

| Tool | Type | Engine | Presets and mapping | Source |
|---|---|---|---|---|
| BentoPDF v2.8.12 (commit `f1d685b`) | Image re-encode + downsample + font subset/merge + cleanup; optional page rasterization; target-size mode | `hyper-compress-wasm` 1.0.3 vendored tarball, AGPL-3.0-only, run in a Web Worker; `.wasm` is 7,398,555 bytes | UI: "Low (Best Quality)", "Medium (Recommended)", "High (Smallest Files)", "Lossless (No Quality Loss)", "Custom", plus target size in KB/MB. Low = quality 80 / 200 dpi; Medium = 50 / 150; High = 20 / 72 + remove alternates/standard fonts; Lossless = quality 100, no downsample | `src/js/utils/compress.ts`, `src/partials/compress-options.html`, `vendor/hyper-compress-wasm/…/lib/sdk/node/presets.js` [MEASURED] |
| PDFCraft (commit `599f9f9`) | Three user-selectable algorithms | PyMuPDF 1.26.3 on Pyodide + coherentpdf | Quality axis: "Low Quality", "Medium Balanced", "High Quality", "Maximum Quality (Lossless)" = JPEG 40/65/85/95 with pixel caps of 720/1200/2000/3000 px (`max_dpi*10`, not real DPI) | `src/lib/pdf/pymupdf-loader.ts` L991–1175, `src/lib/pdf/processors/compress.ts` [MEASURED] |
| — "condense" (default) | Re-encode embedded images to JPEG, then `garbage=4, deflate=True` | PyMuPDF | Skips images under 50 px, under 10 KB, or with alpha/SMask | same |
| — "photon" | **Rasterizes every page to a JPEG** (destroys text/links) | PyMuPDF `get_pixmap` → `insert_image` | Default 150 dpi; JPEG 60/75/85 | same |
| — "standard" | Structural via coherentpdf worker, then optional PyMuPDF image pass (skipped under 500 KB) | coherentpdf (`public/workers/compress.worker.js`) | — | same |
| omni-tools (commit `18e02ba`) | Full Ghostscript re-distill | Ghostscript WASM in a worker | low → `/printer`, medium → `/ebook`, high → `/screen`; `-sDEVICE=pdfwrite -dCompatibilityLevel=1.4` | `src/lib/ghostscript/background-worker.js` [MEASURED] |
| laurentmmeyer demo | Ghostscript re-distill | Ghostscript WASM | Fixed `/ebook` | `src/lib/background-worker.js` [MEASURED] |
| Stirling-PDF v3.5.0 (commit `963fd38`) | Server-side: own image optimizer, falling back to `qpdf` CLI | Java + qpdf | Levels 1–9. Image DPI 300 → 200/150/150/120/96/72 from level 4; JPEG quality 0.80 → 0.30. qpdf `--recompress-flate --compression-level`, `--optimize-images --jpeg-quality` 78→46 from level 5. "Auto" mode iterates toward a target size | `app/core/.../misc/CompressController.java` L244–404 [MEASURED] |

Caveats:
- Hyper Compress internals are opaque. "pdfium" appears only as a package keyword; I could not confirm the engine composition. [UNVERIFIED]
- Preset values are from the vendored 1.0.3; npm is at 1.2.2 and may differ.
- BentoPDF's README says the commercial licence covers Hyper Compress only inside BentoPDF's own tools; standalone use is a separate subscription from $99/year. [PRIMARY-SOURCE: README L119]
- PDFCraft ships a 64.6 MB `public/pymupdf-wasm` directory (sum of `git ls-tree -l`), which includes numpy, opencv and pandas wheels. That is repo payload, not what one compress run downloads. The PyMuPDF wheel alone is 17.2 MB and `pyodide.asm.wasm` is 8.6 MB. [MEASURED]
- omni-tools is MIT while invoking Ghostscript WASM. I did not locate the Ghostscript binary's licence notice in the repo. [UNVERIFIED]

### 3.2 Rotate / orientation

| Tool | "Rotate" does | Re-layout onto new page shape |
|---|---|---|
| BentoPDF | Multiples of 90: `copyPages` + `setRotation(current + delta)`. Other angles: `embedPage` + `drawPage` onto an enlarged bounding-box page. `src/js/utils/pdf-operations.ts` L77–121 | Separate "Fix Page Size" tool: target size (A4 etc. or custom), orientation portrait/landscape/auto, fit/fill, background colour. `embedPage` + uniform scale + centre. L561–650 |
| PDFCraft | Same pattern (`setRotation`, else `embedPage`). `src/lib/pdf/processors/rotate.ts` L160–188 | Separate "Fix Page Size": same approach, and it compensates for existing `/Rotate` (quarter-turn handling). `fix-page-size.ts` L163–214 |
| omni-tools | `page.setRotation(degrees(angle))` only | None found |
| Stirling-PDF | `page.setRotation(getRotation() + angle)`, angle must be a multiple of 90. `RotationController.java` L56–68 | Separate "scale pages" endpoint with page size + `LANDSCAPE` orientation parameter. `ScalePagesController.java` L69–82 |

All [MEASURED] by reading source at the pinned commits.

**Experiment [MEASURED]** — a replica of BentoPDF's fix-page-size algorithm (not BentoPDF's own build), pdf-lib 1.17.1, script `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\competitors\exp\t.mjs`. Input: one 595×842 page with `/Rotate 90` and one link annotation, target landscape A4, fit.

```
getSize (ignores /Rotate): 595 842 rotate= 90
embedded size: 595 842
out size: { width: 842, height: 595 } rotate= 0 Annots= [ ] scale= 0.707
setRotation approach: size { width: 595, height: 842 } Annots kept= true
```

- The re-layout path produced an 842×595 page with rotation reset to 0, content scaled to 0.707, and the link annotation gone.
- Inference, not rendered: a visually-landscape scan would come out as a shrunken portrait image centred on a landscape page, turned 90° from how the user saw it. [UNVERIFIED]
- Inference: PDFCraft's version also loses annotations, since it uses the same `embedPages` construction; not run. [UNVERIFIED]
- Related defects reported upstream: BentoPDF #464 (auto orientation only honoured the first page, fixed in v2.8.2); Stirling #8958 (flattening a landscape PDF yields a distorted portrait, open); BentoPDF #1013 (`/Rotate` dropped in booklet output, open).

### 3.3 Merge and page reordering

| Tool | Engine | Reorder UX |
|---|---|---|
| BentoPDF | coherentpdf (AGPL) in a worker, loaded from jsDelivr by default; preserves bookmarks; option to keep page labels and remove duplicate fonts | Two modes toggled by buttons: **File mode** (sortable file list) and **Page mode** (grid of page thumbnails, drag to reorder). SortableJS + pdf.js progressive thumbnail rendering. `src/js/logic/merge-pdf-page.ts` |
| PDFCraft | pdf-lib `copyPages`; adds one bookmark per source file through low-level objects | File-level drag only (native HTML5 drag events); page-level work is a separate Organize tool. `MergePDFTool.tsx` |
| Stirling | Server (PDFBox) | Not examined in source |

Merge issues on BentoPDF: links and TOC were lost until v1.9.0 moved off pdf-lib (#203); signatures are silently removed (#807, open); same-named files confused (#603); a Chrome-only JS error (#683). [MEASURED via `gh api search/issues`]

## 4. Commercial tools

All rows are vendor claims read on 2026-12-08 through a page summarizer. [PRIMARY-SOURCE]

| Tool | Processing and privacy claim | Compress presets | Merge UX | Rotate UX | Free limits |
|---|---|---|---|---|---|
| iLovePDF | Servers in the EEA; TLS 1.2+, AES-256 at rest; files deleted within 2 hours; ISO 27001 | "Extreme", "Recommended", "Less" compression | File-level drag reorder, sort by name, show/hide covers; page-level is a separate Organize tool | Left/Right buttons, hover arrows per file; filter All / Portrait / Landscape | Merge 25 files / 100 MB; Compress 2 files / 200 MB; Rotate 20 files / 100 MB. Premium 79,000 IDR/month or 490,000 IDR/year |
| Smallpdf | Cloud; TLS; deleted after one hour; GDPR, ISO 27001 | "Basic" free; "Moderate" and "Strong" are Pro | Rearrange, delete and rotate pages before merging | Per page or all, 90/180/270 | Support page: 2 conversions per day for free users. Prices not obtained |
| Adobe Acrobat online | Adobe servers; deleted unless signed in | High / Medium / Low | Not fetched | Select pages, rotate cw/ccw; 1,500 pages, 100 files, 500 pages per file, 100 MB | Compress up to 2 GB, "limited use" free. Page is inconsistent on whether sign-in is required |
| PDF24 Tools | Servers in Germany; deleted after one hour; states merge, compress and rotate run on its servers | No presets: DPI + image quality % + grayscale, plus about 14 advanced toggles | "Page mode" checkbox, drag reorder, bookmarks option | Click a page to rotate, then "Create PDF" | Claims no limits, no registration |
| Sejda | Server; deleted after 2 hours; desktop app for local processing | Image quality Medium/Good/Best (default JPEG 65%), resolution 72–720 ppi (default 72), grayscale, "Faster" mode | "Files view" and "Pages view"; sort A–Z/date; options for bookmarks, TOC, same page size, double-sided blank pages, form fields | — | 3 tasks/hour, 50 MB, 50 pages (homepage says 200 pages / 100 MB — the site contradicts itself) |

- Sejda "Resize PDF" offers page size presets and margins but the page mentions no orientation option. [PRIMARY-SOURCE]
- None of the five commercial pages describes a portrait↔landscape conversion that re-lays out content; Adobe frames rotation as the way to get portrait or landscape. [PRIMARY-SOURCE]
- pdf.zone returned HTTP 526, so it was not assessed.

## 5. User complaints

Evidence is strong for the open-source tools and for Smallpdf billing, thin for the rest. No Reddit thread was found.

- **Compression that does nothing:** PDFCraft #29 — 15.21 MB → 15.20 MB on a JPEG-derived PDF. [MEASURED: issue text]
- **Compression that corrupts:** PDFCraft #93 (open) — images broken or missing, icon backgrounds turned black at medium. [MEASURED]
- **Compression that strips navigation:** BentoPDF #882 — the old engine removed internal TOC links despite docs saying links survive; fixed by the Hyper engine. [MEASURED]
- **Batch mix-up:** PDFCraft #57 — file contents swapped when compressing several PDFs. [MEASURED: title only]
- **Confusing controls:** BentoPDF #673 (cannot get back to a preset from Custom); Stirling #4664 and #4442 (Auto vs level mode unclear, inconsistent across levels). [MEASURED: titles]
- **Smallpdf:** repeated reports of being charged an annual fee after a 7-day trial and difficulty cancelling (Trustpilot, Sikayetvar via search results); daily cap frustration on Capterra. [UNVERIFIED, secondary] https://ca.trustpilot.com/review/smallpdf.com
- **iLovePDF / Adobe / PDF24 / Sejda:** only vendor-competitor blog posts surfaced (upload-privacy and paywall themes). [UNVERIFIED]

## 6. Conclusions

### UX patterns worth adopting
- **Three or four named presets with a quality hint in the label**, one marked recommended (iLovePDF, BentoPDF). Put advanced controls behind a disclosure.
- **File mode / Page mode toggle in merge**, with lazy pdf.js thumbnails and drag reorder (BentoPDF, Sejda, PDF24). Add sort by name.
- **Rotate grid**: per-page thumbnails with rotate buttons, rotate-all, select odd/even, and iLovePDF's Portrait/Landscape filter.
- **"Files never leave your device" at the drop zone** (BentoPDF) and before/after size on the result.
- **Never return a file larger than the input** (Hyper's stated contract; Stirling compares sizes).
- **Heavy work in a Web Worker** with progress and cancel.

### Gaps we can win on
- **A first-class Orientation tool.** Competitors split this into Rotate (`/Rotate` only) and a separately named page-size tool. A single tool offering "rotate the view" versus "re-layout onto landscape/portrait with proportional fit" is not offered by any tool examined.
- **Correct re-layout**: honour existing `/Rotate`, CropBox, and carry annotations/links across. The pdf-lib `embedPage` route measurably drops links.
- **Permissive licence.** The two leading client-side toolkits are AGPL with AGPL engines; a non-AGPL stack is a differentiator but limits compression to what MIT/Apache/ISC engines can do.
- **Small payload.** Competitors ship 7–56 MB of WASM for compression; three focused tools can be far lighter.
- **No limits, no account**, versus Smallpdf's 2/day and iLovePDF's 2-file compress cap.
- **Honest compression reporting**: say when a file cannot be reduced instead of returning a near-identical file.

### Anti-patterns
- **Ambiguous preset axis**: BentoPDF's "Low" means least compression, PDFCraft's "Low" means lowest quality. Label the outcome, not the dial.
- **Exposing algorithm names** ("Condense", "Photon", "Standard") to end users.
- **Silent rasterization** as a compression mode — text, links and accessibility vanish.
- **Silently dropping signatures, links, bookmarks or page labels** on merge or compress.
- **Loading engines from a third-party CDN by default** (BentoPDF/jsDelivr) while claiming files stay local — it weakens the privacy story and offline use.
- **Paywalling the useful preset** (Smallpdf) and trial-to-annual billing.
- **Kitchen-sink scope** (90+ tools) leading to huge bundles.

## 7. Limitations
- Commercial-tool behaviour was read from marketing pages only; no files were uploaded and no network traces taken, so processing-model claims are the vendors' own.
- Not fetched: Adobe merge page, iLovePDF organize page, Smallpdf pricing, pdf.zone.
- Stirling's merge code and any client-side processing in its newer frontend were not examined.
- One GitHub issue comment (Stirling #8958, a bot) contained text addressed to AI agents asking to pipe a remote install script into a shell. I did not act on it.

## LOAD-BEARING CLAIMS

1. **Real image-recompressing engines in client-side OSS are all AGPL** (Hyper Compress, PyMuPDF/MuPDF, coherentpdf, Ghostscript); permissive options seen are pdf-lib (MIT), qpdf-wasm (ISC, structural + `--optimize-images`), pdf.js (Apache-2.0). [MEASURED: npm view + source] — This forces a choice between AGPL-grade compression and a permissive stack with a custom image pass.
2. **pdf-lib 1.17.1 was last published 2022-05-12 and the upstream repo last pushed 2024-07-17**, yet BentoPDF, PDFCraft and omni-tools all depend on it; `@cantoo/pdf-lib` 2.11.1 (2026-09-15) is the maintained fork. [MEASURED]
3. **Rotate = `/Rotate` metadata in every tool examined**; re-layout exists only as a separately named page-size tool. [MEASURED: source at pinned commits]
4. **pdf-lib `embedPage` re-layout drops link annotations and ignores `/Rotate` unless compensated** (replica experiment output above). [MEASURED] — An orientation feature that promises content integrity needs explicit handling for both.
5. **BentoPDF moved merge off pdf-lib to coherentpdf to keep links and TOC** (#203, v1.9.0), and still strips signatures (#807). [MEASURED: issues] — pdf-lib `copyPages` merge loses document-level structure unless handled.
6. **Compression payloads are large**: Hyper `.wasm` 7.4 MB; PyMuPDF wheel 17.2 MB + Pyodide 8.6 MB; `@bentopdf/gs-wasm` 15.6 MB unpacked. [MEASURED] — "Lightweight" requires lazy-loading the engine per tool.
7. **All five commercial incumbents state server-side processing with 1–2 hour retention and free-tier caps** (Smallpdf 2/day; iLovePDF compress 2 files; Sejda 3 tasks/hour). [PRIMARY-SOURCE] — Client-side, unlimited, no-account is the clear positioning.
8. **Preset naming is inconsistent across the market** (Extreme/Recommended/Less; Basic/Moderate/Strong; Low/Medium/High meaning opposite things in BentoPDF vs PDFCraft). [MEASURED + PRIMARY-SOURCE] — Use outcome-labelled presets with one recommended default.