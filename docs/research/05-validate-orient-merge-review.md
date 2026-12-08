# Independent review: "Validation: Orientation + Merge on the baseline" (validate-orient-merge.md)

Reviewer work folder: `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\verdict-orient-merge\` (own copy of the prototype in `pdfk\`, own binary `pdfk.exe`, own fixtures in `fx\`, outputs in `out\`). The author's folder was only read. Engine: qpdf 12.4.3 msvc64, Go 1.27. Checks: `qpdf --check`, `pdfcpu validate -m strict`, mupdf render + centred-crop PSNR + text diff + link bounds (`cmp.mjs`, `linkcheck.mjs`), pdf.js render PSNR (`pjcmp-verdict.mjs`), and the author's `vsum.mjs`. Other agents were benchmarking at the same time.

## 1. Bottom line

- **Merge: verdict sound.** Re-run reproduces every row I tested; no bug found.
- **Option R (rotate): verdict sound.** Links, crop offsets, shared annotations all correct on my fixtures.
- **Option F (fit) as prototyped: NOT sound as "PASS".** It passes the author's 10 fixtures, but I broke it with 3 new fixtures. Four real bugs, two of them visible content corruption. The report listed one of them (unbalanced q/Q) as an untested risk; the worst one (patterns) is not mentioned at all.
- **The overall verdict still holds after a small change**: "baseline passes with a minimal pure-Go addition" stays true. I prototyped the fix (same qpdf JSON mechanism, content turned into a Form XObject, about 200 lines, no new dependency). It fixes all four bugs and still passes all author fixtures. File: `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\verdict-orient-merge\pdfk\fitform.go`.

## 2. Bugs found in the prototype (all in `orient.go` `FitPages`)

| # | Bug | Severity | Repro | Evidence [MEASURED] |
|---|---|---|---|---|
| B1 | Pattern fills (shading patterns and tiling patterns used through `/Pattern cs /P scn`) are not scaled or moved with the content. The pattern matrix is anchored to the page's default space, not to the `cm` in the wrapper. Gradients shift, tiles stay at the old size. | High: silent visual corruption. Gradients written as shading patterns are common in browser, office and vector-tool output [UNVERIFIED how common in the user's files]. | `pdfk fit fx\pat.pdf out\F-pat.pdf all` | mupdf PSNR 9.1 dB on the pattern page vs 36.7 dB on the control page (same shapes drawn with `sh` and plain fill). pdf.js: 9.2 dB vs 36.5 dB. Images: `out\F-pat-p1-a.png` (original), `out\F-pat-p1-b.png` (fitted: gradient starts purple instead of red, 7.7 tiles across instead of 10). `qpdf --check` clean, so nothing warns. |
| B2 | A content stream with more `Q` than `q` pops the wrapper's `q`. Everything after it is drawn unscaled, unclipped, at the old position, partly off the page. | High when it occurs; such files render fine before the operation because viewers ignore a stray `Q`. | `pdfk fit fx\strayq.pdf out\F-strayq.pdf all` (p1 = leading `Q`, p2 = extra `Q` at the end of the first of two streams) | PSNR 9.2 / 9.1 dB (mupdf) and 9.2 / 9.1 dB (pdf.js) vs 38 dB on the balanced control page p4; 7,592 non-white pixels in the margin; pdf.js reports text size 24 (unscaled) instead of 18.5. Image: `out\F-strayq-p1-b.png`. Unclosed `q` (p3) is harmless: 38.0 dB. |
| B3 | Annotation coordinate arrays stored as indirect objects (`/Rect 20 0 R`) are not transformed (`m[k].([]any)` fails on a reference). The link stays at the old coordinates, outside the new page. | Medium | `pdfk fit fx\rotcrop.pdf out\F-rotcrop.pdf all`, `node linkcheck.mjs out\F-rotcrop.pdf` | Link bounds `[700,200,760,350]` on a 500x640 page; its green target is at `[344,164,391,281]`. |
| B4 | An annotation object referenced from two fitted pages is transformed twice (once per page, with two different matrices). It is wrong on both pages. | Low to medium (rare) | same file, magenta link shared by p1 and p2 | p1: got `[304,127,329,187]`, expected `[188,164,219,242]`. p2: got `[463,425,488,485]`, expected `[215,380,246,457]`. |

Minor, not counted as bugs:
- A hairline of the hidden out-of-CropBox content is visible along the clip edge of a fitted page (anti-aliasing, see `out\F-rotcrop-p1-b.png`). Cosmetic.
- Annotation border width is not scaled (the report says so).
- `RunToFile` names the temp file `.<name>.<pid>.tmp`; two concurrent operations to the same output inside one app process would collide. Add a counter or random suffix.

## 3. Fix probe (reviewer prototype) [MEASURED]

`pdfk fitx <in> <out> <selection>` = `FitPagesForm` in `fitform.go`. Differences from `FitPages`:

1. The page's content stream object is turned into a Form XObject in place. The patch entry is `{"stream":{"dict":{...existing dict..., "/Type":"/XObject","/Subtype":"/Form","/BBox":[visible box],"/Resources":<page resources, inherited ones resolved>}}}` **with no `data` key**. qpdf 12.4.3 keeps the existing stream data in that case (verified: outputs render identically).
2. The page gets a new 1-line content stream `q s 0 0 s tx ty cm /PdfkFx Do Q` and `/Resources << /XObject << /PdfkFx N 0 R >> >>`. `/BBox` does the clipping.
3. If any selected page has more than one content stream, one pre-pass `qpdf in --coalesce-contents tmp` runs first (one extra qpdf call, only then).
4. If one stream is shared by pages with different resources or boxes, that page falls back to the old wrapper [UNVERIFIED: no fixture reaches this branch, checked by counting wrapper streams in the outputs].
5. Indirect coordinate arrays are inlined before transforming (B3). An annotation already transformed for another page is cloned into a new object (B4).

| Fixture | `fit` (author) min PSNR mupdf / pdf.js | `fitx` (probe) min PSNR mupdf / pdf.js |
|---|---|---|
| pat.pdf p1 (patterns) | 9.1 / 9.2 dB | 21.1 / 31.0 dB (visually identical, `out\X-pat-p1-b.png`; the remaining difference is tile-edge resampling) |
| strayq.pdf p1, p2 | 9.2, 9.1 / 9.2, 9.1 dB | 38.4, 38.2 / 39.1, 37.4 dB |
| rotcrop.pdf links | 1 of 3 correct on p1, 0 of 1 on p2 | 3 of 3 and 1 of 1 at the expected coordinates |
| author fixtures (a4-portrait, landscape, mixed, rot, cropbox, annots, outlines, inherited, shared, nocontents) | 23.4-34.9 dB, text identical | same PSNR values, text identical |

- All `fitx` outputs: `qpdf --check` no errors, `pdfcpu validate -m strict` "validation ok", and `vsum.mjs` (pdf.js) shows the same results as the author's F2 table (upright, red marker 42 px, `coversGreen`, internal links to p2/p3, fields `name=Alice`/`agree`, outlines p1-p3, labels `i,1,2`, selection `1,4` changes only those pages).
- big.pdf (first 6 pages) 22.6-22.7 dB and text2000 (first 3 pages) 19.9-20.0 dB with `fitx`; `fit` gives the same values on the same pages, so about 20 dB is the baseline for dense small text, not a defect. `X-big.pdf` and `X-t2000.pdf`: `--check` clean, pdfcpu ok.
- `qpdf --check out\X-strayq.pdf` exits 0 with no warning. mupdf prints "gstate underflow in content stream" when rendering it (the stray `Q` of the input, now contained inside the form) and renders it correctly.
- Encrypted input with password (`fitx enc-user-qpdf-aes256.pdf out\X-enc.pdf all user-pw`): output is decrypted, `--check` clean, pdfcpu ok, 28.4-28.5 dB and identical text against the decrypted original.
- The Form path was taken on every changed page of every fixture (`/PdfkFx Do` count in a `--qdf` dump = pages changed: shared 20, shared with selection `2,5` 2, mixed 6, rotcrop 3; zero wrapper streams).
- Cost: no slower than `fit`. big.pdf 967 ms (n=5) vs 1,206-1,505 ms; text2000 14.8 s (n=3) vs 26-60 s. The runs were sequential under varying load, so this is not a controlled comparison. Size: big.pdf +85,759 bytes (+0.21%), text2000 +10.0%.
- Trade-off [UNVERIFIED]: in a tagged PDF, marked-content IDs now sit inside a form instead of the page stream, so the accessibility structure tree no longer points at them correctly. Rendering, text extraction and search are unaffected. For a personal tool this is acceptable, but it is a deliberate choice.

## 4. Per-claim verdicts

| Claim in the report | Verdict | Evidence [MEASURED] |
|---|---|---|
| R: lossless, annotations stay on targets, fields/links kept | CONFIRMED | `pdfk rotate` on 11 author fixtures + rotcrop.pdf: `--check` clean; on rotcrop (Rotate 90 + offset CropBox + indirect Rect + shared annotation) every link sits at the exact rotated position; text identical. |
| R size change -291..+81 bytes; big.pdf 40,111,827 -> 40,109,571 | CONFIRMED | big identical (40,109,571). Not stated in the report: text2000 grows 8,973,491 -> 9,349,557 (+4.2%). |
| F1 (overlay) rejected | not re-tested | Reasoning is consistent with qpdf behaviour; no need to revisit. |
| F2 "PASS on all 10 fixtures" | CONFIRMED on those fixtures | Re-run: page swapped, text identical, PSNR 23-35 dB vs original (resampling only), margins white, `--check` clean, pdfcpu ok. |
| F2 "works" / Risk "none of these occur in the fixtures" as basis for PASS | REFUTED as a general statement | Bugs B1-B4 above. |
| F2 annotations transformed, internal links and fields intact, outlines/labels kept | PARTIALLY | True for direct `/Rect` on unshared annotations (annots.pdf, cyan link on rotcrop). False for B3 and B4. |
| F2 size impact +233..+920 bytes; big +24,006; text2000 +8% | CONFIRMED | big +24,006 exactly; text2000 +8.3% (9,719,661). Every F and most R outputs are slightly larger than the input: expected, but "output larger than input" is true for this feature. |
| Orientation detection (P/L/S with Rotate and CropBox) | CONFIRMED | mixed.pdf selection and my rotcrop.pdf (Rotate 90 crop page = L, Rotate 270 landscape media = P, UserUnit page = L). |
| Merge invocation, same file several times, `--rotate` addresses output pages | CONFIRMED | Author spec `m-empty.json` re-run gives the same table; my spec (`out\m1.json`: rotcrop p1 three times with 90/0/180, pat p1 at 270, strayq, UserUnit page) gives correct rotations and link positions on every copy. |
| Merge fidelity table (links follow pages, dead link when target missing, field renamed `name+1`, outlines dropped with `--empty`, labels carried, primary keeps metadata) | CONFIRMED | `vsum.mjs` on my re-run of `m-empty.json` and `m-prim.json` matches row by row. |
| Encrypted: no password -> `ErrPassword`, no output, no temp file; per-file password works; owner-only opens; output unencrypted | CONFIRMED (spot check) | `out\menc.json` -> `PASSWORD`, no file left; `out\menc2.json` (user AES-256 with password + plain + owner RC4) -> ok, "File is not encrypted". |
| Exit code 3, Unicode paths, long paths, cancel | not re-tested | Out of the time box; code in `qpdf.go` reads correctly. |
| Timings | PARTIALLY | See table below. |

Timings, mine vs report (medians; n=5, text2000 n=3):

| Operation | Report | Mine | Within 2x |
|---|---|---|---|
| `--show-npages` big.pdf | 51 ms | 147 ms (89-299) | no (2.9x), absolute value still small |
| `info` big.pdf | 191 ms | 359 ms (298-960) | yes (1.9x) |
| R big.pdf | 728 ms | 789 ms | yes |
| F big.pdf | 1,214 ms | 1,206 ms and 1,505 ms (two series) | yes |
| R text2000 | 15.1 s | 20.3 s (19.4-25.1) | yes |
| F text2000 | 17.5 s | 59.9 s (24.6-61.1) and 26.1 s (23.7-36.0) | no in one of two series (1.5x-3.4x) |
| merge big.pdf alone | 373 ms | 387 ms, peak RSS 12.4 MB | yes |
| 4-file merge (49.5 MB out) | 9,034 ms, 66.5 MB | 7,930 ms (7,796-9,744), 66.5 MB | yes |
| interleaved 400-page merge | 604 ms, 16.7 MB | 766 ms (611-902), 16.8 MB | yes |

The slow parse of text2000.pdf is real and load-sensitive; the root-cause analysis in 3.3 was not re-done.

Not relevant here: JPEG variants (CMYK, progressive) and SMask images. Rotate, fit and merge never touch image streams; my SMask image drawn twice at two sizes (rotcrop.pdf p1) is pixel-equivalent after fit (28.0 dB mupdf / 28.6 dB pdf.js, same as plain text pages) and after rotate and merge.

## VERDICT

**Baseline passes with the following minimal addition**, with one correction to the reviewed report:

- Merge and Option R on plain qpdf CLI: pass, as reported.
- Option F: the `q cm ... Q` wrapper in `orient.go` should **not** be shipped as is (B1, B2 corrupt real content silently; B3, B4 displace links). Recommended replacement: the Form XObject variant (`fitform.go`), which stays inside the same approach: pure Go, qpdf JSON patch, no library, no cgo, no second engine.
- **Decision for human sign-off:** switching F from the wrapper to the Form XObject variant trades correct rendering of patterns and unbalanced streams against a structure tree that no longer matches in tagged PDFs (see RISKS). The alternatives are to keep the wrapper and accept B1/B2, or to ship R only.
- No reason to evaluate pdfcpu or another engine.

## IMPLEMENTATION NOTES

- Lift `qpdf.go` and `merge.go` from the author's folder unchanged (`D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\validate-orient-merge\pdfk\`), plus `Inspect`, `SelectPages`, `RotatePages`, `geom`, `xformAnnot` from `orient.go`.
- Replace `FitPages` with `FitPagesForm` from `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\verdict-orient-merge\pdfk\fitform.go` (helpers `rawInherited`, `contentRefs` are in the same file). Key facts it relies on:
  - `--update-from-json` with `{"stream":{"dict":{...}}}` and no `data`/`datafile` keeps the stream bytes and replaces only the dictionary [MEASURED on 12.4.3].
  - Keep the existing dict keys (`/Filter`, `/DecodeParms`) when adding `/Type /XObject /Subtype /Form /BBox /Resources`.
  - `--coalesce-contents` must be a separate earlier qpdf call; it cannot be combined with the patch in one call because the patch is applied at load time [UNVERIFIED, inferred from qpdf processing order; the two-call path is what was measured].
  - Pass the cached geometry/doc in to save the first JSON dump (same note as the report).
- Regression fixtures to copy into the project's tests: `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\verdict-orient-merge\fx\pat.pdf`, `strayq.pdf`, `rotcrop.pdf` (generator: `verdict-orient-merge\genfx.py`, Python stdlib only).
- Verification helpers: `verdict-orient-merge\cmp.mjs` (mupdf; `node cmp.mjs orig out fit [pngprefix]`, env `MAXP` limits pages; do not run it over all 200 pages of big.pdf, the WASM heap overflows), `verdict-orient-merge\linkcheck.mjs`, `verdict-orient-merge\pjcmp-verdict.mjs` (pdf.js; `node pjcmp-verdict.mjs orig out`). All three load mupdf / pdfjs-dist by absolute path from the existing spike `node_modules` folders.
- A useful acceptance rule for F: PSNR of the centred crop against the original at matching scale above 15 dB, and zero non-white margin pixels. Broken cases score 9 dB; correct ones score 19.9 dB or more (dense 2000-page text is the lowest).
- Give `RunToFile` a unique temp suffix per call.
- UI text should say that F and R outputs are slightly larger than the input (up to about +10% on text-only files with many pages).

## RISKS

- **Tagged PDFs and F** [UNVERIFIED, no tagged fixture was built]: the Form XObject variant leaves the structure tree pointing at marked content that moved into a form. No visual effect; accessibility tools may lose the reading order.
- **Fallback branch of `fitform.go`** (stream shared by pages with different resources) is not reached by any fixture and still has B1/B2 behaviour for those pages.
- **Shared resources and patterns inside nested forms** were not tested beyond one level; by the PDF rules they follow the form matrix, which the probe's result on pat.pdf supports.
- **Link/outline destinations** (`/XYZ left top`) pointing into a fitted page are still not transformed (report says so; neither `FitPages` nor `FitPagesForm` touches `/Dest`). The jump lands on the right page, slightly off position.
- **Real-world files**: all fixtures, mine included, are generated. A manual check on a few of the user's own PDFs (browser print, Word export, scanner) remains advisable; with the form variant the two most likely real-world failures are covered.
- **Timing under load**: F on the 2000-page loose-object file ranged from 24 s to 61 s here. Progress and cancel UI is required, as the report says.
- **Merge**: the report's risks (outlines dropped with `--empty`, dead links to excluded pages, field renaming) are accurate and unchanged.
