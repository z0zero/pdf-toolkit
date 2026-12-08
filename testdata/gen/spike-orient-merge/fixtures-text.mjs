// text-heavy / many-object fixture: 2000 pages, ~60 lines each, uncompressed object streams off (many small objects)
import { PDFDocument, StandardFonts } from 'pdf-lib'; import fs from 'node:fs';
const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
for (let i = 0; i < 2000; i++) { const p = d.addPage([595.28, 841.89]); for (let l = 0; l < 60; l++) p.drawText(`Page ${i + 1} line ${l + 1}: lorem ipsum dolor sit amet ${Math.random().toString(36).slice(2)} ${Math.random().toString(36).slice(2)}`, { x: 40, y: 800 - l * 13, size: 9, font: f }); }
const b = await d.save({ useObjectStreams: false }); fs.writeFileSync('fx/text2000.pdf', b); console.log('text2000.pdf', b.length);
