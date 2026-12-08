// Orientation spike. usage: node orient.mjs <lib>   (lib = pdf-lib | @cantoo/pdf-lib)
import fs from 'node:fs';
import { inspect } from './verify.mjs';
const libName = process.argv[2] || 'pdf-lib';
const L = await import(libName);
const { PDFDocument, PDFName, PDFArray, PDFNumber, PDFDict, PDFRef, degrees } = L;
const tag = libName.replace(/[^a-z]/g, '');

// ---------- geometry helpers ----------
export function pageGeom(page) {
  const c = page.getCropBox();               // falls back to MediaBox; resolves inheritance
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const vw = rot % 180 ? c.height : c.width, vh = rot % 180 ? c.width : c.height;
  return { box: c, rot, vw, vh, orient: vw > vh ? 'L' : vw < vh ? 'P' : 'S' };
}

// OPTION R: /Rotate += 90 (lossless, content turns sideways)
export function optionR(page, dir = 90) {
  const g = pageGeom(page);
  page.setRotation(degrees((g.rot + dir + 360) % 360));
}

// OPTION F-embed: new page with swapped dims, original embedded as Form XObject, uniformly scaled + centred.
// Same-document embed (no resource copy). Drops annotations.
export async function optionFEmbed(doc, index) {
  const page = doc.getPage(index);
  const g = pageGeom(page);
  const { x, y, width: w, height: h } = g.box;
  const emb = await doc.embedPage(page, { left: x, bottom: y, right: x + w, top: y + h });
  const np = doc.insertPage(index, [h, w]);     // user-space box swapped; keep original /Rotate so upright-ness is unchanged
  if (g.rot) np.setRotation(degrees(g.rot));
  const s = Math.min(h / w, w / h);
  np.drawPage(emb, { x: (h - s * w) / 2, y: (w - s * h) / 2, xScale: s, yScale: s });
  doc.removePage(index + 1);
  return np;
}

// OPTION F-inplace: swap the box, wrap content in q cm ... Q, transform annotation geometry. Keeps annots/fields/links.
const COORD_ARRAY_KEYS = ['Rect', 'QuadPoints', 'L', 'Vertices', 'CL'];  // flat [x y x y ...] arrays
export function optionFInplace(doc, index) {
  const page = doc.getPage(index);
  const ctx = doc.context;
  const g = pageGeom(page);
  const { x: x0, y: y0, width: w, height: h } = g.box;
  const s = Math.min(h / w, w / h);
  const tx = (h - s * w) / 2 - s * x0, ty = (w - s * h) / 2 - s * y0;
  // 1. content: q <clip to old box> s 0 0 s tx ty cm ... Q
  page.node.normalize();                        // makes Contents an array + wraps existing in q/Q (guards unbalanced streams)
  const start = ctx.register(ctx.flateStream(`q ${s} 0 0 ${s} ${tx} ${ty} cm ${x0} ${y0} ${w} ${h} re W n\n`));
  const end = ctx.register(ctx.flateStream(`\nQ`));
  page.node.wrapContentStreams(start, end);
  // 2. boxes (write explicitly on the leaf; drop Trim/Bleed/Art which would now be wrong)
  page.node.set(PDFName.of('MediaBox'), ctx.obj([0, 0, h, w]));
  for (const k of ['CropBox', 'TrimBox', 'BleedBox', 'ArtBox']) page.node.delete(PDFName.of(k));
  if (g.rot) page.node.set(PDFName.of('Rotate'), PDFNumber.of(g.rot));  // materialise inherited value
  // 3. annotations
  const annots = page.node.Annots();
  let n = 0;
  if (annots) for (let i = 0; i < annots.size(); i++) {
    const a = annots.lookup(i, PDFDict);
    for (const key of COORD_ARRAY_KEYS) {
      const arr = a.lookupMaybe(PDFName.of(key), PDFArray);
      if (!arr) continue;
      const nums = arr.asArray().map((v) => ctx.lookup(v, PDFNumber).asNumber());
      const out = nums.map((v, j) => (j % 2 === 0 ? s * v + tx : s * v + ty));
      a.set(PDFName.of(key), ctx.obj(out));
    }
    const ink = a.lookupMaybe(PDFName.of('InkList'), PDFArray);
    if (ink) a.set(PDFName.of('InkList'), ctx.obj(ink.asArray().map((p) => ctx.lookup(p, PDFArray).asArray().map((v, j) => { const q = ctx.lookup(v, PDFNumber).asNumber(); return j % 2 === 0 ? s * q + tx : s * q + ty; }))));
    n++;
  }
  return { s, annotsTransformed: n };
}

// ---------- runner ----------
const summarize = (r) => r.pages.map((p) => `${p.orient}${p.rotate ? '/r' + p.rotate : ''} ${p.vw}x${p.vh} ${p.upright} AR${p.redAspect} red${p.markers?.red ? p.markers.red.bw : '-'}px txt${JSON.stringify(p.textAngles)}@${p.fontPx} "${p.text.slice(0, 22)}" ink${p.markers?.ink ? JSON.stringify(p.markers.ink.bbox) : '-'} grn=${p.markers?.green ? 'Y' : 'n'}` +
  (p.annots.length ? ` annots:${p.annots.map((a) => `${a.subtype}${a.url ? '(uri)' : ''}${a.destPage ? '(->p' + a.destPage + ')' : ''}${a.fieldName ? '(' + a.fieldName + '=' + a.fieldValue + ')' : ''}${a.coversGreen ? '[coversGreen]' : ''}@${a.vrect.map(Math.round)}`).join(';')}` : ' annots:0')).join('\n   ');

const results = {};
async function run(label, fixture, fn) {
  const src = fs.readFileSync(`fx/${fixture}`);
  try {
    const doc = await PDFDocument.load(src);
    const t0 = performance.now();
    await fn(doc);
    const out = await doc.save();
    const ms = Math.round(performance.now() - t0);
    const file = `out/${tag}-${label}-${fixture}`;
    fs.writeFileSync(file, out);
    const r = await inspect(out);
    results[`${label}:${fixture}`] = { srcBytes: src.length, outBytes: out.length, ms, pages: r.pages };
    console.log(`\n[${label}] ${fixture}  ${src.length} -> ${out.length} bytes (${ms}ms)\n   ${summarize(r)}`);
  } catch (e) {
    results[`${label}:${fixture}`] = { error: e.message };
    console.log(`\n[${label}] ${fixture}  ERROR ${e.constructor.name}: ${e.message.slice(0, 300)}`);
  }
}

const all = (doc) => doc.getPages().map((_, i) => i);
if (process.argv[3] !== '--lib-only') {
  const fixtures = ['a4-portrait.pdf', 'landscape.pdf', 'mixed.pdf', 'rot.pdf', 'cropbox.pdf', 'annots.pdf', 'inherited.pdf', 'nocontents.pdf', 'outlines.pdf'];
  for (const f of fixtures) {
    await run('R', f, (d) => all(d).forEach((i) => optionR(d.getPage(i), 90)));
    await run('Fembed', f, async (d) => { for (const i of all(d)) await optionFEmbed(d, i); });
    await run('Finplace', f, (d) => all(d).forEach((i) => optionFInplace(d, i)));
  }
  // per-page selection: only portrait pages -> landscape (mixed.pdf), each option
  const onlyP = (d) => all(d).filter((i) => pageGeom(d.getPage(i)).orient === 'P');
  await run('R-onlyPortrait', 'mixed.pdf', (d) => onlyP(d).forEach((i) => optionR(d.getPage(i), 90)));
  await run('Fembed-onlyPortrait', 'mixed.pdf', async (d) => { for (const i of onlyP(d)) await optionFEmbed(d, i); });
  await run('Finplace-onlyPortrait', 'mixed.pdf', (d) => onlyP(d).forEach((i) => optionFInplace(d, i)));
  await run('Finplace-selected[1,4]', 'mixed.pdf', (d) => [1, 4].forEach((i) => optionFInplace(d, i)));
  // round trip: F twice (P->L->P) : content shrinks twice?
  await run('Finplace-x2', 'a4-portrait.pdf', (d) => { all(d).forEach((i) => optionFInplace(d, i)); all(d).forEach((i) => optionFInplace(d, i)); });
  await run('Fembed-x2', 'a4-portrait.pdf', async (d) => { for (const i of all(d)) await optionFEmbed(d, i); for (const i of all(d)) await optionFEmbed(d, i); });
  await run('R-x4', 'a4-portrait.pdf', (d) => { for (let k = 0; k < 4; k++) all(d).forEach((i) => optionR(d.getPage(i), 90)); });
  // size impact on shared-resource doc and (optionally) big doc
  await run('R', 'shared.pdf', (d) => all(d).forEach((i) => optionR(d.getPage(i), 90)));
  await run('Fembed', 'shared.pdf', async (d) => { for (const i of all(d)) await optionFEmbed(d, i); });
  await run('Finplace', 'shared.pdf', (d) => all(d).forEach((i) => optionFInplace(d, i)));
  // F-embed into a NEW document via embedPdf (cross-doc): resource duplication?
  {
    const src = fs.readFileSync('fx/shared.pdf');
    const sdoc = await PDFDocument.load(src); const nd = await PDFDocument.create();
    const embs = await nd.embedPdf(sdoc, all(sdoc));
    for (const e of embs) { const p = nd.addPage([e.height, e.width]); const s = Math.min(e.height / e.width, e.width / e.height); p.drawPage(e, { x: (e.height - s * e.width) / 2, y: (e.width - s * e.height) / 2, xScale: s, yScale: s }); }
    const out1 = await nd.save();
    const nd2 = await PDFDocument.create();
    for (const i of all(sdoc)) { const [e] = await nd2.embedPdf(sdoc, [i]); const p = nd2.addPage([e.height, e.width]); p.drawPage(e, { x: 0, y: 0, xScale: 0.7, yScale: 0.7 }); }
    const out2 = await nd2.save();
    // mixed: embed half, copyPages other half
    const nd3 = await PDFDocument.create();
    const embs3 = await nd3.embedPdf(sdoc, all(sdoc).filter((i) => i % 2 === 0));
    const cp = await nd3.copyPages(sdoc, all(sdoc).filter((i) => i % 2 === 1));
    embs3.forEach((e, k) => { const p = nd3.addPage([e.height, e.width]); p.drawPage(e, { x: 0, y: 0, xScale: 0.7, yScale: 0.7 }); nd3.addPage(cp[k]); });
    const out3 = await nd3.save();
    console.log(`\n[Fembed-newdoc] shared.pdf src=${src.length}  one embedPdf call=${out1.length}  embedPdf per page=${out2.length}  half embedPdf + half copyPages=${out3.length}`);
    results['Fembed-newdoc:shared.pdf'] = { src: src.length, oneCall: out1.length, perPage: out2.length, mixed: out3.length };
  }
  fs.writeFileSync(`out/${tag}-orient-results.json`, JSON.stringify(results, null, 1));
}
