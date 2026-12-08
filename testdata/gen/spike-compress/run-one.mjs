// node run-one.mjs <engine> <variant> <fixture-name>   -> writes out/<fixture>.<engine>.<variant>.pdf, prints JSON row
// Each run is its own process so WASM crashes are isolated and maxRSS is per-run.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const [engine, variant, fixture] = process.argv.slice(2);
const input = new Uint8Array(readFileSync(`fixtures/${fixture}.pdf`));
mkdirSync('out', { recursive: true });
const outPath = `out/${fixture}.${engine}.${variant}.pdf`;
const log = [];

const IMG_LEVELS = {
  low: { dpi: 220, quality: 85, lineArt: 'keep' },
  rec: { dpi: 150, quality: 75, lineArt: 'keep' },
  strong: { dpi: 96, quality: 60, lineArt: 'downsample' },
  // exploration variants
  'rec-q60': { dpi: 150, quality: 60, lineArt: 'keep' },
  'd120-q70': { dpi: 120, quality: 70, lineArt: 'keep' },
  'd72-q50': { dpi: 72, quality: 50, lineArt: 'downsample' },
  'strong-jpegall': { dpi: 96, quality: 60, lineArt: 'jpeg' },
  'rec-jpegall': { dpi: 150, quality: 75, lineArt: 'jpeg' },
  'rec-noreflate': { dpi: 150, quality: 75, lineArt: 'keep', reflate: false },
};

async function emscriptenCli(factory, wasmPath, args, { inName = 'in.pdf', outName = 'out.pdf', manual = false } = {}) {
  const mod = await factory({
    ...(manual ? { instantiateWasm: (imports, cb) => { WebAssembly.instantiate(readFileSync(wasmPath), imports).then((r) => cb(r.instance, r.module)); return {}; } } : {}),
    locateFile: () => wasmPath, wasmBinary: readFileSync(wasmPath), noInitialRun: true,
    print: (s) => log.push(s), printErr: (s) => log.push(s),
  });
  return { mod, exec: () => { mod.FS.writeFile(inName, input); let code; try { code = mod.callMain(args); } catch (e) { if (e?.name === 'ExitStatus') code = e.status; else throw e; } return { code, out: mod.FS.readFile(outName) }; } };
}

const engines = {
  async 'pdflib-orig'() {
    const { PDFDocument } = await import('pdf-lib');
    return async () => (await PDFDocument.load(input, { updateMetadata: false })).save({ useObjectStreams: true });
  },
  async 'pdflib-cantoo'() {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    return async () => (await PDFDocument.load(input, { updateMetadata: false })).save({ useObjectStreams: true });
  },
  async imgpass() {
    const { compressPdf } = await import('./lib/image-pass.mjs');
    const { initJpeg, encodeJpeg } = await import('./lib/codecs.mjs'); await initJpeg();
    const opts = { ...IMG_LEVELS[variant.replace(/-(canvas|jpegjs)$/, '')] };
    if (variant.endsWith('-canvas')) { // @napi-rs/canvas (Skia/libjpeg-turbo) as a stand-in for browser canvas.toBlob('image/jpeg')
      const { createCanvas, ImageData } = await import('@napi-rs/canvas');
      opts.encode = async (rgba, w, h, q, gray) => { if (gray) return encodeJpeg(rgba, w, h, q, true); const c = createCanvas(w, h); c.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0); return new Uint8Array(c.toBuffer('image/jpeg', q)); };
    }
    if (variant.endsWith('-jpegjs')) { const jpeg = require('jpeg-js'); opts.encode = async (rgba, w, h, q, gray) => (gray ? encodeJpeg(rgba, w, h, q, true) : new Uint8Array(jpeg.encode({ data: rgba, width: w, height: h }, q).data)); }
    return async () => { const r = await compressPdf(input, opts); log.push(JSON.stringify(r.stats)); return r.bytes; };
  },
  async mupdf() {
    const mupdf = await import('mupdf');
    const optStr = { gc: 'garbage=deduplicate,compress=yes,objstms=yes,compression-effort=100', 'gc-clean': 'garbage=deduplicate,compress=yes,objstms=yes,clean=yes,sanitize=yes,compress-fonts=yes,compress-images=yes,compression-effort=100', default: '' }[variant];
    return async () => { const doc = new mupdf.PDFDocument(input); if (variant !== 'default') doc.subsetFonts?.(); return doc.saveToBuffer(optStr).asUint8Array().slice(); };
  },
  async 'gs-okathira'() {
    const factory = (await import('@okathira/ghostpdl-wasm')).default;
    const { exec } = await emscriptenCli(factory, require.resolve('@okathira/ghostpdl-wasm/gs.wasm'), ['-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.5', `-dPDFSETTINGS=/${variant}`, '-dNOPAUSE', '-dBATCH', '-dQUIET', '-sOutputFile=out.pdf', 'in.pdf']);
    return async () => exec().out;
  },
  async 'gs-jspawn'() {
    const factory = require('@jspawn/ghostscript-wasm/gs.js');
    const { exec } = await emscriptenCli(factory, require.resolve('@jspawn/ghostscript-wasm/gs.wasm'), ['-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.5', `-dPDFSETTINGS=/${variant}`, '-dNOPAUSE', '-dBATCH', '-dQUIET', '-sOutputFile=out.pdf', 'in.pdf'], { manual: true });
    return async () => exec().out;
  },
  async 'qpdf-nes'() {
    const m = await import('@neslinesli93/qpdf-wasm'); const factory = m.default ?? m;
    const args = { objstm: ['in.pdf', '--object-streams=generate', '--recompress-flate', '--compression-level=9', 'out.pdf'], 'optimize-images': ['in.pdf', '--object-streams=generate', '--recompress-flate', '--compression-level=9', '--optimize-images', 'out.pdf'], 'oi-q60': ['in.pdf', '--object-streams=generate', '--recompress-flate', '--compression-level=9', '--optimize-images', '--jpeg-quality=60', 'out.pdf'] }[variant];
    const { exec } = await emscriptenCli(factory, require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm'), args);
    return async () => exec().out;
  },
  async 'qpdf-jspawn'() {
    const factory = require('@jspawn/qpdf-wasm/qpdf.js');
    const args = { objstm: ['in.pdf', '--object-streams=generate', '--recompress-flate', '--compression-level=9', 'out.pdf'], 'optimize-images': ['in.pdf', '--object-streams=generate', '--recompress-flate', '--compression-level=9', '--optimize-images', 'out.pdf'] }[variant];
    const { exec } = await emscriptenCli(factory, require.resolve('@jspawn/qpdf-wasm/qpdf.wasm'), args, { manual: true });
    return async () => exec().out;
  },
};

const row = { fixture, engine, variant, inSize: input.length };
try {
  const t0 = performance.now();
  const run = await engines[engine]();
  const t1 = performance.now();
  const out = await run();
  const t2 = performance.now();
  writeFileSync(outPath, out);
  Object.assign(row, { outSize: out.length, ratio: +(out.length / input.length).toFixed(4), initMs: Math.round(t1 - t0), runMs: Math.round(t2 - t1), maxRssMB: Math.round(process.resourceUsage().maxRSS / 1024), outPath });
} catch (e) { row.error = String(e?.stack ?? e).slice(0, 400); }
row.log = log.join(' | ').slice(0, 600);
console.log('ROW ' + JSON.stringify(row));
process.exit(0);
