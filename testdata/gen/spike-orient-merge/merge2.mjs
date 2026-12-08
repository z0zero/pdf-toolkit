// Merge follow-ups: link-preserving copy via PDFObjectCopier(ref), orphan-page leak check, cantoo size defaults
import fs from 'node:fs';
import zlib from 'node:zlib';
import { inspect } from './verify.mjs';
const libName = process.argv[2] || 'pdf-lib';
const L = await import(libName);
const { PDFDocument, PDFName, PDFArray, PDFDict, PDFRef, PDFObjectCopier, PDFPage, PDFRawStream, PDFStream, decodePDFRawStream } = L;
const rd = (f) => fs.readFileSync(`fx/${f}`);

// search all streams in a saved PDF for a needle (detect leaked content of non-selected pages)
async function leak(bytes, needles) {
  const d = await PDFDocument.load(bytes);
  const found = new Set(); let pagesObjs = 0, objs = 0;
  for (const [ref, obj] of d.context.enumerateIndirectObjects()) {
    objs++;
    if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('Page')) pagesObjs++;
    if (obj instanceof PDFRawStream) { let s = ''; try { s = Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1'); } catch { }
      for (const n of needles) if (s.includes(n)) found.add(n); }
  }
  return { objs, pageObjects: pagesObjs, pagesInTree: d.getPageCount(), leakedText: [...found] };
}

// --- link-preserving, leak-free copy
// 1. prune from the (throw-away) source doc: link annots / widget refs that point at pages we are NOT copying
// 2. copy pages BY REF through one PDFObjectCopier so refs to co-copied pages (Dest, /P) map to the real new pages
export async function copyPagesLinked(out, src, indices) {
  await src.flush();
  const srcPages = src.getPages();
  const selected = new Set(indices.map((i) => srcPages[i].ref.toString()));
  const isPageRef = (v) => v instanceof PDFRef && src.context.lookup(v) instanceof PDFDict && src.context.lookup(v).get(PDFName.of('Type')) === PDFName.of('Page');
  let dropped = 0;
  for (const i of new Set(indices)) {
    const node = srcPages[i].node; const annots = node.Annots(); if (!annots) continue;
    for (let k = annots.size() - 1; k >= 0; k--) {
      const a = annots.lookup(k, PDFDict);
      let dest = a.lookup(PDFName.of('Dest'));
      const act = a.lookupMaybe(PDFName.of('A'), PDFDict);
      if (!dest && act) dest = act.lookup(PDFName.of('D'));
      const target = dest instanceof PDFArray ? dest.get(0) : undefined;
      if (isPageRef(target) && !selected.has(target.toString())) { annots.remove(k); dropped++; continue; }
      const P = a.get(PDFName.of('P'));
      if (isPageRef(P) && !selected.has(P.toString())) a.delete(PDFName.of('P'));
    }
    for (const key of ['B', 'StructParents', 'Metadata', 'PieceInfo', 'Thumb']) node.delete(PDFName.of(key));
  }
  const copier = PDFObjectCopier.for(src.context, out.context);
  const seen = new Set();
  const pages = indices.map((i) => {
    const sp = srcPages[i];
    if (!seen.has(i)) { seen.add(i); const ref = copier.copy(sp.ref); return PDFPage.of(out.context.lookup(ref), ref, out); }
    const node = copier.copy(sp.node); const ref = out.context.register(node); return PDFPage.of(node, ref, out);   // repeat occurrence
  });
  return { pages, dropped };
}

const show = async (label, bytes, needles = []) => {
  const r = await inspect(bytes, { render: false });
  console.log(`[${label}] ${bytes.length}B pages=${r.numPages} ` + r.pages.map((p) => `p${p.n}:${p.annots.map((a) => a.subtype + (a.url ? '(uri)' : '') + (a.destPage ? '(->p' + a.destPage + ')' : '') + (a.fieldName ? '(' + a.fieldName + ')' : '')).join(',') || '-'}`).join(' | '));
  console.log('    ', JSON.stringify(await leak(bytes, needles)));
};
const needles = ['annots-1', 'annots-2', 'annots-3'];
// content streams are plain text operators with hex strings? check how text appears: pdf-lib writes hex-encoded text, so search hex too
const hex = (s) => Buffer.from(s, 'latin1').toString('hex').toUpperCase();
const N = needles.concat(needles.map(hex));

{ // naive: page 1 only
  const src = await PDFDocument.load(rd('annots.pdf')); const out = await PDFDocument.create();
  out.addPage((await out.copyPages(src, [0]))[0]);
  await show('naive copyPages page1-only', await out.save({ useObjectStreams: false }), N);
}
{ // linked: page 1 only
  const src = await PDFDocument.load(rd('annots.pdf')); const out = await PDFDocument.create();
  const { pages, dropped } = await copyPagesLinked(out, src, [0]); pages.forEach((p) => out.addPage(p));
  console.log('dropped dangling links:', dropped);
  await show('linked copy page1-only', await out.save({ useObjectStreams: false }), N);
}
{ // naive all 3 reordered
  const src = await PDFDocument.load(rd('annots.pdf')); const out = await PDFDocument.create();
  (await out.copyPages(src, [2, 0, 1])).forEach((p) => out.addPage(p));
  await show('naive copyPages [3,1,2]', await out.save({ useObjectStreams: false }), N);
}
{ // linked all 3 reordered + page 1 repeated
  const src = await PDFDocument.load(rd('annots.pdf')); const out = await PDFDocument.create();
  const { pages } = await copyPagesLinked(out, src, [2, 0, 1, 0]); pages.forEach((p) => out.addPage(p));
  const b = await out.save({ useObjectStreams: false });
  await show('linked copy [3,1,2,1]', b, N);
  const r = await inspect(b, { render: true }); console.log('     render:', r.pages.map((p) => p.upright + ' "' + p.text.slice(8, 16) + '"').join(', '));
}
{ // bloat check for linked copy with shared.pdf incl. repeated page
  const src = await PDFDocument.load(rd('shared.pdf')); const out = await PDFDocument.create();
  const idx = src.getPageIndices(); const { pages } = await copyPagesLinked(out, src, [...idx].reverse().concat([0, 0, 5])); pages.forEach((p) => out.addPage(p));
  console.log('linked copy shared.pdf reversed + 3 repeats:', (await out.save()).length, 'B for', out.getPageCount(), 'pages (src', rd('shared.pdf').length, ')');
}
{ // save-size defaults
  const d = await PDFDocument.load(rd('a4-portrait.pdf'));
  console.log('save sizes a4-portrait (src', rd('a4-portrait.pdf').length, '): default', (await d.save()).length, ' useObjectStreams:true', (await d.save({ useObjectStreams: true })).length, ' useObjectStreams:false', (await d.save({ useObjectStreams: false })).length);
  const head = Buffer.from(await d.save()).toString('latin1'); console.log('   header:', JSON.stringify(head.slice(0, 9)), 'has /ObjStm:', head.includes('/ObjStm'), 'has xref table:', /\nxref\n/.test(head));
}
