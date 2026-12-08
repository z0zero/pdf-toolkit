// payload sizes: raw / gzip -9 / brotli q11
import { readFileSync, existsSync } from 'node:fs';
import { gzipSync, brotliCompressSync, constants } from 'node:zlib';
const groups = {
  'mupdf 1.28.6': ['node_modules/mupdf/dist/mupdf-wasm.wasm', 'node_modules/mupdf/dist/mupdf-wasm.js', 'node_modules/mupdf/dist/mupdf.js'],
  '@okathira/ghostpdl-wasm 1.1.0 (gs 10.06.0)': ['node_modules/@okathira/ghostpdl-wasm/dist/gs.wasm', 'node_modules/@okathira/ghostpdl-wasm/dist/gs.js'],
  '@jspawn/ghostscript-wasm 0.0.2 (gs 9.56.0)': ['node_modules/@jspawn/ghostscript-wasm/gs.wasm', 'node_modules/@jspawn/ghostscript-wasm/gs.js'],
  '@neslinesli93/qpdf-wasm 0.3.1 (qpdf 12.2.0)': ['node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm', 'node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.js'],
  '@jspawn/qpdf-wasm 0.0.2 (qpdf 11.0.0)': ['node_modules/@jspawn/qpdf-wasm/qpdf.wasm', 'node_modules/@jspawn/qpdf-wasm/qpdf.js'],
  'qpdf-wasm 0.1.0 (pthreads)': ['node_modules/qpdf-wasm/qpdf.wasm', 'node_modules/qpdf-wasm/qpdf.js'],
  '@jsquash/jpeg 1.6.0 enc': ['node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm', 'node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.js'],
  '@jsquash/jpeg 1.6.0 dec': ['node_modules/@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm', 'node_modules/@jsquash/jpeg/codec/dec/mozjpeg_dec.js'],
  '@cantoo/pdf-lib 2.11.1 (dist min, unshaken)': ['node_modules/@cantoo/pdf-lib/dist/pdf-lib.min.js'],
  'pdf-lib 1.17.1 (dist min, unshaken)': ['node_modules/pdf-lib/dist/pdf-lib.min.js'],
  'fflate 0.8.4 (umd)': ['node_modules/fflate/umd/index.js'],
  'jpeg-js 0.4.4': ['node_modules/jpeg-js/lib/encoder.js', 'node_modules/jpeg-js/lib/decoder.js'],
  'pdfjs-dist 6.5.438 (min + worker min)': ['node_modules/pdfjs-dist/build/pdf.min.mjs', 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'],
};
console.log('| payload | raw KB | gzip KB | brotli KB |\n|---|---|---|---|');
for (const [name, files] of Object.entries(groups)) {
  let raw = 0, gz = 0, br = 0;
  for (const f of files) { if (!existsSync(f)) { console.log('missing', f); continue; } const b = readFileSync(f); raw += b.length; gz += gzipSync(b, { level: 9 }).length; br += brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24 } }).length; }
  console.log(`| ${name} | ${(raw / 1024).toFixed(0)} | ${(gz / 1024).toFixed(0)} | ${(br / 1024).toFixed(0)} |`);
}
