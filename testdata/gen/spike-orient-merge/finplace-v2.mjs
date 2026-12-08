// F-inplace v2 (RECOMMENDED form): never mutates a possibly-shared /Contents array; one shared prefix/suffix stream per distinct geometry.
import fs from 'node:fs'; import { inspect } from './verify.mjs';
export function makeV2(L) {
  const { PDFName, PDFArray, PDFNumber, PDFDict, PDFRef } = L;
  const KEYS = ['Rect', 'QuadPoints', 'L', 'Vertices', 'CL'];
  return function fitSwap(doc, index, cache = new Map()) {
    const page = doc.getPage(index), ctx = doc.context, node = page.node;
    const c = page.getCropBox(); const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const { x: x0, y: y0, width: w, height: h } = c;
    if (Math.abs(w - h) < 0.5) return null;                       // square: nothing to do
    const s = Math.min(h / w, w / h), tx = (h - s * w) / 2 - s * x0, ty = (w - s * h) / 2 - s * y0;
    const key = [s, tx, ty, x0, y0, w, h].map((n) => n.toFixed(4)).join(',');
    if (!cache.has(key)) cache.set(key, [ctx.register(ctx.flateStream(`q ${s} 0 0 ${s} ${tx} ${ty} cm ${x0} ${y0} ${w} ${h} re W n\n`)), ctx.register(ctx.flateStream(`\nQ`))]);
    const [start, end] = cache.get(key);
    const raw = node.get(PDFName.of('Contents')); const resolved = raw ? ctx.lookup(raw) : undefined;
    const orig = !raw ? [] : resolved instanceof PDFArray ? resolved.asArray() : [raw];
    node.set(PDFName.of('Contents'), ctx.obj([start, ...orig, end]));      // fresh direct array
    node.set(PDFName.of('MediaBox'), ctx.obj([0, 0, h, w]));
    for (const k of ['CropBox', 'TrimBox', 'BleedBox', 'ArtBox']) node.delete(PDFName.of(k));
    node.set(PDFName.of('Rotate'), PDFNumber.of(rot));                      // materialise inherited /Rotate
    const res = node.Resources(); if (res) node.set(PDFName.of('Resources'), node.getInheritableAttribute(PDFName.of('Resources')));
    const annots = node.Annots();
    if (annots) for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i, PDFDict);
      for (const k of KEYS) { const arr = a.lookupMaybe(PDFName.of(k), PDFArray); if (!arr) continue;
        a.set(PDFName.of(k), ctx.obj(arr.asArray().map((v, j) => { const q = ctx.lookup(v, PDFNumber).asNumber(); return j % 2 === 0 ? s * q + tx : s * q + ty; }))); }
    }
    return { s };
  };
}
if (process.argv[2]) {
  const L = await import(process.argv[2]); const fit = makeV2(L); const { PDFDocument, PDFName } = L;
  for (const f of ['a4-portrait.pdf', 'cropbox.pdf', 'rot.pdf', 'nocontents.pdf', 'inherited.pdf', 'annots.pdf', 'mixed.pdf']) {
    const d = await PDFDocument.load(fs.readFileSync('fx/' + f)); const cache = new Map();
    d.getPageIndices().forEach((i) => fit(d, i, cache));
    const out = await d.save(); const r = await inspect(out);
    console.log(f, out.length + 'B', r.pages.map((p) => `${p.orient} ${p.upright} red${p.markers?.red?.bw ?? '-'} txt${JSON.stringify(p.textAngles)} a${p.annots.length}${p.annots.some((a) => a.coversGreen) ? '[linkOK]' : ''}`).join(' | '));
  }
  const s = await PDFDocument.load(fs.readFileSync('fx/a4-portrait.pdf'));
  const p0 = s.getPage(0), p1 = s.getPage(1);
  const arrRef = s.context.register(s.context.obj([p0.node.get(PDFName.of('Contents'))]));
  p0.node.set(PDFName.of('Contents'), arrRef); p1.node.set(PDFName.of('Contents'), arrRef);
  fit(s, 0); fit(s, 1);
  const r = await inspect(await s.save());
  console.log('shared indirect Contents array with v2:', r.pages.slice(0, 2).map((p) => `${p.orient} ${p.upright} red${p.markers.red?.bw} "${p.text.slice(8, 13)}"`).join(' | '));
  const big = await PDFDocument.load(fs.readFileSync('fx/text2000.pdf')); const t = performance.now(); const cache = new Map(); big.getPageIndices().forEach((i) => fit(big, i, cache)); console.log('v2 on text2000 (2000 pages) op ms:', Math.round(performance.now() - t), 'out bytes', (await big.save()).length);
}
