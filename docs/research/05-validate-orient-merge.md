# Validation: Orientation + Merge on the baseline (native qpdf 12.4.3 driven from Go)

Scope: targeted validation only. Engine = `qpdf.exe` 12.4.3 (msvc64) spawned from Go 1.27.3 (stdlib only, no cgo). Prototype: `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\validate-orient-merge\pdfk\` (735 lines Go, builds to `validate-orient-merge\pdfk.exe`). Verification: existing `spike-orient-merge\native\vsum.mjs` (pdf.js render, marker bbox, text angle/size, annotation rects, link destinations, fields, outlines), `qpdf --check`, `pdfcpu validate`. Timings are medians of 5 runs unless a row says "single run" or "n=3", measured inside the Go wrapper, with other agents running concurrently. Peak RSS figures cover the last qpdf call of an operation only (the write step, not the JSON dump).

## 1. Summary

| Feature | Baseline result | Note |
|---|---|---|
| Orientation R (`--rotate`) | PASS | Lossless, 1 qpdf call |
| Orientation F via F1 (blank + `--overlay`) | FAIL | Internal links dangle, field renamed, doc-level data lost |
| Orientation F via F2 (qpdf JSON patch from Go) | PASS on all 10 fixtures | ~250 lines Go, no new dependency |
| F3 (pdfcpu library) | not evaluated | F2 passed, so not needed |
| Merge, page-level order + per-page rotation | PASS | 1 qpdf call; outlines are dropped (see 3.2) |
| Encrypted inputs | PASS | Clear error, per-file password works, never silent garbage |
| Non-ASCII paths, long paths, argfile, atomic output, cancel | PASS | Long paths need a `\\?\` prefix |

## 2. Orientation

### 2.1 Option R: `qpdf in --rotate=+90:<pages> out` [MEASURED]

- All fixtures OK; text angle becomes 90, page box swaps, annotations stay over their targets (`coversGreen` on annots.pdf), fields/links kept. Command: `pdfk rotate <in> <out> +90 portrait`.
- Content appears sideways (that is the definition of R). Size change: -291 to +81 bytes on small fixtures; big.pdf 40,111,827 -> 40,109,571.
- Owner-only encrypted input without password: works, and the output **stays encrypted** (R=6) unless `--decrypt` is added.

### 2.2 Option F1: blank target-size PDF + `--overlay` [MEASURED] -> rejected

Commands: `qpdf blank.pdf --overlay src.pdf -- out.pdf` (a) and `qpdf src.pdf --pages blank.pdf 1 src.pdf 2-z -- --overlay src.pdf --from=1 --to=1 -- out.pdf` (b).

| Check | F1a (blank primary) | F1b (source primary) |
|---|---|---|
| Upright, scale 0.707, centred | yes | yes |
| /Rotate 90/270/180 and CropBox with non-zero origin | handled correctly | handled |
| Annotation rects follow content | yes | yes |
| Internal link destinations | **dangling** ("reference does not point to a /Page") | **dangling** |
| Form field names | kept | **renamed** `name` -> `name+1` |
| Title/Author/outlines/page labels | **lost** | kept |
| Content becomes a Form XObject | yes | yes |

qpdf does scale-to-fit and centre the overlay by itself, but link fidelity fails, so F1 does not "work well".

### 2.3 Option F2: qpdf JSON v2 patch from Go [MEASURED] -> works

Flow (`pdfk\orient.go`, `FitPages`):
1. `qpdf --json=2 --json-key=pages --json-key=qpdf --json-stream-data=none in.pdf` (no stream data, so small even for 40 MB).
2. Go resolves MediaBox/CropBox/Rotate through `/Parent` (qpdf does **not** push inherited attributes into the dump), computes for visible box `[x0 y0 w h]`: `s = min(w/h, h/w)`, `tx = (h - s*w)/2 - s*x0`, `ty = (w - s*h)/2 - s*y0`.
3. Patch = two new streams (`q s 0 0 s tx ty cm x0 y0 w h re W n` and `Q`) wrapped around the existing `/Contents`, `/MediaBox` = `/CropBox` = `[0 0 h w]`, Trim/Bleed/Art removed, `/Rotate` untouched, annotation `/Rect /QuadPoints /L /Vertices /CL /InkList` transformed with the same matrix.
4. `qpdf in.pdf --update-from-json=patch.json out.pdf`.

Results (`pdfk fit <in> <out> all`, then `vsum.mjs`):

| Fixture | Result |
|---|---|
| a4-portrait, landscape | Page swapped, upright, red marker 60 -> 42 px (0.707), font 11 -> 7.78, ink bbox centred (224 px margin both sides) |
| rot (90/270/180 compensated) | Upright, `/Rotate` kept, visual size swapped |
| cropbox (crop origin 50,100; media origin 100,200; crop + rot90) | Upright, centred, junk outside CropBox stays hidden (clip) |
| inherited (MediaBox + Rotate on parent) | Correct |
| shared (shared content streams, 20 pages) | Correct, size 194,992 -> 197,612 |
| nocontents | Correct (empty page stays empty) |
| annots | URI link still covers green marker; internal links still resolve to p2 / p3; fields `name=Alice`, `agree` intact; Title/Author kept |
| outlines | 3 outline entries still point to p1-p3; page labels `i,1,2` kept |
| mixed, selection `all` / `portrait` / `landscape` / `1,4` | Only the selected pages change; rot90/rot270 pages detected as landscape; square page skipped |
| enc-user-qpdf-aes256 | Without password: `PASSWORD` error; with password: OK |

- `qpdf --check`: clean on all outputs. `pdfcpu validate -m strict`: "validation ok" on 7 of 7 tested.
- Text still extractable everywhere (text column in vsum output).
- Size impact: +233 to +920 bytes on small fixtures; big.pdf +24,006 bytes (0.06%); text2000 +8%.
- Applying F twice returns the page size to the original but the content is now 0.5x (0.707 squared). F is not reversible; R is.

### 2.4 Visual-orientation detection [MEASURED]

`pdfk info`: orientation = CropBox intersect MediaBox, swapped when `/Rotate` is 90/270; tolerance 0.5 pt gives `S` for square. Correct on mixed.pdf (P,L,P,L,L(r90),L(r270),S), cropbox.pdf (P,P,L) and inherited.pdf (L,L via parent).

### 2.5 Timings [MEASURED]

| Operation | big.pdf (40 MB, 200 p) | text2000.pdf (9 MB, 2000 p), n=3 |
|---|---|---|
| `--show-npages` | 51 ms | 124 ms |
| `info` (JSON dump + parse) | 191 ms | about 8-10 s (single run) |
| R, all pages (prototype: inspect + rotate = 2 qpdf calls) | 728 ms | 15.1 s |
| F2, all pages (prototype: 3 qpdf calls) | 1,214 ms | 17.5 s |
| Peak RSS of the qpdf process | 11 MB | 40 MB |

The prototype CLI re-inspects on every call. In the app the geometry is read once when the file is opened, so R is one qpdf call and F is one or two.

## 3. Merge

### 3.1 Invocation [MEASURED]

`pdfk merge out.pdf spec.json` builds this (passed through an `@argfile`, one argument per line):

```
--empty
--pages
--file=A.pdf
--range=3
--file=B.pdf
--password=...        (only if needed)
--range=1
--file=A.pdf
--range=1
--file=B.pdf
--range=2-3
--
--rotate=+90:3        (page numbers refer to the OUTPUT document)
<out>.tmp
```

- The same file may appear several times; arbitrary order and reverse ranges work.
- `--rotate` after `--pages` addresses output page numbers (verified: output page 3 rotated).
- Extracting one page from a 3-page file gives 1 page object, 2,953 bytes (no unselected pages dragged along).

### 3.2 Fidelity (A = annots.pdf, B = annots2.pdf, O = outlines.pdf; order A3, B1, A1+90, B2, B3, O2, O1) [MEASURED]

| Aspect | `--empty` | first file as primary |
|---|---|---|
| Page order / rotation | correct | correct |
| Internal link, target page included | follows the page (B1 -> p4, p5; A1 -> A3 now p1) | same |
| Internal link, target page not included | dead link (dest is not a page; `--check` clean; pdf.js loads the file; click behaviour in viewers [UNVERIFIED]) | same |
| Form fields | all kept with values; name collision renamed (`name`, `name+1`) | same, primary keeps the original name |
| Outlines | **all dropped** | primary's kept, including entries for removed pages (dangling) |
| Title/Author/Producer | none | primary's |
| Page labels | carried per page (mixed, e.g. `"", "", ..., "1", "i"`) | same |
| Encryption of output | none | inherits primary's (owner-only AES-256 primary -> output R=6) |

### 3.3 Why the 4-file merge took 8.9 s [MEASURED]

| Run | Time | n |
|---|---|---|
| `--empty --pages big.pdf --` | 373 ms (351-459), peak RSS 12.4 MB | 5 |
| `--empty --pages text2000.pdf --` | 7,834 ms (7,698-9,346), peak RSS 61.8 MB | 5 |
| 4-file merge (big + text2000 + annots + outlines), default flags | 9,034 ms (7,606-10,155), peak RSS 66.5 MB | 5 |
| 4-file merge, `--remove-unreferenced-resources=no --decode-level=none` | 8.6 s | 3 |
| `qpdf text2000.pdf out` (no merge at all) | 7.2 s | single run |
| `qpdf --check text2000.pdf` | 9.3 s | single run |
| `--empty --pages text2000.pdf 1-10 --` | 7.6 s | single run |
| same file after `--object-streams=generate`, rewrite | 1.2 s | single run |
| first 250 / 500 / 1000 pages of it, rewrite | 1.2 / 1.9 / 4.3 s | single run |
| control: big.pdf x10 written with `--object-streams=disable` (2000 pages, 2403 loose objects, ordinary page dicts, 41 MB), `--empty --pages` | 2,634 ms (2,213-2,918), peak RSS 27.7 MB | 5 |

- The time is the **read/parse of text2000.pdf alone** (2000 pages, 4004 loose objects, 60 font entries per page dict, written by pdf-lib without object streams). It is linear in page count (about 3.9 ms per page) and is paid even when only 10 pages are selected.
- The control file (same page count, loose objects, small page dicts) costs about 1.3 ms per page, so roughly two thirds of the text2000 cost comes from its oversized page dictionaries and one third is the general cost of 2000 loose pages.
- It is not `--empty`, not object-stream generation, not stream recompression. `--stream-data=preserve`, `--decode-level=none`, `--compress-streams=n`, `--object-streams=preserve|disable`, `--remove-unreferenced-resources=no` each stayed within 7.8-8.4 s on that file.
- Root cause inside qpdf is [UNVERIFIED] (likely per-token file I/O on loose dictionaries; the same content inside object streams parses 6x faster).
- pdfcpu `optimize` on the same file: 2.2 s (single run), so this is qpdf-specific.

Flag comparison on a realistic image-heavy merge (big.pdf forward + big.pdf reversed + annots + outlines, 406 pages, 40.3 MB out), n=5:

| Flags | Median | Peak RSS | Output bytes |
|---|---|---|---|
| (default) | 385 ms | 14.9 MB | 40,304,225 |
| `--remove-unreferenced-resources=no` | 322 ms | 14.9 MB | 40,304,225 |
| `--stream-data=preserve` | 406 ms | 14.9 MB | 40,304,225 |
| `--decode-level=none` | 351 ms | 14.4 MB | 40,304,225 |
| `--object-streams=generate` | 383 ms | 15.0 MB | 40,128,799 |
| `--object-streams=disable` | 359 ms | 14.9 MB | 40,304,225 |
| `--compress-streams=n --decode-level=none` | 412 ms | 14.9 MB | 40,304,225 |

Differences are inside run-to-run noise (min-max spread 290-665 ms). No flag set is measurably faster; use defaults.

Fragmented order (what a page-reorder UI produces): big.pdf and its fitted copy interleaved page by page, 400 `--file=` switches, 28 pages rotated: 604 ms (498-629), peak RSS 16.7 MB, 400 pages, 80.4 MB out, `--check` clean.

### 3.4 Encrypted and bad inputs [MEASURED]

| Case | Behaviour |
|---|---|
| User-password file, no / wrong password (`--show-npages`, merge, fit) | exit 2, stderr `<file>: invalid password`; wrapper returns `ErrPassword`; no output file, no temp file left |
| Per-input `--password=` inside `--pages` (qpdf AES-256 + @cantoo-encrypted, both in one merge) | OK, output unencrypted, `--check` clean |
| Owner-only encrypted (AES-256, RC4-128, cantoo) with no password | opens and merges; output unencrypted |
| Truncated file / not a PDF | exit 2, `file is damaged` / `can't find PDF header`; no output |
| Page out of range | exit 2, `number 9 out of range` |

Exit code 3 (warnings, output written): a copy of annots.pdf with a broken `startxref` gives raw exit 3 ("Attempting to reconstruct cross-reference table"); merge and fit both complete, write the output and set `Warnings=true`.

Owner-only encrypted input without password: fit works and, like rotate, the output stays encrypted (R=6).

### 3.5 Windows specifics [MEASURED]

- `@argfile` (UTF-8, one argument per line) works, including paths with spaces, `é ü 日本語 файл`, curly quotes, `&` and `%`. Unicode also works as a direct argv.
- Path of 386 chars: qpdf fails with "No such file or directory" even though `LongPathsEnabled=1` (qpdf.exe is not long-path aware). With a `\\?\` prefix on input and output it works for merge, fit, rotate and npages (`LongPath()` in `pdfk\qpdf.go`).
- Atomic output: qpdf writes `.<name>.<pid>.tmp` beside the target, then `os.Rename`; on any error the temp file is removed.
- Cancellation: `exec.CommandContext` kill after 1.5 s of a 7 s merge left no qpdf process, no temp output and no argfile.
- `--job-json` was not needed; the argfile covers long command lines.
- Peak RSS is read with `K32GetProcessMemoryInfo` on the child handle (stdlib `syscall` only).

## 4. Orientation definition: trade-offs for the human decision

| | R (rotate view) | F (fit to swapped page) |
|---|---|---|
| What the user sees | Page turned 90 degrees, content sideways | Page becomes landscape/portrait, content upright, 70.7% size on A4/Letter, margins left/right or top/bottom |
| Fixes a sideways scan | yes | no |
| Makes a portrait document landscape-shaped for printing/slides | no (content sideways) | yes |
| Lossless / reversible | yes, exactly | content vector-lossless but shrinks each time; not reversible |
| Implementation | 1 qpdf flag | ~250 lines Go + 2 qpdf calls |
| Risk | none found | odd content streams, annotation types not covered (see RISKS) |
| big.pdf time | 0.26 s for the qpdf call alone (earlier bench), 0.73 s in the prototype | 1.2 s in the prototype (3 calls); fewer calls with cached geometry [UNVERIFIED how much] |

**Recommendation (for human sign-off):** ship both, with **F as the default** meaning of "change orientation".

- The stated requirement is portrait <-> landscape "preserving proportions, readability, content integrity". Only F keeps the text readable without turning the page; R leaves it sideways.
- R costs one qpdf flag, is exactly reversible, and is the only fix for a sideways scan, so it should stay available as a separate "Rotate 90 left / right" action.
- Suggested wording: "Change page orientation (content stays upright, scaled to fit)" = F; "Rotate pages" = R.
- Tell the user that F shrinks content to about 71% on A4/Letter and that repeating it does not restore the original size.
- The alternative is R only: zero custom PDF code, but it does not meet "readability" for a normal upright document.

Page selection (all / only portrait / only landscape / explicit list) works identically for both.

## VERDICT

**Baseline passes with the following minimal addition:** Option F needs about 250 lines of pure-Go code (`orient.go`) that patches the PDF through qpdf's own JSON interface. No extra library, no cgo, no second engine. Option R and Merge pass on plain qpdf CLI. F1 (overlay) is rejected; pdfcpu was not needed.

## IMPLEMENTATION NOTES

Files to lift (all under `D:\ClaudeCode\temp\claude\s\661364646087\scratchpad\validate-orient-merge\pdfk\`):

- `qpdf.go`
  - `Run(ctx, args)`: UTF-8 `@argfile`, `CREATE_NO_WINDOW`, exit-code mapping (0 ok, 3 ok + warnings, 2 error), `ErrPassword` when stderr contains `invalid password`, peak RSS.
  - `RunToFile(ctx, out, mk)`: temp file beside target, rename on success, delete on error/cancel.
  - `LongPath(p)`: adds `\\?\` for absolute paths of 248+ chars.
- `orient.go`
  - `Inspect(ctx, in, pw) []PageGeom`: visual box, rotate, `P/L/S` per page. Call once per opened file and cache.
  - `SelectPages(geoms, "all"|"portrait"|"landscape"|"1,3-5")`.
  - `RotatePages(ctx, in, out, pw, +90|-90, pages)`: `qpdf in --rotate=+90:1,3 out`.
  - `FitPages(ctx, in, out, pw, pages)`: JSON patch as in 2.3. It currently re-runs the dump; pass the cached `doc` in instead to save one qpdf call.
- `merge.go`
  - `MergeSpec{Items []MergeItem{File, Password, Page, Rotate}}`, `mergeArgs` (groups consecutive pages of one file into `--range=`, emits `--rotate=+N:<output pages>`), `Merge`, `NPages` (`--show-npages`, 50-125 ms).
- `main.go`: CLI harness only (`PDFK_REPEAT`, `PDFK_TIMEOUT_MS`); not for the app.

Recommended exact invocations:

- Merge: `--empty --pages --file=F1 [--password=P] --range=R1 ... -- [--rotate=+90:N,...] OUT` with default write flags.
- Rotate: `[--password=P] IN --rotate=+90:PAGES OUT`.
- Fit: `--json=2 --json-key=pages --json-key=qpdf --json-stream-data=none IN`, then `IN --update-from-json=PATCH OUT`.
- Page count on add: `--show-npages IN`.

Details that matter:

- qpdf JSON does not push inherited page attributes; walk `/Parent` for MediaBox, CropBox, Rotate.
- Set `/CropBox` explicitly on a fitted page, otherwise an inherited CropBox would still apply.
- Decode the dump with `json.Decoder.UseNumber()` so untouched numbers round-trip unchanged.
- New objects in the patch use ids above `maxobjectid`; streams are `{"stream":{"dict":{},"data":<base64>}}`.
- The prototype adds `--decrypt` whenever a password was supplied (single-file ops). Without it, R/F output keeps the input's encryption. Pick one behaviour deliberately.
- With `--empty` the merged file has no outlines and no Title; tell the user or accept it.
- Show a progress/cancel UI for any qpdf call: parse time can reach several seconds on pathological inputs (3.3), and no flag avoids it.
- Ship the DLLs that sit beside `qpdf.exe` in the official `bin` folder together with it [UNVERIFIED which are strictly required].

## RISKS

- **F on unusual pages** [UNVERIFIED]: content streams with unbalanced `q`/`Q` could escape the wrapper matrix; `/UserUnit` is ignored; link `/Dest [page /XYZ x y]` coordinates pointing into a fitted page are not transformed (the jump lands slightly off); annotation border widths, `/RD` and free-text callout styling are not scaled. None of these occur in the fixtures.
- **F only tested on generated fixtures.** No real-world scanner/Word/browser PDFs were used (downloads are out of scope). A manual check on a handful of the user's own files is advisable before release.
- **Slow parse of documents with thousands of loose page objects**: 1.3 ms per page with ordinary page dicts, 3.9 ms per page on text2000.pdf (about 8 s for 2000 pages). Paid on every qpdf call that opens the file; cause inside qpdf not identified. A 200-page document stays under 1 s.
- **Merge drops outlines** with `--empty`; using a primary file instead keeps one file's outlines but leaves dangling entries and inherits its metadata/encryption.
- **Dead internal links** remain when a link's target page is not part of the merge (harmless, but not removed).
- **Field renaming** (`name+1`) on collisions changes field names seen by form-processing software.
- **Passwords** go into a temp argfile in `%TEMP%` (deleted after the run); non-ASCII passwords were not tested.
- Timings were taken while other benchmarks ran on the same machine; spreads of up to 2x between min and max were seen.
