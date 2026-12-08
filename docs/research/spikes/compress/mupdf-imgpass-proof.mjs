// Approach 3b proof: image re-encode using only mupdf.js primitives (no native rewrite_images in the JS API).
// Fixed 50% downscale of every non-mask image XObject (no placement analysis) -> shows feasibility + decoder coverage (CMYK/Indexed/1-bit/16-bit).
import { readFileSync, writeFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
const [inp, outp, q = '70'] = process.argv.slice(2);
const t0 = performance.now();
const doc = new mupdf.PDFDocument(readFileSync(inp));
const n = doc.countObjects(); const stats = { done: 0, skipped: {}, errors: [] };
for (let i = 1; i < n; i++) {
  let obj; try { obj = doc.newIndirect(i, 0); if (!obj.isStream()) continue; } catch { continue; }
  const d = obj.resolve();
  if (d.get('Subtype')?.asName?.() !== 'Image') continue;
  const why = d.get('ImageMask').asBoolean?.() ? 'imagemask' : !d.get('SMask').isNull() ? 'has-smask' : !d.get('Mask').isNull() ? 'mask' : null;
  if (why) { stats.skipped[why] = (stats.skipped[why] ?? 0) + 1; continue; }
  try {
    const img = doc.loadImage(obj); let pm = img.toPixmap();
    const w = pm.getWidth(), h = pm.getHeight(), cs = pm.getColorSpace();
    const gray = cs && cs.getNumberOfComponents() === 1;
    if (!gray) pm = pm.convertToColorSpace(mupdf.ColorSpace.DeviceRGB, false);
    const w2 = Math.round(w / 2), h2 = Math.round(h / 2);
    const small = pm.warp([[0, 0], [w, 0], [w, h], [0, h]], w2, h2);
    const jpg = small.asJPEG(+q, false);
    const before = obj.readRawStream().asUint8Array().length;
    if (jpg.length >= before) { stats.skipped['no-gain'] = (stats.skipped['no-gain'] ?? 0) + 1; continue; }
    for (const k of ['DecodeParms', 'Decode', 'Interpolate']) d.delete(k);
    d.put('Filter', doc.newName('DCTDecode')); d.put('Width', w2); d.put('Height', h2); d.put('BitsPerComponent', 8);
    d.put('ColorSpace', doc.newName(gray ? 'DeviceGray' : 'DeviceRGB'));
    obj.writeRawStream(jpg); stats.done++;
  } catch (e) { stats.errors.push(`${i}: ${String(e).slice(0, 80)}`); }
}
const out = doc.saveToBuffer('garbage=deduplicate,compress=yes,objstms=yes').asUint8Array();
writeFileSync(outp, out);
console.log(JSON.stringify({ in: readFileSync(inp).length, out: out.length, ms: Math.round(performance.now() - t0), rssMB: Math.round(process.resourceUsage().maxRSS / 1024), stats }));
