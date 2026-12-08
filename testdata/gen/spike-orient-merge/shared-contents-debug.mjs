import fs from 'node:fs'; import { inspect } from './verify.mjs'; import * as L from 'pdf-lib'; import { makeV2 } from './finplace-v2.mjs'; import { make } from './orient-fns.mjs';
const { PDFDocument, PDFName } = L;
async function build() { const s = await PDFDocument.load(fs.readFileSync('fx/a4-portrait.pdf')); const p0 = s.getPage(0), p1 = s.getPage(1);
  const c0 = p0.node.get(PDFName.of('Contents')); const r0 = s.context.lookup(c0); console.log('Contents raw type:', c0.constructor.name, '->', r0.constructor.name); const arrRef = r0 instanceof L.PDFArray ? (c0 instanceof L.PDFRef ? c0 : s.context.register(r0)) : s.context.register(s.context.obj([c0])); p0.node.set(PDFName.of('Contents'), arrRef); p1.node.set(PDFName.of('Contents'), arrRef); return s; }
const sum = async (label, d) => { const r = await inspect(await d.save()); console.log(label, r.pages.slice(0, 2).map((p) => `${p.orient} ${p.upright} red${p.markers.red?.bw} "${p.text.slice(8, 13)}"`).join(' | ')); };
await sum('baseline (no fit)      ', await build());
// reload from bytes so the fixture is a "real" file with a shared indirect array
const bytes = await (await build()).save();
let d = await PDFDocument.load(bytes); await sum('reloaded baseline      ', d);
d = await PDFDocument.load(bytes); const fit = makeV2(L); fit(d, 0); fit(d, 1); await sum('reloaded + v2          ', d);
d = await PDFDocument.load(bytes); const { optionFInplace } = make(L); optionFInplace(d, 0); optionFInplace(d, 1); await sum('reloaded + v1 (normalize)', d);
