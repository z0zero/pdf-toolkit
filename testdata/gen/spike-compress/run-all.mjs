// node run-all.mjs  -> runs engine x variant x fixture matrix (one child process each), verifies, appends to results.json (resumable)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const FIX = ['text', 'photos', 'png', 'scan', 'mixed', 'optimized', 'edge'];
const IMGFIX = ['photos', 'png', 'scan', 'mixed'];
const MATRIX = [
  ['pdflib-orig', 'objstm', FIX], ['pdflib-cantoo', 'objstm', FIX],
  ['imgpass', 'low', FIX], ['imgpass', 'rec', FIX], ['imgpass', 'strong', FIX],
  ['mupdf', 'gc', FIX], ['mupdf', 'gc-clean', FIX],
  ['qpdf-nes', 'objstm', FIX], ['qpdf-nes', 'optimize-images', FIX],
  ['gs-okathira', 'screen', FIX], ['gs-okathira', 'ebook', FIX], ['gs-okathira', 'printer', FIX],
  ['imgpass', 'rec-q60', IMGFIX], ['imgpass', 'd120-q70', IMGFIX], ['imgpass', 'd72-q50', IMGFIX],
  ['imgpass', 'rec-jpegall', ['png', 'mixed']], ['imgpass', 'strong-jpegall', ['png', 'mixed']],
  ['imgpass', 'rec-canvas', ['photos', 'mixed']], ['imgpass', 'rec-jpegjs', ['photos', 'mixed']], ['imgpass', 'rec-noreflate', ['text', 'optimized']],
  ['qpdf-jspawn', 'objstm', ['mixed']], ['gs-jspawn', 'ebook', ['text']],
];
const file = 'results.json';
const rows = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
const key = (r) => `${r.fixture}|${r.engine}|${r.variant}`;
const done = new Set(rows.map(key));
for (const [engine, variant, fixtures] of MATRIX) for (const fixture of fixtures) {
  if (done.has(`${fixture}|${engine}|${variant}`)) continue;
  let row = { fixture, engine, variant };
  try {
    const out = execFileSync(process.execPath, ['run-one.mjs', engine, variant, fixture], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });
    row = JSON.parse(out.split('\n').find((l) => l.startsWith('ROW ')).slice(4));
  } catch (e) { row.error = 'process: ' + String(e.message).slice(0, 300); }
  if (row.outPath) {
    try {
      const v = execFileSync(process.execPath, ['verify.mjs', `fixtures/${fixture}.pdf`, row.outPath], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });
      row.verify = JSON.parse(v.trim().split('\n').pop());
    } catch (e) { row.verify = { ok: false, err: 'verify crashed: ' + String(e.message).slice(0, 300) }; }
  }
  rows.push(row); writeFileSync(file, JSON.stringify(rows, null, 1));
  console.log(`${fixture} ${engine}/${variant}: ${row.error ? 'ERROR ' + row.error.slice(0, 80) : `${row.ratio} ${row.runMs}ms ok=${row.verify?.ok}`}`);
}
console.log('ALL DONE');
