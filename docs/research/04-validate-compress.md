# validate-compress: compression on the Wails + Go + qpdf baseline

**Result: the baseline passes with one minimal addition**: a ~1,000-line, dependency-free Go image pass (stdlib only, no cgo) that uses qpdf JSON v2 for all PDF access. qpdf stays the only PDF engine. Native `qpdf --optimize-images` must not be used.

Machine: Ryzen 3 3200G (4 cores), Windows 11, Go 1.27.3, qpdf 12.4.3 native. Other agents were benchmarking at the same time, so every timing is a median of 5 runs and the spread is large (max is often 1.5-2x the median).

Work folder: `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\validate-compress`

## 1. Why native qpdf 12.4.3 `--optimize-images` makes mixed.pdf larger [MEASURED]

| command on mixed.pdf (1,414,927 B) | out B | ratio |
|---|---|---|
| `qpdf mixed.pdf out.pdf` | 1,415,522 | 1.000 |
| `--optimize-images` (no quality flag: nothing is re-encoded) | 1,415,522 | 1.000 |
| `--optimize-images --jpeg-quality=75` | 3,406,722 | 2.408 |
| same + `--object-streams=generate [--recompress-flate]` | 3,391,401 | 2.397 |
| same + `--oi-min-area=0` | 3,406,722 | 2.408 |

- **Cause: image handling, not flate or object streams.** mixed.pdf has 4 image XObjects shared by 12 pages. qpdf optimizes per (page, image) reference and writes a new stream each time, so sharing is lost: image objects go 4 -> 10 (`qpdf --json-output --json-stream-data=none | grep -c '"/Subtype": "/Image"'`).
- `--verbose` shows the same 643,716 B image "reduced to 414,055 B" on pages 1, 4, 7, 10 and 11, and the 682,201 B one on pages 2, 6 and 10. That is 8 new copies (about 3.3 MB) replacing 2 originals (1.3 MB).
- **No flag fixes it.** `--oi-min-width/height/area` only exclude small images. qpdf's own "keep when not smaller" test is per image and passes; the growth is across copies.
- **Separate smaller problem: `--recompress-flate`.** On edge.pdf it grows the file 5,253,277 -> 6,139,081 B (+17%) [MEASURED]. Likely cause: predictor-encoded Flate images are re-deflated without their predictor [UNVERIFIED]. It also costs time for almost nothing:

| fixture | `--object-streams=generate` | + `--recompress-flate` | + `--compression-level=9` |
|---|---|---|---|
| text | 0.636, 251 ms | 0.636, 276 ms | 0.624, 508 ms |
| edge | 0.9995, 333 ms | **1.169**, 911 ms | 1.166, 1237 ms |
| png | 0.9998, 202 ms | 0.9998, 1331 ms | 0.985, 2857 ms |
| mixed | 0.990, 228 ms | 0.990, 307 ms | 0.987, 475 ms |

Decision: the structural pass is `--object-streams=generate` only. All of the text saving (36%) comes from object streams.

## 2. PDF object access path: qpdf JSON v2 (option a) [MEASURED]

| step | command | time |
|---|---|---|
| read | `qpdf in --json-output --json-stream-data=file --json-stream-prefix=T/s --decode-level=none T/doc.json` | 0.15 s on 12 MB scan, 0.28-0.35 s on 50 MB |
| write + structural | `qpdf in --update-from-json=T/update.json --object-streams=generate out` | 0.08-0.24 s (update.json holds only the replaced objects) |
| validate | `qpdf --check out` | 0.1-0.6 s after an image pass on files up to 50 MB at balanced/strong; 1.6 s on the 25 MB light output; 3.6 s on an unshrunk 50 MB scan (it decodes every stream) |

- Replacement and the structural pass run in **one** spawn; 3 spawns in total.
- Objects are replaced by object ID, so shared images stay shared (the exact thing `--optimize-images` breaks).
- With `--decode-level=none` each stream file is the original encoded bytes, so "replace only when smaller" compares true sizes.
- pdfcpu (option b) was not needed. One data point: `pdfcpu optimize` v0.16.4 gives text 0.632 / photos 1.000 / mixed 0.990 / scanreal 1.000 in 170-230 ms, i.e. the same as qpdf structural and no image work. Using it as a library would add a second PDF parser/writer for no gain.

## 3. Prototype

Files (lift as a package; `go vet` clean, no third-party modules):

| file | lines | content |
|---|---|---|
| `validate-compress\proto\compress\compress.go` | 202 | `Run(ctx, in, out, Level, Options) (Stats, error)`, `Levels`, worker pool, never-larger guard |
| `validate-compress\proto\compress\qpdf.go` | 158 | qpdf spawn (exit 3 = success with warnings), JSON v2 model, `resolve`, update writer |
| `validate-compress\proto\compress\placement.go` | 272 | page-tree walk with inherited `/Resources`, content tokenizer, CTM tracking through `q/Q/cm/Do` and nested forms |
| `validate-compress\proto\compress\image.go` | 340 | skip rules, JPEG/Flate decode, PNG + TIFF predictors, area-average downsample, JPEG encode |
| `validate-compress\proto\compress\proc_windows.go` | 34 | `CREATE_NO_WINDOW` for the child, peak working set (measurement only) |
| `validate-compress\proto\cmd\pdfcompress\main.go` | 48 | bench CLI |

Behaviour:
- **Effective DPI** comes from the largest size at which each image is drawn on any page. An image never seen in a content stream is assumed to fill the largest page. If any page content cannot be read (filter other than plain Flate), every image uses that assumption.
- **Downsample** only when effective DPI > target x 1.25; **replace** only when the new stream is <= 90% of the old.
- **Line art is never JPEG-encoded**: a Flate image that compresses below 35% of its raw size is kept as is.
- **Skipped untouched**: `/ImageMask`, `/Mask`, images used as `/SMask` or `/Mask`, `/SMask` with `/Matte`, `/Decode`, bits != 8, Indexed / CMYK / ICCBased N=4 / Lab / Separation, JPX / JBIG2 / CCITT / LZW / filter chains, DCT with `/DecodeParms`, CMYK JPEGs, images under 64x64.
- **Kept on replaced images**: `/ColorSpace` (including ICC profiles), `/SMask`, `/Intent`. Gray stays 1-component JPEG.
- **Never larger**: if the candidate is not smaller than the input, or the write or `--check` fails, the output is a byte copy of the input (`Stats.Mode = "original"`).

Resampler choice [MEASURED: `go test ./compress -bench . -benchtime 5x` in `validate-compress\exp\scalebench`], 3000x2000 -> 1500x1000:

| step | ms |
|---|---|
| `image/jpeg` decode 6 MP | 309 |
| own area-average (chosen) | 109 |
| `x/image/draw` CatmullRom | 825 |
| `x/image/draw` ApproxBiLinear | 67 |
| `image/jpeg` encode 1.5 MP | 36 |

Area averaging is 7.5x faster than CatmullRom, gives the same JPEG size (70,483 vs 70,850 B) and needs no module. Go's encoder always writes 4:2:0 (SOF0 sampling 0x22).

## 4. Measurements [MEASURED: `node bench.mjs light:200:85,balanced:150:75,strong:110:60 <fixtures> 5`]

**Build note.** Sizes, modes and integrity are from the final build. After the timed run I changed one rule (a stretched image is judged by its coarser axis); a full re-run (`results-recheck.json`) gave identical sizes on 27 of 33 rows and +0.1-0.3% on 6 (scan light, edge x3, scanreal light, scan50 light: 1 px larger images). Those 6 rows show the new size and re-verified PSNR; their timings and peak RSS are from the earlier run.

All 33 rows: `qpdf --check` exit 0, parses in pdfjs + mupdf + pdf-lib, text identical in pdfjs and mupdf, page geometry identical. Wall time includes all three qpdf spawns. Raw data: `validate-compress\results-final.json`, `results-final-png.json`, `results-jscmp.json`, `results-om.json`.

| fixture | in KB | level | out KB | ratio | wall ms (min-max) | Go peak MB | qpdf peak MB | images re-encoded | PSNR@96 | PSNR@200 |
|---|---|---|---|---|---|---|---|---|---|---|
| text | 97 | light | 62 | 0.636 | 946 (698-1264) | 8 | 9 | 0/0 | 99 | 99 |
| text | 97 | balanced | 62 | 0.636 | 1094 (878-1285) | 9 | 9 | 0/0 | 99 | 99 |
| text | 97 | strong | 62 | 0.636 | 624 (519-1088) | 8 | 9 | 0/0 | 99 | 99 |
| photos | 5979 | light | 417 | 0.070 | 1187 (916-1743) | 175 | 14 | 6/6 | 48.98 | 46.56 |
| photos | 5979 | balanced | 206 | 0.034 | 1781 (887-1931) | 171 | 13 | 6/6 | 45.72 | 43.57 |
| photos | 5979 | strong | 107 | 0.018 | 824 (791-984) | 168 | 11 | 6/6 | 41.86 | 40.78 |
| photos300 | 1159 | light | 478 | 0.412 | 594 (482-750) | 43 | 14 | 6/6 | 48.51 | 45.98 |
| photos300 | 1159 | balanced | 215 | 0.185 | 443 (409-483) | 41 | 12 | 6/6 | 45.44 | 43.26 |
| photos300 | 1159 | strong | 108 | 0.093 | 515 (417-880) | 39 | 11 | 6/6 | 41.40 | 40.27 |
| png | 7202 | light | 1546 | 0.215 | 558 (527-652) | 45 | 32 | 1/5 (3 line art, 1 mask) | 46.56 | 44.57 |
| png | 7202 | balanced | 1488 | 0.207 | 576 (558-692) | 45 | 32 | 1/5 | 45.52 | 43.31 |
| png | 7202 | strong | 1467 | 0.204 | 745 (565-991) | 37 | 32 | 1/5 | 41.22 | 40.16 |
| scan | 12171 | light | 7276 | 0.598 | 1149 (1043-1373) | 99 | 18 | 8/8 | 26.94 | 37.48 |
| scan | 12171 | balanced | 3691 | 0.303 | 2497 (1464-2930) | 90 | 12 | 8/8 | 38.76 | 27.91 |
| scan | 12171 | strong | 1717 | 0.141 | 1889 (951-3364) | 98 | 11 | 8/8 | 29.70 | 23.27 |
| mixed | 1382 | light | 254 | 0.184 | 1307 (1045-1553) | 50 | 18 | 2/4 (1 line art, 1 mask) | 51.50 | 49.77 |
| mixed | 1382 | balanced | 147 | 0.107 | 1074 (779-1223) | 48 | 17 | 2/4 | 47.75 | 46.01 |
| mixed | 1382 | strong | 108 | 0.078 | 891 (745-1075) | 48 | 13 | 2/4 | 45.44 | 44.33 |
| optimized | 257 | light | 257 | 1.000 | 859 (752-1211) | 40 | 14 | 0/8 (no gain) | 99 | 99 |
| optimized | 257 | balanced | 257 | 1.000 | 783 (708-918) | 35 | 14 | 0/8 (no gain) | 99 | 99 |
| optimized | 257 | strong | 160 | 0.624 | 942 (634-1684) | 33 | 11 | 8/8 | 41.50 | 41.09 |
| edge | 5130 | light | 3575 | 0.697 | 909 (751-1062) | 36 | 18 | 3/9 (6 skipped as risky) | 49.19 | 46.02 |
| edge | 5130 | balanced | 3374 | 0.658 | 1511 (947-1755) | 37 | 18 | 3/9 | 44.22 | 42.03 |
| edge | 5130 | strong | 3331 | 0.649 | 896 (515-1033) | 36 | 18 | 3/9 | 40.69 | 39.59 |
| realphoto | 5998 | light | 1279 | 0.213 | 2252 (1917-2436) | 78 | 15 | 9/9 | 41.05 | 43.78 |
| realphoto | 5998 | balanced | 596 | 0.099 | 1531 (1169-2123) | 73 | 13 | 9/9 | 40.62 | 39.74 |
| realphoto | 5998 | strong | 277 | 0.046 | 1602 (1205-2036) | 73 | 13 | 9/9 | 37.67 | 36.27 |
| scanreal | 7484 | light | 3867 | 0.517 | 1222 (1074-1861) | 94 | 28 | 6/8 (2 bitonal kept) | 29.76 | 41.39 |
| scanreal | 7484 | balanced | 2033 | 0.272 | 815 (651-879) | 89 | 19 | 6/8 | 42.22 | 33.15 |
| scanreal | 7484 | strong | 1099 | 0.147 | 710 (578-815) | 82 | 14 | 6/8 | 32.91 | 27.47 |
| **scan50** | 49797 | light | 24965 | 0.501 | 6583 (5742-8582) | 151 | 30 | 41/41 | 29.74 | 40.91 |
| **scan50** | 49797 | balanced | 12369 | 0.248 | 3820 (3326-4994) | 137 | 20 | 41/41 | 41.29 | 33.27 |
| **scan50** | 49797 | strong | 5911 | 0.119 | 3068 (2968-3604) | 131 | 14 | 41/41 | 33.03 | 27.56 |

Notes on reading the table:
- **PSNR on scans is a weak metric.** PSNR@96 for "light" on scans (27-30 dB) is lower than for "balanced" (39-42 dB), and a 1-pixel change in output size moved scan/light from 24.4 to 26.9 dB at 96 dpi and from 33.1 to 37.5 dB at 200 dpi [MEASURED]. The cause is [UNVERIFIED]; resampling phase against a noisy original is the likely one, and the earlier JS rows show the same pattern (scan imgpass/low 28.0). A 96-dpi crop of scanreal page 1, original vs light vs balanced (`validate-compress\png\cmp96.png`), shows no visible difference [MEASURED, visual]. Use realphoto / mixed / cases for quality numbers and the crops for scans.
- **Visual check** (`validate-compress\png\cmp.png`, scanreal page 1 rendered at 150 dpi, order: original, 150/75, 110/60, 96/60): 150/75 is hard to tell from the original, 110/60 is softer but fully readable 11-pt text, 96/60 is visibly blurred. That is why "strong" stops at 110 dpi.
- **Peak RSS** is the Go process and the largest qpdf child, reported separately. The Go process is still alive while qpdf writes and checks, so the worst case is the sum (at most 181 MB here: scan50 light). The Wails app adds its own baseline on top.

### 50 MB scan [MEASURED]
`validate-compress\fx\scan50.pdf` (generator `gen_scan50.py`): 41 distinct A4 300-dpi pages, 31 gray + 10 colour JPEG q85, 50,992,516 B, 41 image objects confirmed.

| level | out MB | ratio | wall median (min-max) | dump / images / write / check ms |
|---|---|---|---|---|
| light 200/85 | 25.5 | 0.501 | 6.6 s (5.7-8.6) | 347 / 4187 / 237 / 1642 |
| balanced 150/75 | 12.7 | 0.248 | 3.8 s (3.3-5.0) | 280 / 2180 / 170 / 610 |
| strong 110/60 | 6.1 | 0.119 | 3.1 s (3.0-3.6) | 278 / 2191 / 143 / 330 |

An earlier series under heavier machine load gave medians of 13.1 / 7.0 / 5.8 s (max 20 s), and `-workers 1` took 11 s at balanced. **Expect 3-7 s for a 50 MB scan on this 4-core PC, up to about 15 s when the machine is busy.** Time is dominated by Go's JPEG decoder (about 20 MP/s per core).

### Comparison with earlier engines (balanced-equivalent settings)
JS, Ghostscript and qpdf-native numbers are from `reports\local-engine-compress.md`, `spike-compress\results.json` and `qpdf-native\results.json`. No JS or Ghostscript rows exist for realphoto / scanreal.

| fixture | Go + qpdf 150/75 | JS imgpass rec 150/75 (mozjpeg) | Ghostscript WASM /ebook | qpdf native `--optimize-images` q75 |
|---|---|---|---|---|
| text | 0.636, 0.6-1.1 s | 0.982, 0.2 s + 2.1 s init | 0.399, 1.9 s (PSNR 83: re-rendered) | 0.636, 0.3 s |
| photos | 0.034, 1.4-1.8 s | 0.027, 1.8 s + 0.9 s init | 0.548, 5.3 s | 0.433, 5.6 s |
| photos300 | 0.185, 0.44 s | 0.142, 0.9 s | 1.603, 2.9 s | 0.779, 0.8 s |
| png | 0.207, 0.58 s | 0.205, 0.6 s + 1.2 s init | 0.215, 2.6 s (PSNR 28) | 0.185, 1.3 s (JPEGs line art) |
| scan | 0.303, 0.9-2.5 s | 0.213, 7.8 s + 1.7 s init | 0.241, 1.9 s | 0.965, 3.7 s |
| mixed | 0.107, 0.5-1.1 s | 0.102, 1.0 s + 1.8 s init | 0.423, 5.5 s, **geometry changed** | **2.397**, 3.6 s |
| optimized | 1.000 | 1.000 | 0.980 | 1.000 |
| edge | 0.658, 0.5-1.5 s | 0.654, 0.6 s + 1.3 s init | 0.040, 4.5 s (flattens risky images) | 0.320, 0.9 s |
| peak RSS | 33-175 MB (Go) + 11-32 MB (qpdf) | 105-324 MB | 123-189 MB | not measured |

- Same reductions as the JS pass within a few points, except noisy scans (0.303 vs 0.213), where mozjpeg's trellis/optimised Huffman beats Go's baseline encoder. This is the only place the baseline is measurably weaker, and it still meets the requirement.
- At the JS pass's exact settings (220/85, 150/75, 96/60; `results-jscmp.json`) the Go ratios are 0.081 / 0.034 / 0.015 on photos vs JS 0.077 / 0.027 / 0.012, and 0.212 / 0.107 / 0.074 on mixed vs 0.194 / 0.102 / 0.064.

### Robustness [MEASURED]
- `spike-orient-merge\fx` at balanced (`results-om.json`): a4-portrait, annots, annots2, cropbox, inherited, landscape, mixed, nocontents, outlines, rot, shared, text2000, big all pass check + parse + text + geometry, PSNR 99. Tiny files come back as the original (object-stream overhead exceeds the gain), 0.2-0.4 s.
- **big.pdf** (40 MB, 200 images that are already optimal): 5.5 s (4.8-7.1) to conclude "no gain" for all 200 and return structural-only at 1.000.
- **text2000.pdf**: 23.7 s (22.1-24.3), ratio 0.665. Every qpdf operation on this file takes 9-12 s by itself (`qpdf in out`: 9.0 s; `--check`: 11.8 s), so three spawns cost ~25 s. The JSON dump is 7.2 MB for 4,005 objects because each page carries a very long `/Font` resource dictionary [MEASURED]; that this is what makes qpdf slow is [UNVERIFIED]. After this run I added an early exit when a file has no images (not re-timed); it targets the 1.9 s of Go time, not the three qpdf spawns.
- **Encrypted**: user-password files fail fast with `qpdf: ... invalid password` (exit 2, 70-165 ms) and no output. Owner-password-only files are processed and **the output stays encrypted** with the same permissions (`--show-encryption`).
- **Targeted code paths** (`fx\cases.pdf`, generator `gen_cases.py`, all three levels, all 10 pages verified in three page ranges): PNG predictor 15 with all five row filters, TIFF predictor 2 gray, image inside a Form XObject with `/Matrix`, soft `/SMask`, ICCBased N=3, one image drawn at two sizes (larger wins), `/UserUnit 2`, image never drawn (kept at full pixel size), rotated placement, `/SMask` with `/Matte` (skipped). Output image dimensions match the expected DPI maths; minimum PSNR@200 is 41.3 dB at balanced and 36.3 dB at strong.

## 5. Proposed levels

| level (UI name) | target DPI | JPEG quality | structural flags | intent |
|---|---|---|---|---|
| Light ("Ringan") | 200 | 85 | `--object-streams=generate` | print quality; only touches images above 250 dpi or encoded well above q85 |
| Balanced ("Seimbang", default) | 150 | 75 | same | screen and office printing |
| Strong ("Kuat") | 110 | 60 | same | e-mail size; scanned 11-pt text still readable |

Expected output size as a fraction of the input [MEASURED on the fixtures above]:

| document type | Light | Balanced | Strong |
|---|---|---|---|
| text / vector only | 0.64 (lossless) | 0.64 | 0.64 |
| high-res photos (300-500 dpi) | 0.07-0.41 | 0.03-0.19 | 0.02-0.09 |
| real photos, mixed resolutions | 0.21 | 0.10 | 0.05 |
| 300-dpi scans (gray / colour JPEG) | 0.50-0.60 | 0.25-0.30 | 0.12-0.15 |
| mixed text + shared images | 0.18 | 0.11 | 0.08 |
| screenshots / line art (lossless PNG-style) | 0.21 | 0.21 | 0.20 (line art untouched) |
| already optimised (150 dpi, q75) | 1.00 (original returned) | 1.00 | 0.62 |
| bitonal scans, CMYK, Indexed | about 1.00 (skipped by design) | about 1.00 | about 1.00 |

A truly lossless level is what all three levels already do on files without eligible images. Whether "Light" should instead be strictly lossless (structural only, ~0% on image PDFs) is a product decision for the human reviewer; the code supports it with `DPI: 0`.

## VERDICT

**Baseline passes with the following minimal addition:** a pure-Go image pass (stdlib only, no cgo, no extra module, +0 MB distribution beyond the Go binary) driven through qpdf JSON v2. qpdf remains the only PDF engine; native `--optimize-images` and `--recompress-flate` are not used.

- Compression effectiveness: equal to the earlier JS pass on photos / mixed / line art, about 9 points behind on noisy scans.
- Speed: 0.4-2.5 s for 1-12 MB files, 3-7 s for a 50 MB scan.
- Integrity: 33/33 fixture rows plus 13 structure fixtures plus 10 targeted cases pass check, three parsers, text and geometry.
- Memory: Go 33-175 MB peak on image files (8 MB on text), qpdf 9-32 MB peak.
- Never larger than the input.

## IMPLEMENTATION NOTES

1. **Lift `validate-compress\proto\compress\` as `internal/compress`.** Public surface: `compress.Run(ctx, in, out, compress.Levels["balanced"], compress.Options{Qpdf: path})` returning `Stats` (`InSize`, `OutSize`, `Mode`, counts, skip reasons, phase timings). Drop `trackPeak` / `PeakMB` / `Stats.QpdfPeakMB` (measurement only); keep `hideWindow`.
2. **qpdf invocations** (exactly these):
   - `qpdf <in> --json-output --json-stream-data=file --decode-level=none --json-stream-prefix=<tmp>/s <tmp>/doc.json`
   - `qpdf <in> --update-from-json=<tmp>/update.json --object-streams=generate <tmp>/out.pdf` (omit `--update-from-json` when nothing was replaced)
   - `qpdf --check <tmp>/out.pdf`
   - Exit 0 and 3 are success; exit 2 is failure. `--password=<pw>` is prepended when set. Paths go to qpdf with forward slashes.
3. **update.json format**: `{"qpdf":[{"jsonversion":2},{"obj:5 0 R":{"stream":{"datafile":"<abs path>","dict":{...}}}}]}`. The dict is the original dict with `/Filter`, `/Width`, `/Height` replaced and `/DecodeParms` removed; qpdf computes `/Length`.
4. **qpdf JSON value encoding** used by the code: names are `"/Name"`, references `"N G R"`, strings `"u:..."` / `"b:..."`. `document.array()` must return the reference itself for a single non-array value (a `/Contents` that is one stream); that was the one bug found while prototyping.
5. **Constants** in `compress.go`: `Threshold 1.25`, `MinGain 0.90`, `MinPixels 64*64`, `LineArt 0.35`, `MaxWorkers 4`. Workers default to `min(NumCPU, 4)`; each holds one decoded image.
6. **Temp files**: one `pdfcompress-*` directory from `os.MkdirTemp("")`, i.e. under `%TMP%`, removed with `defer` (0 left behind after all runs here). It briefly holds a full copy of all stream data plus the candidate output (about 2x the input size on disk).
7. **Progress / cancel**: `Run` honours `ctx` (qpdf is started with `exec.CommandContext`, workers stop taking jobs). There is no progress callback yet; the natural hook is the `st.Images++` block in `imagePass`.
8. **Tests to carry over**: `gen_cases.py` + `gen_scan50.py` (need the venv in `scratchpad\native\venv`) produce `fx\cases.pdf` and `fx\scan50.pdf`; `bench.mjs` runs levels x fixtures and calls the shared `spike-compress\verify.mjs`. The prototype has no Go unit tests; `unfilterPNG`, `scalePlane`, `walkContent` and `placement.dpi` are the pure functions worth table tests.
9. **Bundle** `qpdf.exe` + `qpdf30.dll` + the MSVC runtime DLLs from `qpdf-12.4.3-msvc64\bin` (8.9 MB for the whole folder; `fix-qdf.exe` and `zlib-flate.exe` are not needed).

## RISKS

- **Three qpdf spawns multiply qpdf's own slow cases.** text2000.pdf takes ~24 s because each spawn takes 9-12 s. Cheapest mitigation if it matters: skip `--check` when the write exited 0, or make it optional.
- **Already-optimal image-heavy files cost time for nothing** (big.pdf: 5.5 s to return ratio 1.000). Every image must be decoded and re-encoded to learn there is no gain.
- **Go's JPEG encoder is baseline-only** (no optimised Huffman, no progressive, fixed 4:2:0). Scans come out about 40% larger than mozjpeg at the same settings (0.303 vs 0.213). 4:2:0 softens coloured text edges inside photos slightly at "Light".
- **Recompressing JPEG is generational loss, but repeated runs are stable.** Running each level again on its own output (scanreal, realphoto, 4 generations) re-encodes 0 images and returns the file unchanged from the second run on [MEASURED]. Going down the levels in sequence (light, then balanced, then strong) does re-encode each time [UNVERIFIED, by design].
- **Line-art heuristic is a single threshold** (Flate ratio < 0.35). A noisy screenshot above it gets JPEG-encoded; a very smooth photo stored as Flate below it is kept lossless (missed saving, never damage). Line art that arrives as JPEG is treated like any photo.
- **Not handled, so no saving**: bitonal scans (1-bit Flate / CCITT / JBIG2), CMYK, Indexed, JPX, inline images, images drawn only from annotation appearance streams, patterns or Type 3 fonts (those fall back to the full-page assumption rather than being skipped).
- **Placement is "largest use wins" and ignores clipping.** An image drawn huge but mostly clipped keeps more pixels than needed (lost saving, not damage). A stretched image is judged by its coarser axis.
- **Metadata `/ID` changes and owner-password encryption is preserved** by qpdf defaults. Whether to keep or strip encryption (`--decrypt`) is a product decision.
- **Memory scales with image size, not file size.** A 600-dpi A3 colour page is 70 MP, so roughly 100-200 MB decoded per worker by arithmetic [UNVERIFIED]; nothing larger than A4 at 300 dpi was measured.
- **Timings are from a shared, busy machine**; the spread between min and max is up to 2x.
- **PSNR was computed on the first 4 pages only** by the shared helper (all pages for `cases.pdf`); scan quality rests on two visual crops of one page plus those numbers.
