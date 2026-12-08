// node render.mjs <pdf> <pageIndex> <dpi> <out.png>
import { readFileSync, writeFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
const [pdf, pi, dpi, out] = process.argv.slice(2);
const doc = mupdf.Document.openDocument(readFileSync(pdf), 'application/pdf');
const pm = doc.loadPage(+pi).toPixmap(mupdf.Matrix.scale(dpi / 72, dpi / 72), mupdf.ColorSpace.DeviceRGB, false);
writeFileSync(out, pm.asPNG());
