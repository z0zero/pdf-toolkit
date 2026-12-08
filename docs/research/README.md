# Research log

Scope (final, 2026-12-08): **local-only personal Windows 11 app**. Baseline stack fixed by the owner: **Wails + Go + vanilla TypeScript + qpdf**. No Rust / MSVC / .NET installs. Hosting and broad desktop-framework research were cancelled; only targeted validation of the baseline continues.

| File | Status |
|---|---|
| 01-existing-solutions.md | Complete (old web scope; UX findings still relevant) |
| 02-pdf-engines-wasm.md | Complete (old web scope; engine/licence findings still relevant; not independently verified) |
| 03-compress-wasm-results-partial.md | Partial results table of JS/WASM compression engines |
| spikes/compress, spikes/orient-merge | Scripts from interrupted spikes (fixtures are generated, not committed) |
| spikes/qpdf-native | Native qpdf 12.4.3 benchmark on the fixtures (`bench.mjs`, `results.json`) |

Key native qpdf findings: spawn ~75–115 ms; structural pass saves ~37% on text PDFs and ~0% on image PDFs; `--optimize-images` re-encodes but does not downsample, so a Go image pass is being validated for Compress.
