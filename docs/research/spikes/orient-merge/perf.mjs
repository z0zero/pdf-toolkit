// Perf: node perf.mjs <lib> <mode> [file]   -> one JSON line. Run each mode in a fresh process.
import fs from 'node:fs';
const [libName, mode, file = 'fx/big.pdf'] = process.argv.slice(2);
const L = await import(libName);
const { PDFDocument, ParseSpeeds, degrees } = L;
const { optionR, optionFInplace, optionFEmbed } = await import('./orient-fns.mjs').then((m) => m.make(L));
const t = {}; let t0 = performance.now();
const lap = (k) => { const n = performance.now(); t[k] = Math.round(n - t0); t0 = n; };
const bytes = fs.readFileSync(file); lap('read');
const loadOpts = mode.includes('fast') ? { parseSpeed: ParseSpeeds.Fastest } : {};
let doc = await PDFDocument.load(bytes, loadOpts); lap('load');
let out;
if (mode.startsWith('load')) { /* nothing */ }
else if (mode.startsWith('merge2x')) {
  const doc2 = await PDFDocument.load(bytes, loadOpts); lap('load2');
  const o = await PDFDocument.create();
  const a = await o.copyPages(doc, doc.getPageIndices().reverse()); const b = await o.copyPages(doc2, doc2.getPageIndices());
  for (let i = 0; i < a.length; i++) { o.addPage(a[i]); o.addPage(b[i]); } lap('copy');
  out = await o.save({ useObjectStreams: !mode.includes('noobjstm') }); lap('save');
} else if (mode.startsWith('extract1')) {
  const o = await PDFDocument.create(); o.addPage((await o.copyPages(doc, [0]))[0]); lap('copy'); out = await o.save(); lap('save');
} else if (mode.startsWith('remove199')) {
  for (let i = doc.getPageCount() - 1; i >= 1; i--) doc.removePage(i); lap('op'); out = await doc.save(); lap('save');
} else {
  const n = doc.getPageCount();
  if (mode.startsWith('R')) for (let i = 0; i < n; i++) optionR(doc.getPage(i));
  if (mode.startsWith('Finplace')) for (let i = 0; i < n; i++) optionFInplace(doc, i);
  if (mode.startsWith('Fembed')) for (let i = 0; i < n; i++) await optionFEmbed(doc, i);
  lap('op'); out = await doc.save(); lap('save');
}
const ru = process.resourceUsage(); const mu = process.memoryUsage();
if (out && process.env.KEEP) fs.writeFileSync(`out/perf-${libName.replace(/[^a-z]/g, '')}-${mode}.pdf`, out);
console.log(JSON.stringify({ lib: libName, mode, inMB: +(bytes.length / 1e6).toFixed(1), outMB: out ? +(out.length / 1e6).toFixed(1) : null, ms: t, totalMs: Object.values(t).reduce((a, b) => a + b, 0), maxRssMB: Math.round(ru.maxRSS / 1024), heapUsedMB: Math.round(mu.heapUsed / 1e6), extMB: Math.round(mu.external / 1e6) }));
