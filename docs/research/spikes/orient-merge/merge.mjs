// Merge spike. usage: node merge.mjs <lib>
import fs from 'node:fs';
import { inspect } from './verify.mjs';
const libName = process.argv[2] || 'pdf-lib';
const L = await import(libName);
const { PDFDocument, PDFName, PDFArray, PDFDict, PDFRef, PDFString, PDFHexString, degrees } = L;
const tag = libName.replace(/[^a-z]/g, '');
const rd = (f) => fs.readFileSync(`fx/${f}`);
const log = (...a) => console.log(...a);
const R = {};

// plan: [{ src: <index into docs>, page: <0-based> }]   -> one copyPages call per source for unique pages,
// extra calls for repeated occurrences of the same page (so each occurrence is an independent page object).
export async function mergePlan(out, docs, plan) {
  const bySrc = new Map();
  plan.forEach((it, pos) => { if (!bySrc.has(it.src)) bySrc.set(it.src, []); bySrc.get(it.src).push({ ...it, pos }); });
  const slots = new Array(plan.length);
  for (const [src, items] of bySrc) {
    let pending = items;
    while (pending.length) {
      const seen = new Set(); const now = []; const later = [];
      for (const it of pending) (seen.has(it.page) ? later : (seen.add(it.page), now)).push(it);
      const copied = await out.copyPages(docs[src], now.map((i) => i.page));
      now.forEach((it, k) => { slots[it.pos] = copied[k]; });
      pending = later;
    }
  }
  slots.forEach((p) => out.addPage(p));
  return out;
}

// Rebuild AcroForm in merged doc from widget annotations of copied pages; rename colliding root field names.
export function rebuildAcroForm(out) {
  const ctx = out.context;
  const roots = new Map(); // ref.tag -> {ref, dict}
  for (const page of out.getPages()) {
    const annots = page.node.Annots(); if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i); const a = annots.lookup(i, PDFDict);
      if (a.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue;
      let curRef = ref, cur = a;
      for (;;) { const p = cur.get(PDFName.of('Parent')); if (!(p instanceof PDFRef)) break; curRef = p; cur = ctx.lookup(p, PDFDict); }
      roots.set(curRef.toString(), { ref: curRef, dict: cur });
    }
  }
  const used = new Map(); let renamed = 0;
  const fields = [];
  for (const { ref, dict } of roots.values()) {
    const t = dict.get(PDFName.of('T'));
    let name = t ? (t.decodeText ? t.decodeText() : String(t)) : 'field';
    if (used.has(name)) { const n = used.get(name) + 1; used.set(name, n); name = `${name}__${n}`; dict.set(PDFName.of('T'), PDFHexString.fromText(name)); renamed++; }
    else used.set(name, 1);
    fields.push(ref);
  }
  if (fields.length) out.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: fields, NeedAppearances: false }));
  return { fields: fields.length, renamed };
}

const annStr = (p) => p.annots.map((a) => `${a.subtype}${a.url ? '(uri)' : ''}${a.destPage ? '(->p' + a.destPage + ')' : ''}${a.fieldName ? '(' + a.fieldName + '=' + a.fieldValue + ')' : ''}`).join(';') || '-';
async function report(label, bytes, { render = false } = {}) {
  fs.writeFileSync(`out/${tag}-${label}.pdf`, bytes);
  const r = await inspect(bytes, { render });
  log(`[${label}] ${bytes.length} bytes, ${r.numPages} pages; Title=${JSON.stringify(r.info?.Title)} Author=${JSON.stringify(r.info?.Author)} Producer=${JSON.stringify(r.info?.Producer)} acro=${r.info?.IsAcroFormPresent} outline=${JSON.stringify(r.outline)} labels=${JSON.stringify(r.pageLabels)}`);
  for (const p of r.pages) log(`   p${p.n} ${p.vw}x${p.vh} rot${p.rotate} "${p.text.slice(8, 24)}" ${render ? p.upright : ''} annots:${annStr(p)}`);
  return r;
}
const formFields = async (bytes) => { try { const d = await PDFDocument.load(bytes); return d.getForm().getFields().map((f) => `${f.getName()}:${f.constructor.name}${f.getText ? '=' + f.getText() : ''}`); } catch (e) { return 'ERR ' + e.message; } };

// ---- M1: multi-file merge with page-level reorder
{
  const docs = await Promise.all(['annots.pdf', 'annots2.pdf', 'outlines.pdf', 'mixed.pdf', 'cropbox.pdf'].map((f) => PDFDocument.load(rd(f))));
  const plan = [{ src: 3, page: 4 }, { src: 0, page: 0 }, { src: 1, page: 0 }, { src: 2, page: 1 }, { src: 0, page: 1 }, { src: 3, page: 1 }, { src: 4, page: 0 }, { src: 4, page: 2 }, { src: 0, page: 2 }, { src: 1, page: 1 }, { src: 2, page: 0 }];
  const out = await PDFDocument.create();
  await mergePlan(out, docs, plan);
  const bytes = await out.save();
  log('--- M1 merge 5 files, reordered pages (naive copyPages)');
  await report('M1-naive', bytes, { render: true });
  log('   pdf-lib getForm fields of output:', JSON.stringify(await formFields(bytes)));
  const fr = rebuildAcroForm(out);
  const bytes2 = await out.save();
  log('--- M1b after rebuildAcroForm', JSON.stringify(fr));
  await report('M1-acroform', bytes2);
  log('   pdf-lib getForm fields of output:', JSON.stringify(await formFields(bytes2)));
}
// ---- M2: copy only page 1 of annots.pdf (has links to p2/p3)
{
  const src = await PDFDocument.load(rd('annots.pdf'));
  const out = await PDFDocument.create();
  const [p] = await out.copyPages(src, [0]); out.addPage(p);
  const bytes = await out.save({ useObjectStreams: false });
  log('--- M2 copy only page 1 of annots.pdf');
  await report('M2-page1only', bytes);
  const txt = Buffer.from(bytes).toString('latin1');
  log(`   objects in output: ${(txt.match(/\d+ 0 obj/g) || []).length}; "/Type /Page" occurrences: ${(txt.match(/\/Type\s*\/Page\b/g) || []).length}; contains text of page 2/3 content streams dragged along? pages-in-tree=${out.getPageCount()}`);
}
// ---- M3: flatten forms before merge (collision-free alternative)
{
  const out = await PDFDocument.create();
  for (const f of ['annots.pdf', 'annots2.pdf']) {
    const s = await PDFDocument.load(rd(f));
    try { s.getForm().flatten(); } catch (e) { log('flatten ERR', e.message); }
    const ps = await out.copyPages(s, [0, 1]); ps.forEach((p) => out.addPage(p));
  }
  const bytes = await out.save();
  log('--- M3 flatten each source form, then merge');
  const r = await report('M3-flatten', bytes);
  process.env.DUMP_PNG = `${tag}-M3`; await inspect(bytes, { render: true }); delete process.env.DUMP_PNG;
}
// ---- M4: encrypted inputs
log('--- M4 encrypted inputs');
for (const f of ['enc-owner-qpdf-aes256.pdf', 'enc-user-qpdf-aes256.pdf', 'enc-owner-qpdf-rc4-128.pdf', 'enc-owner-cantoo.pdf', 'enc-user-cantoo.pdf']) {
  for (const [name, opts] of [['default', {}], ['ignoreEncryption', { ignoreEncryption: true }], ['password=user-pw', { password: 'user-pw' }], ['password=owner-pw', { password: 'owner-pw' }], ['password=""', { password: '' }], ['password=WRONG', { password: 'nope' }]]) {
    if (libName === 'pdf-lib' && name.startsWith('password')) continue;
    try {
      const d = await PDFDocument.load(rd(f), opts);
      const out = await PDFDocument.create();
      (await out.copyPages(d, d.getPageIndices())).forEach((p) => out.addPage(p));
      const bytes = await out.save();
      let v; try { const r = await inspect(bytes, { render: true }); v = `rendered: ${r.pages[0].upright}, text="${r.pages[0].text.slice(0, 14)}", outEncrypted=${r.info?.EncryptFilterName}`; } catch (e) { v = 'pdfjs ERR ' + e.message; }
      log(`   ${f} [${name}] load OK isEncrypted=${d.isEncrypted} -> merged ${bytes.length}B ${v}`);
    } catch (e) { log(`   ${f} [${name}] THROWS ${e.constructor.name}: ${e.message.slice(0, 160)}`); }
  }
}
// ---- M5: duplicate-resource bloat (shared.pdf: 20 pages share one 183KB JPEG + font)
{
  log('--- M5 resource duplication; shared.pdf =', rd('shared.pdf').length, 'bytes');
  const src = await PDFDocument.load(rd('shared.pdf'));
  const idx = src.getPageIndices();
  const sz = async (fn) => { const o = await PDFDocument.create(); await fn(o); return (await o.save()).length; };
  const res = {
    oneCallAll: await sz(async (o) => (await o.copyPages(src, idx)).forEach((p) => o.addPage(p))),
    callPerPage: await sz(async (o) => { for (const i of idx) o.addPage((await o.copyPages(src, [i]))[0]); }),
    samePageTwiceOneCall: await sz(async (o) => (await o.copyPages(src, [0, 0])).forEach((p) => o.addPage(p))),
    samePageTwiceTwoCalls: await sz(async (o) => { o.addPage((await o.copyPages(src, [0]))[0]); o.addPage((await o.copyPages(src, [0]))[0]); }),
    singlePage: await sz(async (o) => o.addPage((await o.copyPages(src, [0]))[0])),
    sameFileLoadedTwice: await sz(async (o) => { for (let k = 0; k < 2; k++) { const s = await PDFDocument.load(rd('shared.pdf')); (await o.copyPages(s, idx)).forEach((p) => o.addPage(p)); } }),
    sameDocObjectTwoCalls: await sz(async (o) => { for (let k = 0; k < 2; k++) (await o.copyPages(src, idx)).forEach((p) => o.addPage(p)); }),
    mergePlanHelperReversedPlusDup: await sz(async (o) => mergePlan(o, [src], [...idx].reverse().map((page) => ({ src: 0, page })).concat([{ src: 0, page: 0 }]))),
  };
  log('   ' + JSON.stringify(res));
  R.M5 = res;
}
// ---- M6: duplicate index in ONE copyPages call -> same object?
{
  const src = await PDFDocument.load(rd('a4-portrait.pdf'));
  const out = await PDFDocument.create();
  const [a, b] = await out.copyPages(src, [0, 0]);
  out.addPage(a); out.addPage(b);
  log(`--- M6 copyPages(src,[0,0]): sameRef=${a.ref === b.ref} sameNode=${a.node === b.node}`);
  out.getPage(0).setRotation(degrees(90));
  const r = await inspect(await out.save(), { render: false });
  log('   after rotating only page 1: rotations =', JSON.stringify(r.pages.map((p) => p.rotate)), 'numPages', r.numPages);
}
// ---- M7: removePage leaves orphans? (shared + per-page content) ; and copy within same doc (duplicate page)
{
  const src = await PDFDocument.load(rd('a4-portrait.pdf'));
  const before = (await src.save({ useObjectStreams: false })).length;
  src.removePage(2); src.removePage(1);
  const after = await src.save({ useObjectStreams: false });
  const reloaded = await PDFDocument.load(after);
  const ext = await PDFDocument.create(); ext.addPage((await ext.copyPages(reloaded, [0]))[0]);
  log(`--- M7 removePage GC: 3 pages=${before}B; after removing 2 pages & save=${after.length}B; copyPages of the remaining page into new doc=${(await ext.save({ useObjectStreams: false })).length}B`);
}
// ---- M8: metadata carry-over + inherited attrs + source untouched
{
  const src = await PDFDocument.load(rd('inherited.pdf'));
  const out = await PDFDocument.create();
  (await out.copyPages(src, [1, 0])).forEach((p) => out.addPage(p));
  log('--- M8 inherited /Rotate+/MediaBox through copyPages');
  await report('M8-inherited', await out.save(), { render: true });
  const o = await PDFDocument.load(rd('outlines.pdf'));
  log(`   source metadata readable for manual carry-over: title=${o.getTitle()} author=${o.getAuthor()}; load({updateMetadata:false}) keeps Producer? ->`, (await PDFDocument.load(rd('outlines.pdf'), { updateMetadata: false })).getProducer());
}
fs.writeFileSync(`out/${tag}-merge-results.json`, JSON.stringify(R, null, 1));
