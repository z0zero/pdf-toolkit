// node verify.mjs <orig.pdf> <out.pdf>  -> JSON on stdout
// Checks: parses in pdfjs / mupdf / pdf-lib; text identical (pdfjs + mupdf); page count, MediaBox, Rotate identical;
// render pages with mupdf (same renderer before/after) at 96 and 200 dpi and compute PSNR (min over first 4 pages).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename } from 'node:path';
import * as mupdf from 'mupdf';
import { PDFDocument } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const norm = (s) => s.replace(/\s+/g, ' ').trim();
const MAXP = 4;

async function analyse(path) {
  const bytes = readFileSync(path);
  const r = { size: bytes.length, parse: {} };
  // pdfjs
  try {
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0, useSystemFonts: false }); const doc = await task.promise;
    let text = ''; let ops = 0; const warn = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      text += (await p.getTextContent()).items.map((t) => t.str).join(' ') + '\n';
      const ol = await p.getOperatorList(); ops += ol.fnArray.length; // forces image decode in worker
    }
    r.parse.pdfjs = true; r.pdfjsText = norm(text); r.pdfjsPages = doc.numPages; r.pdfjsOps = ops;
    await task.destroy();
  } catch (e) { r.parse.pdfjs = false; r.pdfjsErr = String(e).slice(0, 200); }
  // mupdf
  try {
    const doc = mupdf.Document.openDocument(bytes, 'application/pdf');
    const n = doc.countPages(); let text = ''; r.renders = {};
    for (let i = 0; i < n; i++) {
      const page = doc.loadPage(i);
      text += page.toStructuredText('preserve-whitespace').asText() + '\n';
      if (i < MAXP) for (const dpi of [96, 200]) {
        const pm = page.toPixmap(mupdf.Matrix.scale(dpi / 72, dpi / 72), mupdf.ColorSpace.DeviceRGB, false);
        (r.renders[dpi] ??= []).push({ w: pm.getWidth(), h: pm.getHeight(), px: Buffer.from(pm.getPixels()) });
        pm.destroy();
      }
      page.destroy();
    }
    r.parse.mupdf = true; r.mupdfText = norm(text); r.mupdfPages = n;
  } catch (e) { r.parse.mupdf = false; r.mupdfErr = String(e).slice(0, 200); }
  // pdf-lib
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    r.parse.pdflib = true;
    r.pages = doc.getPages().map((p) => { const m = p.getMediaBox(); return [m.x, m.y, m.width, m.height, p.getRotation().angle].map((v) => +v.toFixed(2)).join(','); });
  } catch (e) { r.parse.pdflib = false; r.pdflibErr = String(e).slice(0, 200); }
  return r;
}

function psnr(a, b) {
  if (a.w !== b.w || a.h !== b.h) return null;
  let se = 0; const A = a.px, B = b.px;
  for (let i = 0; i < A.length; i++) { const d = A[i] - B[i]; se += d * d; }
  const mse = se / A.length; return mse === 0 ? 99 : +(10 * Math.log10(65025 / mse)).toFixed(2);
}

const [origPath, outPath] = process.argv.slice(2);
const o = await analyse(origPath);
const res = { ok: false };
if (!existsSync(outPath)) { console.log(JSON.stringify({ ok: false, err: 'no output' })); process.exit(0); }
const n = await analyse(outPath);
res.parse = n.parse; res.errs = [n.pdfjsErr, n.mupdfErr, n.pdflibErr].filter(Boolean);
res.textLenOrig = o.mupdfText?.length ?? 0;
res.textSamePdfjs = n.parse.pdfjs ? o.pdfjsText === n.pdfjsText : null;
res.textSameMupdf = n.parse.mupdf ? o.mupdfText === n.mupdfText : null;
res.pagesOrig = o.pages?.length; res.pagesOut = n.pages?.length ?? n.mupdfPages;
res.pageGeomSame = !!(o.pages && n.pages && o.pages.join('|') === n.pages.join('|'));
for (const dpi of [96, 200]) {
  if (o.renders?.[dpi] && n.renders?.[dpi]) {
    const v = o.renders[dpi].map((a, i) => (n.renders[dpi][i] ? psnr(a, n.renders[dpi][i]) : null));
    res[`psnr${dpi}`] = v; res[`psnr${dpi}min`] = v.includes(null) ? null : Math.min(...v);
  }
}
res.ok = !!(n.parse.pdfjs && n.parse.mupdf && n.parse.pdflib && res.textSamePdfjs && res.textSameMupdf && res.pageGeomSame);
console.log(JSON.stringify(res));
