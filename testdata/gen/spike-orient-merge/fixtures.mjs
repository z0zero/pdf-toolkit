// Generates all fixture PDFs into ./fx  (uses pdf-lib 1.17.1; encryption via @cantoo/pdf-lib + qpdf-wasm)
import { PDFDocument, StandardFonts, rgb, degrees, PDFName, PDFString, PDFArray, PDFNumber, PDFHexString,
  pushGraphicsState, popGraphicsState, concatTransformationMatrix } from 'pdf-lib';
import * as cantoo from '@cantoo/pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = path.join(here, 'fx');
fs.mkdirSync(fx, { recursive: true });
fs.mkdirSync(path.join(here, 'out'), { recursive: true });
const save = async (doc, name, opts) => { const b = await doc.save(opts); fs.writeFileSync(path.join(fx, name), b); console.log(name, b.length); return b; };

// Draw standard content in *visual* coordinates. box = [x0,y0,w,h] of the visible box in user space, rot = /Rotate.
// Red 60x30 box at visual top-left, blue 30x30 at visual bottom-right, text lines at the top.
export function drawStd(page, font, label, { box, rot = 0, compensate = true } = {}) {
  const { width, height } = page.getSize();
  const [x0, y0, w, h] = box ?? [0, 0, width, height];
  const vw = rot % 180 ? h : w, vh = rot % 180 ? w : h;
  page.pushOperators(pushGraphicsState());
  // map visual coords (u right, v up, origin visual bottom-left) to user space
  if (compensate) {
    if (rot === 0) page.pushOperators(concatTransformationMatrix(1, 0, 0, 1, x0, y0));
    if (rot === 90) page.pushOperators(concatTransformationMatrix(0, 1, -1, 0, x0 + w, y0));
    if (rot === 180) page.pushOperators(concatTransformationMatrix(-1, 0, 0, -1, x0 + w, y0 + h));
    if (rot === 270) page.pushOperators(concatTransformationMatrix(0, -1, 1, 0, x0, y0 + h));
  } else page.pushOperators(concatTransformationMatrix(1, 0, 0, 1, x0, y0));
  const W = compensate ? vw : w, H = compensate ? vh : h;
  page.drawRectangle({ x: 20, y: H - 50, width: 60, height: 30, color: rgb(1, 0, 0) });
  page.drawRectangle({ x: W - 50, y: 20, width: 30, height: 30, color: rgb(0, 0, 1) });
  page.drawText(`UPRIGHT ${label}`, { x: 100, y: H - 45, size: 20, font, color: rgb(0, 0, 0) });
  for (let i = 0; i < 8; i++) page.drawText(`Line ${i + 1} of ${label}: the quick brown fox jumps over the lazy dog.`, { x: 40, y: H - 100 - i * 18, size: 11, font, color: rgb(0.2, 0.2, 0.2) });
  page.pushOperators(popGraphicsState());
}

function noiseJpeg(w, h, quality = 90) {
  const c = createCanvas(w, h); const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  crypto.randomFillSync(img.data);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  ctx.putImageData(img, 0, 0);
  return c.toBuffer('image/jpeg', quality);
}

const A4 = [595.28, 841.89];

// 1. A4 portrait x3
{
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) drawStd(d.addPage(A4), f, `a4p-${i}`);
  await save(d, 'a4-portrait.pdf');
}
// 2. landscape
{
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  drawStd(d.addPage([A4[1], A4[0]]), f, 'land-1');
  await save(d, 'landscape.pdf');
}
// 3. mixed: P, L, P, Letter-L, rot90(compensated; displayed L), rot270(compensated), square
{
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  drawStd(d.addPage(A4), f, 'mix-1-P');
  drawStd(d.addPage([A4[1], A4[0]]), f, 'mix-2-L');
  drawStd(d.addPage(A4), f, 'mix-3-P');
  drawStd(d.addPage([792, 612]), f, 'mix-4-LetterL');
  let p = d.addPage(A4); p.setRotation(degrees(90)); drawStd(p, f, 'mix-5-rot90', { rot: 90 });
  p = d.addPage(A4); p.setRotation(degrees(270)); drawStd(p, f, 'mix-6-rot270', { rot: 270 });
  drawStd(d.addPage([600, 600]), f, 'mix-7-square');
  await save(d, 'mixed.pdf');
}
// 4. rot: 90, 270, 180 compensated + 90 UNcompensated (verifier baseline: must be reported as rotated)
{
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  for (const r of [90, 270, 180]) { const p = d.addPage(A4); p.setRotation(degrees(r)); drawStd(p, f, `rot${r}`, { rot: r }); }
  const p = d.addPage(A4); p.setRotation(degrees(90)); drawStd(p, f, 'rot90-uncomp', { rot: 90, compensate: false });
  await save(d, 'rot.pdf');
}
// 5. cropbox: MediaBox [0 0 700 900] CropBox [50 100 545 742]; MediaBox with non-zero origin; crop+rotate 90
{
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  let p = d.addPage([700, 900]); p.setCropBox(50, 100, 495, 642);
  // junk outside the crop box that must stay invisible
  p.drawRectangle({ x: 0, y: 0, width: 700, height: 900, color: rgb(0.85, 0.85, 0.85) });
  p.drawRectangle({ x: 50, y: 100, width: 495, height: 642, color: rgb(1, 1, 1) });
  p.drawRectangle({ x: 600, y: 800, width: 80, height: 80, color: rgb(0, 0.7, 0) });
  drawStd(p, f, 'crop-1', { box: [50, 100, 495, 642] });
  p = d.addPage([595, 842]); p.setMediaBox(100, 200, 595, 842);
  drawStd(p, f, 'mediaorigin-2', { box: [100, 200, 595, 842] });
  p = d.addPage([700, 900]); p.setCropBox(50, 100, 495, 642); p.setRotation(degrees(90));
  p.drawRectangle({ x: 600, y: 800, width: 80, height: 80, color: rgb(0, 0.7, 0) });
  drawStd(p, f, 'crop-rot90-3', { box: [50, 100, 495, 642], rot: 90 });
  await save(d, 'cropbox.pdf');
}
// 6. annots: URI link over green marker, internal GoTo link to page 2 (+ page 3 for "copy only page 1" test), AcroForm text field
async function annotsDoc(name, fieldValue, title) {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const p1 = d.addPage(A4), p2 = d.addPage(A4), p3 = d.addPage(A4);
  drawStd(p1, f, `${title}-1`); drawStd(p2, f, `${title}-2`); drawStd(p3, f, `${title}-3`);
  p1.drawRectangle({ x: 200, y: 400, width: 100, height: 40, color: rgb(0, 0.7, 0) });
  const uri = d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [200, 400, 300, 440], Border: [0, 0, 0],
    A: { Type: 'Action', S: 'URI', URI: PDFString.of('https://example.com/') } }));
  const go = d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [200, 300, 300, 340], Border: [0, 0, 1],
    Dest: [p2.ref, PDFName.of('XYZ'), 0, 800, null] }));
  const go3 = d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [200, 250, 300, 290], Border: [0, 0, 1],
    A: { Type: 'Action', S: 'GoTo', D: [p3.ref, PDFName.of('Fit')] } }));
  p1.node.set(PDFName.of('Annots'), d.context.obj([uri, go, go3]));
  const form = d.getForm();
  const tf = form.createTextField('name'); tf.setText(fieldValue);
  tf.addToPage(p1, { x: 100, y: 150, width: 200, height: 30, font: f });
  const cb = form.createCheckBox('agree'); cb.addToPage(p2, { x: 100, y: 150, width: 20, height: 20 }); cb.check();
  d.setTitle(title); d.setAuthor('Fixture Author'); d.setSubject('subj'); d.setKeywords(['k1', 'k2']);
  await save(d, name);
}
await annotsDoc('annots.pdf', 'Alice', 'annots');
await annotsDoc('annots2.pdf', 'Bob', 'annotsB');
// 7. outlines + page labels + metadata
{
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const pages = [1, 2, 3].map((i) => { const p = d.addPage(A4); drawStd(p, f, `outl-${i}`); return p; });
  const ctx = d.context;
  const outlRef = ctx.nextRef(); const itemRefs = pages.map(() => ctx.nextRef());
  pages.forEach((p, i) => {
    const o = ctx.obj({ Title: PDFHexString.fromText(`Chapter ${i + 1}`), Parent: outlRef, Dest: [p.ref, PDFName.of('Fit')] });
    if (i > 0) o.set(PDFName.of('Prev'), itemRefs[i - 1]);
    if (i < 2) o.set(PDFName.of('Next'), itemRefs[i + 1]);
    ctx.assign(itemRefs[i], o);
  });
  ctx.assign(outlRef, ctx.obj({ Type: 'Outlines', First: itemRefs[0], Last: itemRefs[2], Count: 3 }));
  d.catalog.set(PDFName.of('Outlines'), outlRef);
  d.catalog.set(PDFName.of('PageLabels'), ctx.obj({ Nums: [0, { S: 'r' }, 1, { S: 'D', St: 1 }] }));
  d.setTitle('Outline Fixture'); d.setAuthor('Fixture Author');
  await save(d, 'outlines.pdf');
}
// 8. inherited /Rotate + /MediaBox from Pages node
{
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage(A4); drawStd(p, f, 'inherit-rot90', { rot: 90 });
  const p2 = d.addPage(A4); drawStd(p2, f, 'inherit-rot90-b', { rot: 90 });
  for (const pg of [p, p2]) { pg.node.delete(PDFName.of('MediaBox')); pg.node.delete(PDFName.of('Rotate')); }
  const parent = p.node.Parent();
  parent.set(PDFName.of('MediaBox'), d.context.obj([0, 0, A4[0], A4[1]]));
  parent.set(PDFName.of('Rotate'), PDFNumber.of(90));
  await save(d, 'inherited.pdf');
}
// 9. page with no /Contents
{
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  drawStd(d.addPage(A4), f, 'nc-1'); d.addPage(A4); drawStd(d.addPage(A4), f, 'nc-3');
  await save(d, 'nocontents.pdf');
}
// 10. shared resources: 20 pages sharing one font + one ~300KB image
{
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const jpg = noiseJpeg(500, 500, 85); console.log('shared jpeg bytes', jpg.length);
  const img = await d.embedJpg(jpg);
  for (let i = 1; i <= 20; i++) { const p = d.addPage(A4); p.drawImage(img, { x: 150, y: 250, width: 300, height: 300 }); drawStd(p, f, `shared-${i}`); }
  await save(d, 'shared.pdf');
}
// 11. big: 200 pages, each with its own noise JPEG  (target ~30-40MB)
if (!process.argv.includes('--nobig')) {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 200; i++) {
    const img = await d.embedJpg(noiseJpeg(560, 560, 80));
    const p = d.addPage(A4); p.drawImage(img, { x: 100, y: 200, width: 400, height: 400 }); drawStd(p, f, `big-${i}`);
  }
  await save(d, 'big.pdf');
}
// 12. encrypted via @cantoo/pdf-lib encrypt()
for (const [name, opts] of [['enc-owner-cantoo.pdf', { ownerPassword: 'owner-pw', permissions: { printing: 'highResolution', copying: false, modifying: false } }],
  ['enc-user-cantoo.pdf', { userPassword: 'user-pw', ownerPassword: 'owner-pw', permissions: {} }]]) {
  try {
    const d = await cantoo.PDFDocument.create(); const f = await d.embedFont(cantoo.StandardFonts.Helvetica);
    for (let i = 1; i <= 2; i++) drawStd(d.addPage(A4), f, `enc-${i}`);
    d.encrypt(opts);
    await save(d, name);
  } catch (e) { console.log(name, 'FAILED', e.message); }
}
// 13. encrypted via qpdf-wasm (AES-256, R6), from a4-portrait.pdf
try {
  const { default: createModule } = await import('@neslinesli93/qpdf-wasm');
  const wasmPath = path.join(here, 'node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm');
  for (const [name, user, owner, bits] of [['enc-owner-qpdf-aes256.pdf', '', 'owner-pw', '256'], ['enc-user-qpdf-aes256.pdf', 'user-pw', 'owner-pw', '256'], ['enc-owner-qpdf-rc4-128.pdf', '', 'owner-pw', '128']]) {
    const qpdf = await createModule({ locateFile: () => wasmPath, noInitialRun: true, print: () => { }, printErr: (s) => console.log('qpdf:', s) });
    qpdf.FS.writeFile('/in.pdf', fs.readFileSync(path.join(fx, 'a4-portrait.pdf')));
    const args = bits === '256' ? ['--encrypt', user, owner, '256', '--modify=none', '--', '/in.pdf', '/out.pdf']
      : ['--allow-weak-crypto', '--encrypt', user, owner, '128', '--use-aes=n', '--modify=none', '--', '/in.pdf', '/out.pdf'];
    const rc = qpdf.callMain(args);
    const out = qpdf.FS.readFile('/out.pdf'); fs.writeFileSync(path.join(fx, name), out); console.log(name, out.length, 'rc', rc);
  }
} catch (e) { console.log('qpdf-wasm FAILED', e.message); }
