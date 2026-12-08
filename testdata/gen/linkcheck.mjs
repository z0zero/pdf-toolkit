import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const mupdf = await import(pathToFileURL('D:/ClaudeCode/temp/claude/s/661364646087/scratchpad/spike-compress/node_modules/mupdf/dist/mupdf.js').href);
for (const f of process.argv.slice(2)) {
  const D = mupdf.Document.openDocument(readFileSync(f), 'application/pdf'); console.log('### ' + f.replace(/.*[\/]/, ''));
  for (let i = 0; i < D.countPages(); i++) {
    const p = D.loadPage(i); const pm = p.toPixmap(mupdf.Matrix.scale(2, 2), mupdf.ColorSpace.DeviceRGB, false); const w = pm.getWidth(), h = pm.getHeight(), st = pm.getStride(), n = pm.getNumberOfComponents(), px = pm.getPixels();
    const cols = { green: [0, 178, 0], cyan: [0, 178, 178], magenta: [255, 0, 255] }; const bb = {};
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * st + x * n; for (const [k, c] of Object.entries(cols)) if (Math.abs(px[o] - c[0]) < 12 && Math.abs(px[o + 1] - c[1]) < 12 && Math.abs(px[o + 2] - c[2]) < 12) { const b = bb[k] ??= [1e9, 1e9, -1, -1]; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x + 1); b[3] = Math.max(b[3], y + 1); } }
    const tg = Object.entries(bb).map(([k, b]) => [k, b.map((v) => v / 2)]);
    const res = p.getLinks().map((l) => { const r = l.getBounds(); const hit = tg.find(([k, b]) => b.every((v, j) => Math.abs(v - r[j]) < 2.5)); return `[${r.map((v) => Math.round(v))}]=>${hit ? 'COVERS ' + hit[0] : 'MISS'}${l.isExternal() ? '' : ' dest ' + l.getURI()}`; });
    const b = p.getBounds(); console.log(` p${i + 1} ${Math.round(b[2] - b[0])}x${Math.round(b[3] - b[1])} targets ${tg.map(([k, b]) => k + '[' + b.map(Math.round) + ']').join(' ')} | links ${res.join(' ; ')}`);
  }
}
