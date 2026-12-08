// node report.mjs -> markdown tables from results.json
import { readFileSync } from 'node:fs';
const rows = JSON.parse(readFileSync('results.json', 'utf8'));
const kb = (n) => (n / 1024).toFixed(0);
console.log('| fixture | in KB | engine/variant | out KB | ratio | saved | init ms | run ms | maxRSS MB | parse pdfjs/mupdf/pdf-lib | text same (pdfjs/mupdf) | geom same | PSNR@96 min dB | PSNR@200 min dB | note |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
const order = ['text', 'photos', 'photos300', 'png', 'scan', 'mixed', 'optimized', 'edge'];
rows.sort((a, b) => order.indexOf(a.fixture) - order.indexOf(b.fixture));
for (const r of rows) {
  if (r.error) { console.log(`| ${r.fixture} | ${r.inSize ? kb(r.inSize) : ''} | ${r.engine}/${r.variant} | FAIL | | | | | | | | | | | ${r.error.replace(/\|/g, '/').replace(/\n/g, ' ').slice(0, 120)} |`); continue; }
  const v = r.verify ?? {}; const p = v.parse ?? {}; const b = (x) => (x === true ? 'Y' : x === false ? 'N' : '-');
  let note = ''; try { const s = JSON.parse(r.log.split(' | ').pop()); note = `img ${s.recompressed}/${s.images}${s.noGain ? ' noGain->orig' : ''} skip:${Object.entries(s.skipped).map(([k, n]) => k + '×' + n).join(',')}`; } catch { note = (r.log || '').slice(0, 80); }
  if (v.err) note += ' ' + v.err; if (v.errs?.length) note += ' ' + v.errs.join(';');
  console.log(`| ${r.fixture} | ${kb(r.inSize)} | ${r.engine}/${r.variant} | ${kb(r.outSize)} | ${r.ratio.toFixed(3)} | ${((1 - r.ratio) * 100).toFixed(1)}% | ${r.initMs} | ${r.runMs} | ${r.maxRssMB} | ${b(p.pdfjs)}/${b(p.mupdf)}/${b(p.pdflib)} | ${b(v.textSamePdfjs)}/${b(v.textSameMupdf)} | ${b(v.pageGeomSame)} | ${v.psnr96min ?? '-'} | ${v.psnr200min ?? '-'} | ${note.replace(/\|/g, '/')} |`);
}
