// Copies the pdf.js runtime data (CMaps, standard fonts, wasm decoders, ICC) into
// public/pdfjs so everything is served locally by the Wails asset server (no CDN).
import { cpSync, rmSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "pdfjs-dist");
const dst = join(root, "public", "pdfjs");
rmSync(dst, { recursive: true, force: true });
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  cpSync(join(src, dir), join(dst, dir), {
    recursive: true,
    // quickjs is only for PDF scripting (sandbox), which thumbnails never use.
    filter: (p) => !/quickjs|LICENSE|nowasm_fallback/i.test(p),
  });
}
console.log("pdfjs assets ->", dst, readdirSync(dst).join(", "));
