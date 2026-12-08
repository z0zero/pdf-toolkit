// does embedPage honour CropBox / Rotate by default? + shared indirect Contents array hazard for F-inplace
import { PDFDocument, PDFName } from 'pdf-lib'; import fs from 'node:fs';
import { make } from './orient-fns.mjs'; import * as L from 'pdf-lib'; import { inspect } from './verify.mjs';
const d = await PDFDocument.load(fs.readFileSync('fx/cropbox.pdf'));
for (const i of [0, 1, 2]) { const p = d.getPage(i); const e = await d.embedPage(p); console.log(`cropbox.pdf p${i + 1}: media=${JSON.stringify(p.getMediaBox())} crop=${JSON.stringify(p.getCropBox())} rot=${p.getRotation().angle} getSize=${JSON.stringify(p.getSize())} -> embedPage default size ${e.width}x${e.height}`); }
// hazard: two page dicts sharing one INDIRECT /Contents array
const s = await PDFDocument.load(fs.readFileSync('fx/a4-portrait.pdf'));
const p0 = s.getPage(0), p1 = s.getPage(1);
const arrRef = s.context.register(s.context.obj([p0.node.get(PDFName.of('Contents'))]));
p0.node.set(PDFName.of('Contents'), arrRef); p1.node.set(PDFName.of('Contents'), arrRef);
const { optionFInplace } = make(L);
optionFInplace(s, 0); optionFInplace(s, 1);
const r = await inspect(await s.save());
console.log('shared indirect Contents array, F-inplace on both pages -> red marker width px (expect 42):', r.pages.slice(0, 2).map((p) => p.markers.red?.bw + ' font ' + p.fontPx));
