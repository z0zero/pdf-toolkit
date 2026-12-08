# Browser PDF engines — research findings (2026-12-08)

All measurements ran in **Node 24 on Windows 11, not in a browser**. Scripts, fixtures and raw outputs are in `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\libs\` (outputs in `...\libs\out\*.txt`). Nothing was written to the project repo.

Timings are cold-start Node timings that include wasm compile; they are not throughput figures. PSNR is for page 1 rendered by mupdf at 108 dpi against the source.

## 1. Headline

- **Recommended stack is all-permissive:** `@neslinesli93/qpdf-wasm` + `pdfjs-dist` + a pdf-lib fork, about 1.0 MB brotli.
- **qpdf alone does most of the work.** It merges with forms intact, sets `/Rotate`, decrypts, and recompresses images including existing JPEGs.
- **qpdf does not downsample.** On the image-heavy fixture it reached 9.4% of original size; paths that downsample reached 1.5%.
- **pdf-lib and its forks drop `/AcroForm` and `/Outlines` on merge.** Widgets survive as orphans.
- **The AGPL engines are not worth their licence cost here.** mupdf's `graftPage` drops annotations; Ghostscript drops forms and broke text extraction on one fixture.

## 2. Registry facts [MEASURED: `npm view <pkg> time --json`, `out\pubdates.txt`; GitHub API `out\github.txt`]

| Package | Latest | Published | Stable releases, last 12 mo | Licence (npm field + LICENSE file) | Repo last push |
|---|---|---|---|---|---|
| `pdf-lib` (Hopding) | 1.17.1 | 2021-11-06 | 0 | MIT | last commit 2021-11-12; 321 open issues/PRs |
| `@cantoo/pdf-lib` | 2.11.1 | 2026-09-15 | 21 | MIT | 2026-11-18 |
| `@pdfme/pdf-lib` | 6.2.8 | 2026-10-21 | 29 | MIT | 2026-12-05 |
| `@libpdf/core` | 0.5.4 | 2026-12-06 | 29 (created 2026-01-12, still 0.x) | MIT | 2026-12-07 |
| `pdfjs-dist` | 6.5.438 | 2026-11-01 | 11 | Apache-2.0 | 2026-12-07 |
| `mupdf` (Artifex) | 1.28.6 | 2026-11-09 | 4 | **AGPL-3.0-or-later** | 2026-07-01 |
| `@neslinesli93/qpdf-wasm` | 0.3.1 | 2026-11-03 | 1 (6 total; 40 stars) | ISC wrapper; qpdf itself Apache-2.0 | 2026-11-03 |
| `qpdf-wasm` (jsscheller) | 0.1.0 | 2025-07-26 | 0 | Apache-2.0 | 2025-07-26 |
| `qpdf.js` | 2.0.0 | 2024-11-22 | 0 | Apache-2.0 | not checked |
| `@embedpdf/pdfium` | 2.15.1 | 2026-09-16 | 32 | MIT, plus `LICENSE.pdfium` | 2026-12-07 |
| `@hyzyla/pdfium` | 3.0.1 | 2026-12-03 | 5 | MIT | 2026-12-03 |
| `@okathira/ghostpdl-wasm` | 1.1.0 | 2025-11-02 | 0 | **AGPL-3.0-or-later** | not retrieved |
| `@jspawn/ghostscript-wasm` | 0.0.2 | 2022-08-25 | 0 | **AGPL-3.0** | not checked |
| `ghostscript-wasm-esm` | 1.0.1 | 2025-11-23 | 0 | **AGPL-3.0** | not checked |
| `@bentopdf/gs-wasm` | 0.1.1 | 2026-01-20 | 2 | **AGPL-3.0-only** | not checked |
| `@bentopdf/pymupdf-wasm` | 0.11.16 | 2026-02-26 | 14 | **AGPL-3.0-only**; 56 MB unpacked | not checked |
| `pdfcpu-wasm` (jsscheller) | 0.1.0 | 2025-07-25 | 0 | MIT wrapper; pdfcpu Apache-2.0 | not checked |
| `pyodide` | 314.0.8 | 2026-11-13 | 15 | MPL-2.0 | not checked |
| `@jsquash/jpeg` (mozjpeg) | 1.6.0 | 2025-05-12 | 0 | Apache-2.0 | 2026-01-05 |
| `@jsquash/resize` | 2.1.1 | 2026-01-05 | 1 | Apache-2.0 | 2026-01-05 |
| `@nutrient-sdk/viewer` | 1.27.0 | not checked | not checked | commercial; 159 MB unpacked | not checked |

- **qpdf version lag:** the wasm wrapper reports qpdf 12.2.0; upstream is v12.4.3 (2026-12-05). [MEASURED: `--version` in wasm; GitHub releases API]
- **qpdf licence:** `--copyright` inside the wasm prints "qpdf is licensed under the Apache License, Version 2.0". [MEASURED]
- **Bus factor:** `@neslinesli93/qpdf-wasm` is a single-maintainer package. Mitigation is to vendor the 1.33 MB wasm or build it in CI. [UNVERIFIED that a self-build is easy]
- **Rust crates** [PRIMARY-SOURCE: crates.io API, `out\crates.txt`]: lopdf 0.48.0 MIT, pdf (pdf-rs) 0.10.0 MIT, oxidize-pdf 5.7.0 MIT, krilla 0.8.2 MIT/Apache, hayro 0.10.0 Apache/MIT, pdf-writer 0.15.0. All are active.
- **No ready npm wasm builds for the Rust crates:** `hayro-wasm`, `@hayro/wasm`, `krilla-wasm`, `oxidize-pdf-wasm` all return E404; `lopdf` on npm was unpublished 2025-04-14. Using any of them means owning a wasm-bindgen toolchain. krilla and pdf-writer are writers only; hayro is a renderer. [capabilities UNVERIFIED]
- **pikepdf/pyodide:** the Pyodide 314.0.8 package list contains no pikepdf, pymupdf, pypdf or qpdf (https://pyodide.org/en/stable/usage/packages-in-pyodide.html). Not viable off the shelf. [PRIMARY-SOURCE]
- **pdfcpu:** upstream v0.16.4 (2026-10-27), Apache-2.0. The only npm wasm build is one release from 2025, 30 MB unpacked. Ruled out on size and staleness; capabilities not tested.

## 3. Sizes and threads [MEASURED: `out\wasmsizes.txt`, `out\bundle.txt`, `out\e.txt`]

"Imports memory" is the test for a pthread build (`WebAssembly.Module.imports`); a pthread build needs SharedArrayBuffer and therefore COOP/COEP headers.

| Asset | Raw | gzip -9 | Brotli | Needs COOP/COEP |
|---|---|---|---|---|
| `@neslinesli93/qpdf-wasm` qpdf.wasm | 1,334,286 | 442,750 | 355,462 | no |
| ...its JS glue (esbuild min) | 43,342 | 16,781 | 14,977 | |
| `qpdf-wasm` (jsscheller) qpdf.wasm | 2,262,009 | 674,428 | 496,550 | **yes** (imports memory; glue has `em-pthread`) |
| `mupdf` mupdf-wasm.wasm | 10,416,688 | 4,728,243 | 3,603,962 | no |
| ...its JS glue | 90,580 | 24,229 | 21,036 | |
| `@embedpdf/pdfium` pdfium.wasm | 4,646,932 | 2,148,845 | 1,652,416 | no |
| `@hyzyla/pdfium` pdfium.wasm | 5,298,237 | 2,465,914 | 1,908,738 | no |
| `@okathira/ghostpdl-wasm` gs.wasm | 15,533,045 | 11,082,994 | 10,483,192 | no |
| `@jsquash/jpeg` encoder wasm | 251,524 | 59,088 | 49,581 | no |
| `@jsquash/jpeg` decoder wasm | 166,470 | 63,318 | 52,783 | no |
| ...jsquash enc+dec glue | 39,094 | 12,883 | 10,404 | |
| `@jsquash/resize` wasm | 34,545 | 16,918 | 14,825 | not checked |
| `pdf-lib` (esbuild bundle, min) | 524,270 | 206,634 | 169,003 | n/a |
| `@cantoo/pdf-lib` | 596,787 | 251,466 | 212,886 | n/a |
| `@pdfme/pdf-lib` | 585,138 | 239,649 | 203,060 | n/a |
| `@libpdf/core` | 999,543 | 258,841 | 208,746 | n/a |
| `pdfjs-dist` pdf.mjs | 446,702 | 134,343 | 111,985 | n/a |
| `pdfjs-dist` pdf.worker.mjs | 1,212,864 | 381,252 | 315,004 | n/a |

pdf.js also ships optional wasm decoders (openjpeg 59 KB br, jbig2 33 KB br, qcms 29 KB br) that are needed only for JPX/JBIG2/ICC pages.

## 4. Capability matrix

Cells are [MEASURED] on my fixtures unless marked. `U` = [UNVERIFIED]; `sym` = function symbols are exported but I did not run them.

| Capability | pdf-lib / @cantoo / @pdfme | @libpdf/core 0.5.4 | qpdf-wasm (12.2.0) | mupdf 1.28.6 | Ghostscript wasm | PDFium wasm | pdf.js |
|---|---|---|---|---|---|---|---|
| Merge: page annotations and widgets | kept | kept | kept | **dropped by `graftPage`** | links kept, widgets dropped | sym | none (U) |
| Merge: `/AcroForm` | **dropped** (orphan widgets) | first doc only; second doc's field orphaned | **all kept; name collision renamed** (`name+1.field`) | dropped | dropped | U | n/a |
| Merge: `/Outlines` | **dropped** | first doc only | primary input only; none with `--empty` | dropped | kept (single doc) | U | n/a |
| Page-level reorder | yes (`copyPages` order) | yes | yes (`--pages . 3,1`) | `rearrangePages` exists (U) | no | sym | n/a |
| Set `/Rotate` | yes; forms and outlines intact | yes | yes (`--rotate=+90`) | U | bakes rotation in | sym | no |
| Re-layout onto new page size | `embedPage`/`drawPage` exist; **new document loses annots, forms, outlines; `/Rotate` and CropBox not handled for you** | same | no scaling in the CLI | manual (U) | U | sym | no |
| Re-encode existing JPEGs | hand-rolled only (see §6) | U | **yes, with `--optimize-images --jpeg-quality=N`** | manual via JS (measured) | yes | sym | no |
| Downsample images | hand-rolled | U | **no** | manual | yes | U | no |
| Object streams + Flate | `save({useObjectStreams:true})`: 50.1% on text fixture | `compressStreams` option (U) | 49.1% on text fixture | 49.5% | 20.0% (rewrites content) | U | no |
| Subset an already-embedded font | no | `save({subsetFonts:true})` had **no effect** (585,138 → 585,138) | no (99.9%) | **yes: 585,138 → 40,688 (7.0%), text OK** | 2.7% but **text extraction broken** | U | no |
| Encrypted input | see §5 | see §5 | see §5 | see §5 | U | U | opens with password |
| Render thumbnails | no | no | no | yes (used for all PSNR checks) | U | sym | yes per upstream docs; **not run here** |

Source files: `out\merge.txt`, `out\merge2.txt`, `out\orient.txt`, `out\compress-B.txt`, `out\compress-C.txt`, `out\font.txt`, `out\enc.txt`.

- **Merge fixture:** a 3-page doc (link annotation, text field, checkbox, 2-item outline) merged with a 1-page doc carrying a same-named field.
- **PDFium symbols present in both builds:** `FPDF_ImportPages`, `FPDFPage_SetRotation`, `FPDF_SaveAsCopy`, `FPDFImageObj_SetBitmap`, `FPDFImageObj_LoadJpegFile`, `FPDFPage_TransFormWithClip`, `FPDF_RenderPageBitmap`. It is a raw C API with manual memory management. I ran none of it.
- **Re-layout results come from naive API use in my script.** The misplaced pages show that the library leaves `/Rotate` and CropBox handling to the caller; they are not library defects.

## 5. Encrypted input [MEASURED: `out\enc.txt`, `out\e.txt`]

Fixtures were made with qpdf-wasm: user password AES-256, owner-only AES-256, owner-only RC4-128.

| Engine | Behaviour |
|---|---|
| pdf-lib, @pdfme/pdf-lib | `load()` throws "is encrypted". With `ignoreEncryption:true` it loads and saves, but the output has **no extractable text (silent garbage)** on all three fixtures. |
| @cantoo/pdf-lib | Same as above without a password. `load(bytes,{password})` works on all three; an empty password works for owner-only files. |
| @libpdf/core | `load()` without credentials does not throw (`isEncrypted=true`). `PDF.merge([userPwFile])` without credentials **silently saved a 7,077-byte file with empty text**. `load(bytes,{credentials})` works. |
| qpdf-wasm | Owner-only files decrypt with no password. A user-password file without the password exits 2 with "invalid password"; with `--password=` it works. |
| mupdf | `needsPassword()` and `authenticatePassword()` work; a decrypted save works. |
| pdf.js | Opens all three with the password. |

The app must detect encryption up front and prompt. It must never use `ignoreEncryption:true`.

## 6. Compression measurements

**Fixture B: 19,249,057 bytes, 4 pages, four 3000×2000 JPEGs (q95) and two 1600×1000 Flate RGB images, plus text.** Text stayed extractable in every row. [MEASURED: `out\compress-B.txt`, `out\gs.txt`, `out\mu.txt`, `out\e.txt`]

| Path | Output bytes | % of source | Cold ms | PSNR dB |
|---|---|---|---|---|
| qpdf structural (`--object-streams=generate --recompress-flate`) | 19,247,882 | 100.0% | 725 | identical |
| pdf-lib re-save with object streams | 19,247,836 | 100.0% | 117 | identical |
| mupdf `garbage=deduplicate,compress,objstms` | 19,248,082 | 100.0% | 35 | identical |
| qpdf `--optimize-images` (default quality) | 10,491,759 | 54.5% | 678 | 48.7 |
| qpdf `--optimize-images --jpeg-quality=95` | 10,251,207 | 53.3% | not recorded | 50.7 |
| qpdf `--optimize-images --jpeg-quality=85` | 4,311,661 | 22.4% | not recorded | 48.0 |
| qpdf `--optimize-images --jpeg-quality=75` | 2,788,414 | 14.5% | not recorded | 46.4 |
| qpdf `--optimize-images --jpeg-quality=60` | 1,801,889 | 9.4% | 4,452 | 44.5 |
| pdf-lib + mozjpeg q85, no downsample | 2,962,315 | 15.4% | 7,324 | 49.2 |
| pdf-lib + mozjpeg q75, downsample to ~150 dpi | 294,850 | 1.5% | 3,994 | 43.7 |
| pdf-lib + mozjpeg q60, ~100 dpi | 134,325 | 0.7% | 2,546 | 39.7 |
| mupdf manual JS loop, q75, ~150 dpi | 547,557 | 2.8% | 860 | 45.0 |
| Ghostscript `/printer` | 10,694,915 | 55.6% | 1,182 | 51.0 |
| Ghostscript `/ebook` | 313,388 | 1.6% | 1,475 | 39.9 |
| Ghostscript `/screen` | 123,072 | 0.6% | 1,273 | 36.2 |

- **Structural-only compression does nothing for image-heavy files.** Image re-encoding is mandatory for a useful Compress feature.
- **Structural compression does help text-heavy files.** On fixture C (200 text pages, 549,305 bytes): qpdf 49.1%, pdf-lib 50.1%, mupdf 49.5%, Ghostscript `/ebook` 20.0%.
- **qpdf re-encodes existing JPEGs when `--jpeg-quality` is given.** Per-image dump: 2,541,837 → 949,696 bytes at q85 and → 397,220 at q60, dimensions unchanged. Without `--jpeg-quality` the JPEGs are untouched and only the Flate images convert.
- **This contradicts the stable docs**, which say `--optimize-images` recompresses only non-DCT images (https://qpdf.readthedocs.io/en/stable/cli.html). `--jpeg-quality` arrived in 12.1.0 with a bug fix in 12.2.0 (release notes). Treat the JPEG behaviour as observed-but-undocumented and pin it with a regression test.
- **The noise in my synthetic images inflates absolute sizes.** Ratios on real scans will differ.

**Fixture E: harder image types** (RGBA PNG with SMask, grayscale PNG, CMYK JPEG; 3,036,114 bytes). [MEASURED: `out\e.txt`, `out\e-imgs.txt`]

| Path | Output | PSNR dB | Notes |
|---|---|---|---|
| qpdf `--optimize-images` | 21.0% | 52.6 | RGB and gray → DCT; SMask stream kept as Flate |
| qpdf `--optimize-images --jpeg-quality=60` | 9.3% | 49.7 | CMYK JPEG also recompressed (520,047 → 185,931) |
| Ghostscript `/ebook` | 19.0% | 43.3 | |

- The hand-rolled pdf-lib + mozjpeg path and the mupdf manual loop were **not run on fixture E**. My probe skips SMask and predictor images by design. [UNVERIFIED for those types]
- Predictor-Flate, ICCBased, Indexed, JBIG2, CCITT and JPX images are [UNVERIFIED] for every engine.

**Ghostscript content-integrity finding** [MEASURED: `out\font.txt`, `out\e.txt`]: on fixture D (full Arial embedded, Identity-H), `/ebook` output lost text extraction. pdf.js returned `"+HOOR\u00036(/(&7$%/(B7(;7B..."` and mupdf returned replacement characters. The source extracts correctly with pdf.js.

**In-browser image codecs:**
- `@jsquash/jpeg` (mozjpeg) and `@jsquash/resize` ran in Node with manual wasm init; about 128 KB brotli in total; no SharedArrayBuffer. [MEASURED]
- Canvas `toBlob('image/jpeg', q)`, `OffscreenCanvas.convertToBlob` and `createImageBitmap` cost zero bytes, but I did not run them. [UNVERIFIED] Likely caveats are no CMYK output and browser-dependent encoders.

## 7. Orientation findings [MEASURED: `out\orient.txt`]

- **`/Rotate` works everywhere.** pdf-lib, @cantoo, @libpdf/core and qpdf `--rotate=+90` all keep AcroForm, outlines and annotations. The page displays in the other orientation with content rotated 90°, with no rescaling and no loss.
- **`/Rotate` handles existing rotation and offset boxes correctly.** A page already at 90° goes to 180°; a page with a CropBox at a non-zero origin renders correctly.
- **Re-layout into a new document loses annotations, forms and outlines** in all four JS libraries. Naive use also ignored the source `/Rotate`: a visually landscape page came out portrait and unscaled. CropBox handling differs between pdf-lib and @cantoo.
- **Text stays selectable** on the re-layout path.
- **Untested alternative:** edit the page in place by wrapping its content stream in a transform, setting a new MediaBox and transforming annotation rectangles. This should keep forms and outlines. [UNVERIFIED]
- **Decision for the orchestrator:** "portrait ↔ landscape" has two meanings. Rotating the page is trivial and lossless. Keeping content upright on a swapped page size is custom work in every engine.

## 8. Licence implications

- **MIT / Apache-2.0 / ISC** (pdf-lib family, @libpdf/core, pdf.js, qpdf and its wrapper, PDFium builds, jSquash): compatible with a private or public repo. Only third-party notices are required.
- **AGPL** (mupdf, all Ghostscript wasm builds, @bentopdf packages): Artifex's licensing page says "If you can't meet the requirements of the GNU AGPLv3 above, a commercial license is required", and lists "Full source code disclosure (including your app code)" (https://artifex.com/licensing). [PRIMARY-SOURCE]
- Shipping the wasm to browsers is distribution. In practice the whole app would need to be public under AGPL, or a commercial licence bought (price not public; not checked). The page does not address static web apps explicitly. This is a decision for the human, not a legal conclusion.
- BentoPDF (16.6k stars) takes the AGPL route; it is AGPL-3.0 itself.

## 9. Ranked shortlist

**1. qpdf-wasm + pdf.js + a pdf-lib fork (recommended, all permissive)**
- qpdf does merge and reorder (forms kept), `/Rotate`, decrypt, structural compression and JPEG-quality levels.
- pdf.js renders thumbnails in a worker.
- `@cantoo/pdf-lib` (or `pdf-lib`) is needed only for the upright re-layout variant.
- Optional "strong" compression level adds a downsampling pass (canvas or jSquash, about +128 KB brotli).
- Transfer: qpdf 370 KB + pdf.js 427 KB = about **0.80 MB brotli** (0.98 MB gzip). With pdf-lib about 0.97 MB brotli; with jSquash about 1.10 MB brotli (1.33 MB gzip). Each piece can be lazy-loaded per tool.
- No COOP/COEP needed.
- Risks: single-maintainer wrapper on qpdf 12.2.0; CLI-style API over the Emscripten file system holds input and output in wasm memory (large-file behaviour untested); outlines survive only from the primary input; no downsampling; JPEG recompression is undocumented behaviour.

**2. Pure JS: `@cantoo/pdf-lib` (or `@libpdf/core`) + pdf.js + jSquash or canvas**
- About 0.77 MB brotli (0.92 MB gzip). No PDF-engine wasm; easiest to debug.
- Best compression ratio measured among permissive options (1.5% with downsampling).
- Costs: merge drops AcroForm and outlines, so that must be hand-written or documented as a limitation. The image recompressor must be hand-rolled for every image type (only baseline RGB JPEG and plain 8-bit RGB Flate proven). No font subsetting.
- `@libpdf/core` keeps the first document's form and outline and is very active, but it is 0.x, 11 months old, and silently mangles encrypted input without credentials.
- Hopding `pdf-lib` is unmaintained since 2021; prefer `@cantoo/pdf-lib` (password support, 21 releases in 12 months).

**3. mupdf.js alone (AGPL)**
- One engine renders, rotates, subsets fonts (7.0% on fixture D) and decrypts.
- 3.63 MB brotli (4.75 MB gzip). No COOP/COEP.
- `graftPage` drops annotations and forms on merge; image recompression is still a manual loop in the JS API.
- Requires the app to be AGPL and public, or a commercial licence. Worse than option 1 on merge fidelity, size and licence; better only on font subsetting and rendering in one engine.

**Rejected**
- Ghostscript wasm: 10.5 MB brotli, AGPL, drops form fields, broke text extraction on fixture D.
- PDFium wasm: 1.65–1.9 MB brotli, raw C API, editing untested; no advantage over qpdf + pdf.js.
- pdfcpu-wasm: 30 MB, stale.
- pyodide/pikepdf: not packaged.
- Rust crates: no off-the-shelf npm wasm builds.
- jsscheller `qpdf-wasm`: pthread build, needs COOP/COEP, one release.

## LOAD-BEARING CLAIMS

1. **[MEASURED]** Structural-only compression saves 0% on image-heavy PDFs (19.25 MB → 19.25 MB in qpdf, pdf-lib and mupdf) and about 50% on text-heavy ones. Image re-encoding is required for Compress.
2. **[MEASURED; contradicts stable docs]** `@neslinesli93/qpdf-wasm` (qpdf 12.2.0, Apache-2.0 engine, 355 KB brotli, no SharedArrayBuffer) recompresses both Flate and existing DCT images with `--optimize-images --jpeg-quality=N`: 53.3% / 22.4% / 14.5% / 9.4% at q95/85/75/60. It handles SMask, grayscale and CMYK JPEG. It does not downsample.
3. **[MEASURED]** Merge fidelity: pdf-lib, @cantoo and @pdfme drop `/AcroForm` and `/Outlines`; `@libpdf/core` keeps only the first document's; qpdf keeps all form fields with collision renaming, and outlines from the primary input only; mupdf `graftPage` drops annotations as well.
4. **[MEASURED]** `/Rotate` is lossless and trivial in pdf-lib, @cantoo, @libpdf/core and qpdf. Re-layout via `embedPage` into a new document loses annotations, forms and outlines and needs custom `/Rotate` and CropBox handling in every JS library.
5. **[PRIMARY-SOURCE + MEASURED]** mupdf (3.6 MB brotli) and every Ghostscript wasm build (10.5 MB brotli) are AGPL. Artifex states a commercial licence is required if AGPL terms, including app source disclosure, cannot be met. Ghostscript also dropped form fields and broke text extraction on one fixture.
6. **[MEASURED]** No shortlisted wasm needs COOP/COEP. Only jsscheller's `qpdf-wasm` 0.1.0 is a pthread build. Plain static hosting works.
7. **[MEASURED]** Encrypted input is a silent-corruption hazard: pdf-lib-family `ignoreEncryption:true` and `@libpdf/core` without credentials both produce garbage without an error. qpdf, mupdf, pdf.js and `@cantoo/pdf-lib` with a password handle AES-256 and RC4 correctly.
8. **[MEASURED registry data]** Hopding `pdf-lib` has had no release since 2021-11-06. Maintained alternatives are `@cantoo/pdf-lib`, `@pdfme/pdf-lib` and `@libpdf/core`. `@neslinesli93/qpdf-wasm` is single-maintainer and two minor versions behind upstream qpdf 12.4.3.