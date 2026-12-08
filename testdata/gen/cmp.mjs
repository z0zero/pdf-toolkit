// node cmp.mjs orig.pdf out.pdf mode(fit|same) [pngprefix]
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const mupdf = await import(pathToFileURL('D:/ClaudeCode/temp/claude/s/661364646087/scratchpad/spike-compress/node_modules/mupdf/dist/mupdf.js').href);
const [a, b, mode, png] = process.argv.slice(2);
const A = mupdf.Document.openDocument(readFileSync(a), 'application/pdf'), B = mupdf.Document.openDocument(readFileSync(b), 'application/pdf');
const k = 1.5;
const rend = (pg, sc) => { const pm = pg.toPixmap(mupdf.Matrix.scale(sc, sc), mupdf.ColorSpace.DeviceRGB, false); return { w: pm.getWidth(), h: pm.getHeight(), n: pm.getNumberOfComponents(), st: pm.getStride(), px: pm.getPixels().slice(), pm }; };
console.log(`pages ${A.countPages()} -> ${B.countPages()}`);
for (let i = 0; i < Math.min(A.countPages(), B.countPages(), +(process.env.MAXP || 40)); i++) {
  const pa = A.loadPage(i), pb = B.loadPage(i);
  const ba = pa.getBounds(), bb = pb.getBounds();
  const wa = ba[2] - ba[0], ha = ba[3] - ba[1], wb = bb[2] - bb[0], hb = bb[3] - bb[1];
  const swapped = Math.abs(wa - hb) < 0.6 && Math.abs(ha - wb) < 0.6 && Math.abs(wa - ha) > 0.6;
  const s = (mode === 'fit' && swapped) ? Math.min(wa / ha, ha / wa) : 1;
  const ra = rend(pa, k), rb = rend(pb, k / s);
  const ox = Math.round((rb.w - ra.w) / 2), oy = Math.round((rb.h - ra.h) / 2);
  let se = 0, cnt = 0, bad = 0;
  if (ox >= -1 && oy >= -1) for (let y = 0; y < ra.h; y++) for (let x = 0; x < ra.w; x++) {
    const xb = x + ox, yb = y + oy; if (xb < 0 || yb < 0 || xb >= rb.w || yb >= rb.h) continue;
    let d2 = 0; for (let c = 0; c < 3; c++) { const d = ra.px[y * ra.st + x * ra.n + c] - rb.px[yb * rb.st + xb * rb.n + c]; d2 += d * d; }
    se += d2; cnt += 3; if (d2 > 3 * 60 * 60) bad++;
  }
  const psnr = cnt ? 10 * Math.log10(255 * 255 / (se / cnt || 1e-9)) : NaN;
  // margins of the fitted page outside the centred crop must be white
  let nonwhite = 0; for (let y = 0; y < rb.h; y++) for (let x = 0; x < rb.w; x++) { if (x >= ox - 2 && x < ox + ra.w + 2 && y >= oy - 2 && y < oy + ra.h + 2) continue; const o = y * rb.st + x * rb.n; if (rb.px[o] < 250 || rb.px[o + 1] < 250 || rb.px[o + 2] < 250) nonwhite++; }
  const ta = pa.toStructuredText().asText().replace(/\s+/g, ' ').trim(), tb = pb.toStructuredText().asText().replace(/\s+/g, ' ').trim();
  const lk = (p) => p.getLinks().map((l) => l.getBounds().map((v) => Math.round(v)).join(',') + (l.isExternal() ? ' ext' : ' ->' + JSON.stringify(l.getURI()))).join(' | ');
  console.log(`p${i + 1} ${wa.toFixed(0)}x${ha.toFixed(0)} -> ${wb.toFixed(0)}x${hb.toFixed(0)} swapped=${swapped} s=${s.toFixed(4)} PSNR=${psnr.toFixed(1)}dB badpx=${(100 * bad / (ra.w * ra.h)).toFixed(2)}% marginNonWhite=${nonwhite} text=${ta === tb ? 'SAME' : 'DIFF'}(${ta.length}/${tb.length})`);
  console.log(`   linksA: ${lk(pa)}\n   linksB: ${lk(pb)}`);
  if (png) { writeFileSync(`${png}-p${i + 1}-a.png`, ra.pm.asPNG()); writeFileSync(`${png}-p${i + 1}-b.png`, rb.pm.asPNG()); }
}
