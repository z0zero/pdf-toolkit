# verdict-validate-compress: independent review of validate-compress.md

**Bottom line: the VERDICT ("baseline passes with a pure-Go image pass driven through qpdf JSON v2") is SOUND, but the prototype must not be lifted as is.** I found two real bugs the author's fixtures could not reach: one silently destroys an image (B1), one truncates the user's input file to 0 bytes (B2). Both have small fixes that I implemented and tested in a patched copy (+85 lines, stdlib only, zero size change on all author fixtures I re-ran). Everything else the report claims about sizes and integrity reproduced exactly.

- Work folder: `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\verdict-compress`
- Patched prototype (lift this, not the original): `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\verdict-compress\proto-fixed\compress\` (changes are marked `REVIEW FIX`)
- Reviewer fixtures + generator: `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\verdict-compress\fx\` and `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\verdict-compress\gen_break.py`
- Per-image / box / annotation diff tool: `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\verdict-compress\inspect_pair.py`
- Method: rebuilt `pdfcompress.exe` from the author's source (`go build`, `go vet` clean), re-ran the author's bench with outputs deleted before every run, then attacked it with 4 new PDFs (19 pages). Machine was shared with other agents; timings are medians of 5-7.

## 1. Reproduction of the author's results [MEASURED]

`node bench.mjs light:200:85,balanced:150:75,strong:110:60 <12 fixtures> 5` and `node bench.mjs balanced:150:75 <13 spike-orient-merge fixtures> 3` (copies of the author's harness in my folder; raw data `results-main.json`, `results-png.json`, `results-om.json`, comparison script `cmp.js`).

| check | result |
|---|---|
| rows run | 36 (12 fixtures x 3 levels, incl. scan50 and cases) + 13 structure fixtures = 49 |
| output size vs report | identical to the KB on all 33 report rows and all 13 structure rows |
| `qpdf --check` exit 0, no warnings | 49/49 |
| parses in pdfjs / mupdf / pdf-lib | 49/49 |
| text identical (pdfjs and mupdf) | 49/49 |
| MediaBox / Rotate identical | 49/49 |
| output <= input, and file on disk == `Stats.OutSize` | 49/49 |
| `Mode = original` outputs byte-identical to input (`cmp`) | yes, all 8 (a4-portrait, cropbox, inherited, landscape, mixed, nocontents, outlines, rot) |
| PSNR@96 / @200 | same values as the report table on every row I compared (e.g. photos 48.98/46.56, scan balanced 38.76/27.91, realphoto strong 37.67/36.27) |
| wall-time medians | first pass (while I was also running other tests): 35 of 42 comparable rows within 2x, 7 rows 2.0-5.8x slower. Re-timed those fixtures alone, 7 runs: 11 of 12 rows within 0.49-1.9x of the author, 1 row 2.27x (mixed balanced 2436 ms vs 1074 ms). scan50: 7.9 / 6.5 / 4.2 s vs 6.6 / 3.8 / 3.1 s. big.pdf 6.1 s vs 5.5 s, text2000 26.5 s vs 23.7 s |

Section 1 spot checks [MEASURED]: `qpdf mixed.pdf --optimize-images --jpeg-quality=75` gives 3,406,722 B (ratio 2.408) and image objects go 4 -> 10; `--object-streams=generate --recompress-flate` on edge.pdf gives 5,253,277 -> 6,139,081 B. Both exactly as reported.

Resampler sanity [MEASURED, `resample_check.py`]: extracted output JPEGs compared with a PIL box-filter resize of the original image. PSNR 30-37 dB against the unshifted reference and 15-28 dB against a reference shifted by +-1 px, symmetric in both directions, for gray scans and colour photos. So there is no half-pixel phase or chroma-offset error; the odd non-monotonic scan PSNR in the report is a noise-metric artefact, as the author guessed.

## 2. Break-it fixtures (mine) [MEASURED]

All 12 outputs (4 fixtures x 3 levels), each run through `inspect_pair.py`: `qpdf --check` exit 0 with 0 warning lines, smaller than input, page count / MediaBox / CropBox / TrimBox / Rotate / UserUnit / annotation Rect / URI / Dest identical, text identical. Damage was found only on fixture A. The table shows balanced; light and strong behave the same way (a_reuse p1 becomes 67x67 px at light and 37x37 px at strong; b and c have no page below 34.7 dB at strong).

| fixture | content | result with the ORIGINAL prototype (balanced) |
|---|---|---|
| `fx\a_reuse.pdf` p1 | 1600x1600 JPEG drawn 24 pt wide in page content AND 400 pt wide in a Stamp annotation appearance | **DAMAGE**: image cut to 50x50 px; page PSNR@150 = 23.3 dB; the stamp is a mosaic (`png\cmp-a1.png`) |
| `fx\a_reuse.pdf` p2 | same idea, large use is a tiling pattern | **DAMAGE**: 1600x1066 -> 50x33 px; PSNR 26.9 dB |
| `fx\a_reuse.pdf` p3 | image only in an annotation appearance (control) | OK: full-page fallback, kept 1600x1067, re-encoded, 45.5 dB |
| `fx\b_rotcrop.pdf` p1 | `/Rotate 90`, MediaBox origin (20,30), offset CropBox, 2 links (URI + Dest), image drawn at 400 pt and 60 pt | OK: 2000x1349 -> 834x563 (150 dpi at the larger use), boxes and both links unchanged, 37.8 dB |
| `fx\b_rotcrop.pdf` p2 | `/Rotate 270`, TrimBox, mirrored placement (negative scale) | OK: 1800 -> 627 px, 47.6 dB |
| `fx\c_variants.pdf` p1 | progressive RGB JPEG | OK: re-encoded, 41.9 dB |
| p2, p3 | CMYK JPEG with and without `/Decode` | OK: skipped, byte-identical (`colorspace`, `decode-array`) |
| p4 | progressive gray JPEG, CalGray | OK: stays 1-component, CalGray kept, 47.3 dB |
| p5, p6, p8 | 4:2:2; 4:2:0 with restart markers + optimised Huffman; odd size 1799x1201 | OK: 40.3 / 40.4 / 38.0 dB |
| p7 | RGB-coded JPEG (Pillow `keep_rgb`, no YCbCr transform) | OK: 40.2 dB, no colour shift |
| p9 | JPEG with `/SMask` that is itself a DCT gray image of a different size | OK: base 1500 -> 837 px, mask untouched (`mask-target`), 48.9 dB |
| p10, p11 | colour-key `/Mask`; Indexed photo | OK: skipped, byte-identical |
| p12 | name `/Im#20A`, form without own `/Resources`, inline image containing ` EI ` bytes, unbalanced-paren string, Flate content | No damage, but the image was NOT measured (see B3): kept 1240 px instead of 833 px |
| p13 | Flate RGB with PNG predictor 12; 16-bit gray sibling | OK: 1000 -> 625 px JPEG, 42.9 dB; 16-bit skipped |
| `fx\d_screenshot.pdf` | 1800x1200 lossless screenshot, coloured 14-28 px text on a noisy gradient, Flate ratio 0.72 (above the 0.35 line-art cut-off), drawn at 240 dpi | No corruption. light: JPEG q85 without resize, 37.4 dB. balanced: 1125x750, 31.6 dB, all rows readable (`png\cmp-d_screenshot-bal.png`). strong: 825x550, 28.9 dB, the 14-16 px rows (about 4-5 pt on paper) are smeared and hard to read, 18 px and up stay legible (`png\cmp-d-strong.png`) |

Other probes [MEASURED]:
- Input, output and `%TMP%` paths containing spaces, `é ñ ü`, an en dash and CJK characters: works, temp dir left empty.
- Encrypted with an image: owner-password-only AES-256 file (made with `qpdf --encrypt`) compresses 1,031,113 -> 115,096 B, stays encrypted (R=6, P=-1324), check 0, page content verified. User-password file with `-password u`: works, output stays encrypted. Without password: exit 2 "invalid password", no output.
- Truncated PDF (first 300,000 B of a 1 MB file): `Mode = original`, exit code 0, output is a byte copy of the damaged input, nothing tells the caller that qpdf reported damage. A 6-byte non-PDF: error, no output.

## 3. Per-claim verdicts

| # | claim in the report | verdict | evidence |
|---|---|---|---|
| 1 | Native `--optimize-images` grows mixed.pdf 2.4x because shared images are duplicated (4 -> 10) | CONFIRMED | section 1 spot check |
| 2 | `--recompress-flate` grows edge.pdf by 17%; structural pass should be `--object-streams=generate` only | CONFIRMED (size); cause still unverified | 5,253,277 -> 6,139,081 B |
| 3 | qpdf JSON v2 read + `--update-from-json` write works, 3 spawns, shared images stay shared | CONFIRMED | all outputs; a_reuse shows one object updated for both references |
| 4 | Size table (33 rows) and expected-ratio table | CONFIRMED | identical to the KB |
| 5 | "All 33 rows + 13 structure fixtures + 10 cases pass check, three parsers, text, geometry" | CONFIRMED | 49/49 in my re-run; plus my own CropBox/TrimBox/annotation diff on the new fixtures |
| 6 | "Never larger than the input" | CONFIRMED | 49 bench outputs + 12 reviewer-fixture outputs, none larger; guard is `cand >= in -> copy original` |
| 7 | Timings (0.4-2.5 s for 1-12 MB, 3-7 s for a 50 MB scan) | PARTIALLY | medians reproduce within 2x when the machine is not extra loaded (11/12 re-timed rows); under load single rows were 2-5.8x slower and scan50 light took up to 12.2 s. The report's own "up to about 15 s when busy" covers this |
| 8 | Skip rules leave risky images untouched (masks, CMYK, Indexed, `/Decode`, 16-bit, Matte) | CONFIRMED | c_variants p2, p3, p9, p10, p11, p13 byte-identical streams |
| 9 | "Effective DPI comes from the largest size at which each image is drawn on any page" | **REFUTED** for images also used outside page content | B1 |
| 10 | RISKS: images drawn only from annotation appearances / patterns / Type 3 "fall back to the full-page assumption rather than being skipped" | PARTIALLY | true only when the image is never drawn in page content (a_reuse p3). If it is also drawn small in page content, the small use wins (B1) |
| 11 | "On no gain, or on any failure after step 1, the caller gets a byte copy of the original" | PARTIALLY | true for distinct files; when output and input are the same file under a different spelling the input is destroyed (B2) |
| 12 | `optimized` at light/balanced: "1.00 (original returned)" | PARTIALLY (cosmetic) | mode is `structural`, 263,169 -> 263,131 B (38 B smaller), not a byte copy |
| 13 | Owner-password files stay encrypted, user-password files fail fast | CONFIRMED | also with images and with `-password` |
| 14 | Line-art rule protects flat-colour screenshots; noisy screenshots get JPEG-encoded (listed as a risk) | CONFIRMED | d_screenshot: no corruption, small text degrades at strong |
| 15 | Temp dir is removed, 0 files left | CONFIRMED | empty custom `%TMP%` after the run |
| 16 | Scan PSNR oddity is a metric artefact, not a resampling error | CONFIRMED | resampler check above |
| - | Memory figures, JS/Ghostscript comparison, resampler micro-benchmark, 4-generation stability, cancel via ctx | NOT RE-CHECKED | out of scope for integrity; Go peak seen here 25-137 MB, consistent with the report |

## 4. BUGS found in the prototype

**B1 (image destroyed; integrity).** `placements()` in `placement.go` only walks page content streams and the forms they invoke. An image that is drawn small on a page and larger from an annotation appearance stream, a tiling pattern (or a Type 3 glyph / any stream the walker does not visit) is downsampled for the small use.
- Repro: `pdfcompress.exe -qpdf <qpdf> -level balanced fx\a_reuse.pdf out.pdf`, then `python inspect_pair.py fx\a_reuse.pdf out.pdf`: p1 `1600x1600 -> 50x50`, PSNR 23.3 dB; p2 `1600x1066 -> 50x33`, 26.9 dB. Light gives 67x67 / 67x44 px (24.8 / 28.1 dB), strong 37x37 / 37x24 px (21.8 / 25.5 dB).
- Realistic trigger: a logo or signature image used as a small page element and again in a stamp / form-field appearance.
- Fix (tested): record every `/XObject` resource entry that a visited content stream actually executed with `Do`; scan all objects for `/XObject` dictionaries; an image reachable through an entry that was never executed gets a second bound, the full-page assumption (`placement.alt`). Result on a_reuse balanced: p1 1240x1240 (45.4 dB), p2 kept 1600x1066 (47.6 dB), p3 unchanged. Output sizes on photos, mixed, edge, realphoto, scanreal, png, optimized and cases (balanced) are byte-count identical to the unpatched build, so no saving is lost on those eight; other files were not compared.

**B2 (input file truncated to 0 bytes; data loss).** `copyFile` compares `filepath.Clean(src) == filepath.Clean(dst)` as strings, and only when it copies the original back. If the output path is the input file spelled differently (other case, relative vs absolute) and the result is `Mode = original`, `os.Create(dst)` truncates the input before it is read.
- Repro: take any file that yields `original` (e.g. the prototype's own output of `spike-orient-merge\fx\annots.pdf`), run `pdfcompress.exe -qpdf <qpdf> -level balanced gen2b.pdf GEN2B.PDF` -> exit 0, `OutSize: 0`, the file is now 0 bytes. Same with `gen2c.pdf` vs its absolute path.
- Related: with identical spelling and a real gain (`same4.pdf same4.pdf`) the input is silently overwritten in place by the compressed result; with identical spelling and no gain it errors. Three different behaviours for the same user action.
- Fix (tested): at the top of `Run`, `os.Stat(out)` + `os.SameFile(inInfo, outInfo)` -> error before anything is spawned; write the result to `out + ".part"` and `os.Rename` it. After the fix both repro commands return "output path must differ from the input path" and the input is intact; writing twice to the same existing output path replaces it cleanly and leaves no `.part` file. If "overwrite original" is wanted in the UI, do it explicitly in the app layer (write to a temp name, then replace).

**B3 (lost saving, no damage).** Content-stream names with `#xx` escapes do not match qpdf JSON keys, which hold the decoded name (`/Im#20A` in content vs `"/Im A"` in JSON). The image is treated as never drawn and gets the full-page assumption: c_variants p12 kept 1240 px instead of 833 px. Fix (tested): `unescapeName` in `walkContent`; after it p12 is 833x833 and `Placed` goes 13 -> 14.

**B4 (error surface, minor).**
- `Run` does not remove a pre-existing output file when it fails, so a stale file from an earlier run stays under the output name (repro: put any file at the output path, run on `enc-user-qpdf-aes256.pdf`: exit 1, old file still there).
- A damaged input that qpdf can only partly recover returns exit 0 / `Mode = original` with no indication (truncated-file probe). `qpdf.run` folds exit 3 into success and drops stderr, including for `--check` of the candidate. Add a `Warnings` field to `Stats` so the UI can say "file is damaged, returned unchanged".

**B5 (author's harness, not the product).** `bench.mjs` resolves fixture names with `existsSync(f)` first, so the fixture `png` resolves to the `png\` directory: the three `png` rows in `results-final.json` are failed runs ("open png: Permission denied"), and one of them shows `check: 0` because a stale output was verified. The report's png numbers come from the separate `results-final-png.json` and I reproduced them (1546 / 1488 / 1467 KB), so the report itself is not affected.

Things I tried that did NOT break it: progressive, 4:2:2, restart markers, RGB-coded and odd-sized JPEGs, CMYK, CalGray, DCT-coded SMask of different size, colour-key mask, Indexed, PNG predictor 12, 16-bit, inline image containing `EI`, unbalanced parentheses in strings, forms inheriting page resources, rotated pages with offset boxes, mirrored placement, links, Unicode paths, encryption.

## VERDICT

**Baseline passes with the following minimal addition, as the report says, provided fixes B1 and B2 are applied.** The architecture (qpdf as the only PDF engine, JSON v2 in, `--update-from-json` + `--object-streams=generate` out, stdlib-only Go image pass, never-larger guard) is supported by the evidence: sizes, parser checks, text, geometry and PSNR all reproduced exactly, and 17 of 19 adversarial pages came through without damage. The two failures are in edge handling around the core, not in the approach, and each is fixed in under 50 lines without touching results on ordinary files.

## IMPLEMENTATION NOTES

1. Lift `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\verdict-compress\proto-fixed\compress\` (1,091 lines, `gofmt` + `go vet` clean, stdlib only), not `validate-compress\proto\compress\`. Diff against the original is 5 marked blocks:
   - `placement.go`: `placement.alt`, `done` map filled at every `Do`, `eachXObjectEntry`, `xoEntry` / `mapID` (uses `reflect` for map identity), `unescapeName`.
   - `compress.go`: `os.SameFile` guard at the top of `Run`; `copyFile` writes `dst + ".part"` then renames.
2. Still to do in the build phase (not in the patched copy):
   - On any error return from `Run`, remove a pre-existing output (or always write to a temp name and rename on success).
   - Add `Stats.Warnings []string` from qpdf stderr when the exit code is 3, for the dump and for `--check`.
   - Decide the UI rule for "save over the original"; the package now refuses it.
3. Turn the reviewer fixtures into regression tests: `gen_break.py` (needs `scratchpad\native\venv`: pikepdf, Pillow, numpy, scikit-image data) builds `a_reuse.pdf`, `b_rotcrop.pdf`, `c_variants.pdf`, `d_screenshot.pdf`. Assertions that would have caught B1-B3: output image dimensions per page (`inspect_pair.py` prints them) and per-page PSNR with annotations rendered. The shared `spike-compress\verify.mjs` only renders the first 4 pages and only compares MediaBox and Rotate, so it cannot see B1; `inspect_pair.py` also diffs CropBox / TrimBox / UserUnit / annotation Rect / URI / Dest.
4. In any harness, pass fixtures by full path (B5) and delete the output before each run.
5. Product decision for the human reviewer (not a bug): a lossless (Flate) screenshot with small text on a textured background is JPEG-encoded at every level, and at "Strong" text around 4-5 pt becomes hard to read. Options: accept it (it is what "Strong" means), or never JPEG-encode a Flate source at "Light".

## RISKS

- **B1 fix is conservative, not exact.** It does not compute the drawn size inside annotation appearances or patterns; it falls back to "fills the largest page". An image painted larger than a full page from such a stream would still be under-sampled. Very unlikely.
- **B1 fix can cost some saving.** If a producer gives every page its own copy of a resource dictionary that lists images the page never draws, those entries count as "not executed" and the images are capped at the full-page bound instead of their measured size. Lost saving, not damage. Not seen on the eight fixtures compared.
- **Placement still ignores** Type 3 glyph streams and soft-mask groups (`/SMask /G` in ExtGState) as drawing sites; the same fix covers them because their `/XObject` entries are never marked as executed. Not tested with a dedicated fixture.
- **Digital signatures become invalid** after any rewrite (object streams regenerated, `/ID` changed). The report does not mention it; the UI should warn or the feature should document it. [UNVERIFIED on a signed fixture; follows from how PDF signatures cover byte ranges]
- **Owner-restricted files are modified** without complaint (qpdf ignores permission bits). Fine for personal use; note it.
- **Timings vary 2-6x with machine load** on sub-second jobs (photos300 strong: 434 ms alone, 2965 ms under load). Use a progress indicator rather than promising a duration.
- **Damaged inputs come back unchanged with success status** until `Stats.Warnings` exists.
- **Not re-checked here:** memory ceiling on very large pages, cancel behaviour, repeated-run stability, and the comparison with the JS and Ghostscript engines.
