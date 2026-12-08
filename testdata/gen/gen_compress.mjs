// node gen_compress.mjs <out dir> [name]  -> text, photos, photos300, png, scan, mixed, optimized, edge (.pdf)
import { PDFDocument, PDFName, PDFNumber, PDFArray, PDFRawStream, rgb, degrees } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { createCanvas } from '@napi-rs/canvas';
import * as pako from 'pako';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { encodeJpeg } from './lib/codecs.mjs';

const OUT = process.argv[2];
mkdirSync(OUT, { recursive: true });
const FONT = readFileSync('C:/Windows/Fonts/arial.ttf'); // local system font, fixture only

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/** Photo-like image: multi-octave smooth value noise + hard-edged shapes + light grain. RGBA. */
function photo(w, h, seed, { gray = false } = {}) {
  const r = rng(seed);
  const acc = new Float32Array(w * h * 3);
  let amp = 1, total = 0;
  for (const cells of [3, 7, 16, 40, 96, 220]) {
    const gw = cells + 2, gh = Math.ceil(cells * h / w) + 2;
    const grid = new Float32Array(gw * gh * 3);
    for (let i = 0; i < grid.length; i++) grid[i] = r();
    for (let y = 0; y < h; y++) {
      const fy = y / h * (gh - 1.001), iy = fy | 0, ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < w; x++) {
        const fx = x / w * (gw - 1.001), ix = fx | 0, tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
        const a = (iy * gw + ix) * 3, b = a + 3, c = a + gw * 3, d = c + 3, o = (y * w + x) * 3;
        for (let k = 0; k < 3; k++) {
          const top = grid[a + k] + (grid[b + k] - grid[a + k]) * sx;
          const bot = grid[c + k] + (grid[d + k] - grid[c + k]) * sx;
          acc[o + k] += (top + (bot - top) * sy) * amp;
        }
      }
    }
    total += amp; amp *= 0.55;
  }
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, o = 0; i < acc.length; i += 3, o += 4) {
    let R = acc[i] / total * 300 - 20, G = acc[i + 1] / total * 300 - 20, B = acc[i + 2] / total * 300 - 20;
    const g = (r() - 0.5) * 10; // sensor grain
    if (gray) { const v = (R + G + B) / 3 + g; out[o] = out[o + 1] = out[o + 2] = v; }
    else { out[o] = R + g; out[o + 1] = G + g; out[o + 2] = B + g; }
    out[o + 3] = 255;
  }
  // hard edges: rectangles and discs
  for (let s = 0; s < 14; s++) {
    const cx = r() * w | 0, cy = r() * h | 0, rw = (0.03 + r() * 0.12) * w | 0, rh = (0.03 + r() * 0.12) * h | 0;
    const col = [r() * 255, r() * 255, r() * 255], disc = r() > 0.5, al = 0.5 + r() * 0.5;
    for (let y = Math.max(0, cy - rh); y < Math.min(h, cy + rh); y++)
      for (let x = Math.max(0, cx - rw); x < Math.min(w, cx + rw); x++) {
        if (disc && ((x - cx) / rw) ** 2 + ((y - cy) / rh) ** 2 > 1) continue;
        const o = (y * w + x) * 4;
        for (let k = 0; k < 3; k++) out[o + k] = out[o + k] * (1 - al) + (gray ? col[0] : col[k]) * al;
      }
  }
  return out;
}

/** Screenshot-like: flat UI colors, sharp text. Returns canvas. */
function screenshot(w, h, seed, { alpha = false } = {}) {
  const r = rng(seed), c = createCanvas(w, h), g = c.getContext('2d');
  if (!alpha) { g.fillStyle = '#f4f5f7'; g.fillRect(0, 0, w, h); }
  g.fillStyle = '#1f2937'; g.fillRect(0, 0, w, h * 0.06);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `hsl(${r() * 360 | 0} 60% ${alpha ? 50 : 88}%)`;
    const x = r() * w * 0.9, y = h * 0.08 + r() * h * 0.85;
    g.fillRect(x | 0, y | 0, (40 + r() * 400) | 0, (20 + r() * 120) | 0);
  }
  g.fillStyle = '#111'; g.font = `${Math.round(h / 60)}px Arial`;
  for (let i = 0; i < 45; i++) g.fillText(`Row ${i}: The quick brown fox jumps over the lazy dog 0123456789 — value ${(r() * 1e6 | 0)}`, w * 0.04, h * 0.1 + i * h / 52);
  return c;
}

/** Scan-like grayscale page: paper texture + noise + dark "text" strokes + slight skew shading. RGBA gray. */
function scanPage(w, h, seed) {
  const r = rng(seed), c = createCanvas(w, h), g = c.getContext('2d');
  g.fillStyle = '#ececea'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#222'; g.font = `${Math.round(w / 52)}px "Times New Roman"`;
  const words = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua'.split(' ');
  for (let line = 0; line < 58; line++) {
    let s = ''; while (s.length < 92) s += words[r() * words.length | 0] + ' ';
    g.save(); g.translate(w * 0.1, h * 0.08 + line * h * 0.0148); g.rotate(0.004); g.fillText(s, 0, 0); g.restore();
  }
  const d = g.getImageData(0, 0, w, h).data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, shade = 1 - 0.06 * (x / w) - 0.04 * (y / h);
    const v = d[o] * shade + (r() - 0.5) * 14;
    d[o] = d[o + 1] = d[o + 2] = v;
  }
  return d;
}

const jpegFromRgba = (rgba, w, h, q, gray = false) => encodeJpeg(rgba, w, h, q, gray, { progressive: false, chroma_subsample: 1, auto_subsample: false });
const LOREM = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. ';

async function newDoc() { const d = await PDFDocument.create(); d.registerFontkit(fontkit); const f = await d.embedFont(FONT, { subset: true }); return [d, f]; }
function textPage(doc, font, n, extra = '') {
  const p = doc.addPage([595.28, 841.89]);
  p.drawText(`Page ${n} heading ${extra}`, { x: 50, y: 790, size: 18, font, color: rgb(0.1, 0.1, 0.4) });
  let y = 760, i = 0;
  while (y > 60) { p.drawText(`${n}.${i++} ${LOREM}`.slice(0, 98), { x: 50, y, size: 10.5, font }); y -= 14; }
  return p;
}
const ONLY = process.argv[3];
const save = async (doc, name, opts = { useObjectStreams: false }) => { if (ONLY && ONLY !== name) return; const b = await doc.save(opts); writeFileSync(`${OUT}/${name}.pdf`, b); console.log(name, b.length); };

// 1. text-only, 30 pages, embedded subset TTF
{
  const [doc, font] = await newDoc();
  for (let n = 1; n <= 30; n++) textPage(doc, font, n);
  await save(doc, 'text');
}
// 2. photo-heavy: 6 x 3600x2400 JPEG q92 4:4:4 placed at 6x4in (600 dpi effective)
{
  const [doc, font] = await newDoc();
  for (let n = 1; n <= 6; n++) {
    const j = await jpegFromRgba(photo(3600, 2400, 100 + n), 3600, 2400, 92);
    const img = await doc.embedJpg(j);
    const p = doc.addPage([595.28, 841.89]);
    p.drawText(`Photo ${n}`, { x: 50, y: 790, size: 16, font });
    p.drawImage(img, { x: 81.6, y: 400, width: 432, height: 288 });
  }
  await save(doc, 'photos');
}
// 3. PNG/Flate-heavy: screenshots (RGB), one RGBA with SMask, one photo stored as PNG
{
  const [doc, font] = await newDoc();
  const pngs = [screenshot(2400, 1600, 1).toBuffer('image/png'), screenshot(2400, 1600, 2).toBuffer('image/png'), screenshot(1600, 1000, 3, { alpha: true }).toBuffer('image/png')];
  const c = createCanvas(2000, 1400); const id = c.getContext('2d').createImageData(2000, 1400); id.data.set(photo(2000, 1400, 7)); c.getContext('2d').putImageData(id, 0, 0);
  pngs.push(c.toBuffer('image/png'));
  let n = 0;
  for (const png of pngs) {
    const img = await doc.embedPng(png);
    const p = doc.addPage([595.28, 841.89]);
    p.drawRectangle({ x: 0, y: 0, width: 595.28, height: 841.89, color: rgb(1, 0.97, 0.85) });
    p.drawText(`PNG ${++n}`, { x: 50, y: 790, size: 16, font });
    const wpt = 480; p.drawImage(img, { x: 57, y: 380, width: wpt, height: wpt * img.height / img.width });
  }
  await save(doc, 'png');
}
// 4. scan-style: 8 pages, A4 @300dpi gray JPEG q85 full-page, no text layer
{
  const doc = await PDFDocument.create();
  for (let n = 1; n <= 8; n++) {
    const W = 2480, H = 3508;
    const img = await doc.embedJpg(await jpegFromRgba(scanPage(W, H, 200 + n), W, H, 85, true));
    doc.addPage([595.28, 841.89]).drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 });
  }
  await save(doc, 'scan');
}
// 5. mixed text + vector + images (+ alpha logo), one landscape page and one /Rotate 90 page
{
  const [doc, font] = await newDoc();
  const ph1 = await doc.embedJpg(await jpegFromRgba(photo(3000, 2000, 31), 3000, 2000, 90));
  const ph2 = await doc.embedJpg(await jpegFromRgba(photo(2400, 2400, 32), 2400, 2400, 90));
  const logo = await doc.embedPng(screenshot(800, 300, 9, { alpha: true }).toBuffer('image/png'));
  for (let n = 1; n <= 10; n++) {
    const p = textPage(doc, font, n, '(mixed)');
    p.drawImage(logo, { x: 430, y: 800, width: 120, height: 45 });
    for (let i = 0; i < 60; i++) p.drawLine({ start: { x: 50 + i * 8, y: 55 }, end: { x: 50 + i * 8 + 30, y: 20 + (i * 7) % 30 }, thickness: 0.5, color: rgb(i / 60, 0.3, 1 - i / 60) });
    p.drawCircle({ x: 500, y: 100, size: 40, borderColor: rgb(0.8, 0, 0), borderWidth: 2, opacity: 0.6, color: rgb(1, 0.9, 0.3) });
    if (n % 3 === 1) { p.drawRectangle({ x: 300, y: 430, width: 260, height: 180, color: rgb(1, 1, 1) }); p.drawImage(ph1, { x: 305, y: 435, width: 250, height: 166.7 }); }
    if (n % 4 === 2) { p.drawRectangle({ x: 50, y: 200, width: 210, height: 210, color: rgb(1, 1, 1) }); p.drawImage(ph2, { x: 55, y: 205, width: 200, height: 200 }); }
  }
  const land = doc.addPage([841.89, 595.28]); land.drawText('Landscape page', { x: 50, y: 540, size: 20, font }); land.drawImage(ph1, { x: 50, y: 60, width: 660, height: 440 });
  const rot = textPage(doc, font, 12, '(rotated 90)'); rot.setRotation(degrees(90));
  await save(doc, 'mixed');
}
// 6. already optimized: text + 150dpi mozjpeg q75 progressive 4:2:0, object streams
{
  const [doc, font] = await newDoc();
  for (let n = 1; n <= 8; n++) {
    const p = textPage(doc, font, n, '(optimized)');
    const j = await encodeJpeg(photo(900, 600, 300 + n), 900, 600, 75);
    p.drawRectangle({ x: 80, y: 300, width: 440, height: 300, color: rgb(1, 1, 1) });
    p.drawImage(await doc.embedJpg(j), { x: 84, y: 306, width: 432, height: 288 });
  }
  await save(doc, 'optimized', { useObjectStreams: true });
}
// 7. edge cases: hand-built raw image XObjects to exercise skip logic
{
  const [doc, font] = await newDoc();
  const ctx = doc.context;
  const W = 1200, H = 800, ph = photo(W, H, 55);
  const rawStream = (bytes, dict) => ctx.register(PDFRawStream.of(ctx.obj({ Type: 'XObject', Subtype: 'Image', Length: bytes.length, ...dict }), bytes));
  const flate = (u8) => pako.deflate(u8, { level: 6 });
  const imgs = {};
  // a) DeviceCMYK Flate
  { const d = new Uint8Array(W * H * 4); for (let i = 0; i < W * H; i++) { d[i * 4] = 255 - ph[i * 4]; d[i * 4 + 1] = 255 - ph[i * 4 + 1]; d[i * 4 + 2] = 255 - ph[i * 4 + 2]; d[i * 4 + 3] = 0; }
    imgs.Cmyk = rawStream(flate(d), { Width: W, Height: H, ColorSpace: 'DeviceCMYK', BitsPerComponent: 8, Filter: 'FlateDecode' }); }
  // b) Indexed (16-color palette) 8bpc Flate
  { const pal = new Uint8Array(48); for (let i = 0; i < 16; i++) { pal[i * 3] = i * 17; pal[i * 3 + 1] = 255 - i * 17; pal[i * 3 + 2] = (i * 53) % 256; }
    const d = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) d[i] = ph[i * 4] >> 4;
    const palRef = ctx.register(PDFRawStream.of(ctx.obj({ Length: 48 }), pal));
    imgs.Idx = rawStream(flate(d), { Width: W, Height: H, ColorSpace: ['Indexed', 'DeviceRGB', 15, palRef], BitsPerComponent: 8, Filter: 'FlateDecode' }); }
  // c) 1-bit DeviceGray Flate (bitonal scan-like)
  { const rowB = Math.ceil(W / 8), d = new Uint8Array(rowB * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ph[(y * W + x) * 4] > 120) d[y * rowB + (x >> 3)] |= 0x80 >> (x & 7);
    imgs.Bit = rawStream(flate(d), { Width: W, Height: H, ColorSpace: 'DeviceGray', BitsPerComponent: 1, Filter: 'FlateDecode' }); }
  // d) /ImageMask stencil
  { const rowB = Math.ceil(W / 8), d = new Uint8Array(rowB * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (((x >> 5) + (y >> 5)) & 1) d[y * rowB + (x >> 3)] |= 0x80 >> (x & 7);
    imgs.Mask = rawStream(flate(d), { Width: W, Height: H, ImageMask: true, BitsPerComponent: 1, Filter: 'FlateDecode' }); }
  // e) ICCBased RGB JPEG (minimal valid sRGB-like matrix/TRC v2 profile)
  { const icc = makeIcc(); const iccRef = ctx.register(PDFRawStream.of(ctx.obj({ N: 3, Alternate: 'DeviceRGB', Length: icc.length }), icc));
    const j = await jpegFromRgba(ph, W, H, 92);
    imgs.Icc = rawStream(j, { Width: W, Height: H, ColorSpace: ['ICCBased', iccRef], BitsPerComponent: 8, Filter: 'DCTDecode' }); }
  // f) RGB Flate with PNG predictor 15 + DecodeParms (what real PNG embedders emit)
  { const row = W * 3, d = new Uint8Array((row + 1) * H);
    for (let y = 0; y < H; y++) { d[y * (row + 1)] = 1; for (let x = 0; x < row; x++) { const c = ph[(y * W + (x / 3 | 0)) * 4 + x % 3], l = x >= 3 ? ph[(y * W + ((x - 3) / 3 | 0)) * 4 + x % 3] : 0; d[y * (row + 1) + 1 + x] = (c - l) & 255; } }
    imgs.Pred = rawStream(flate(d), { Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode', DecodeParms: { Predictor: 15, Colors: 3, BitsPerComponent: 8, Columns: W } }); }
  // g) plain RGB JPEG used inside a Form XObject and also drawn twice at different sizes on a page
  { const j = await jpegFromRgba(photo(2000, 1500, 56), 2000, 1500, 92); imgs.Plain = rawStream(j, { Width: 2000, Height: 1500, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' }); }
  // h) Gray JPEG with /Decode [1 0] (inverted) -> must be skipped or preserved
  { const j = await jpegFromRgba(photo(W, H, 57, { gray: true }), W, H, 90, true); imgs.Inv = rawStream(j, { Width: W, Height: H, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'DCTDecode', Decode: [1, 0] }); }
  // i) 16-bit RGB Flate
  { const d = new Uint8Array(400 * 300 * 6); for (let i = 0; i < 400 * 300; i++) for (let k = 0; k < 3; k++) { d[i * 6 + k * 2] = ph[i * 4 + k]; d[i * 6 + k * 2 + 1] = (i * 7) & 255; }
    imgs.Deep = rawStream(flate(d), { Width: 400, Height: 300, ColorSpace: 'DeviceRGB', BitsPerComponent: 16, Filter: 'FlateDecode' }); }

  const form = ctx.register(ctx.flateStream('q 300 0 0 225 0 0 cm /Plain Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 300, 225], Resources: { XObject: { Plain: imgs.Plain } } }));
  const names = Object.keys(imgs);
  for (let i = 0; i < names.length; i += 2) {
    const p = doc.addPage([595.28, 841.89]);
    p.drawText(`Edge cases: ${names[i]} ${names[i + 1] ?? ''}`, { x: 50, y: 800, size: 14, font });
    const xo = {}; let ops = '0.2 0.4 0.9 rg\n';
    [names[i], names[i + 1]].forEach((nm, k) => { if (!nm) return; xo[nm] = imgs[nm]; ops += `q 360 0 0 240 100 ${470 - k * 300} cm /${nm} Do Q\n`; });
    if (i === 6) { xo.Fm = form; ops += 'q 1 0 0 1 20 20 cm /Fm Do Q\nq 60 0 0 45 480 20 cm /Plain Do Q\n'; }
    const res = p.node.Resources(); res.set(PDFName.of('XObject'), ctx.obj({ ...Object.fromEntries(Object.entries(xo)) }));
    const cs = ctx.register(ctx.flateStream(ops));
    p.node.addContentStream(cs);
    // re-add font resource (drawText created it in Resources already; we only replaced XObject)
  }
  await save(doc, 'edge');
}

// 2b. photo-heavy at a realistic 300 dpi: 6 x 1800x1200 JPEG q88 4:2:0 placed at 6x4in
if (!ONLY || ONLY === 'photos300') {
  const [doc, font] = await newDoc();
  for (let n = 1; n <= 6; n++) {
    const j = await encodeJpeg(photo(1800, 1200, 400 + n), 1800, 1200, 88, false, { progressive: false });
    const img = await doc.embedJpg(j);
    const p = doc.addPage([595.28, 841.89]);
    p.drawText(`Photo ${n} (300 dpi)`, { x: 50, y: 790, size: 16, font });
    p.drawImage(img, { x: 81.6, y: 400, width: 432, height: 288 });
  }
  await save(doc, 'photos300');
}

function makeIcc() {
  // Minimal ICC v2.1 RGB display profile: rXYZ/gXYZ/bXYZ (sRGB D50-adapted), wtpt, r/g/bTRC gamma 2.2, desc, cprt.
  const tags = [];
  const s15 = (v) => { const n = Math.round(v * 65536); return [(n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const xyz = (x, y, z) => new Uint8Array([0x58, 0x59, 0x5a, 0x20, 0, 0, 0, 0, ...s15(x), ...s15(y), ...s15(z)]);
  const curv = new Uint8Array([0x63, 0x75, 0x72, 0x76, 0, 0, 0, 0, 0, 0, 0, 1, 2, 0x33, 0, 0]); // gamma 2.2 (u8.8), padded
  const txt = (s) => { const b = new Uint8Array(8 + s.length + 1); b.set([0x74, 0x65, 0x78, 0x74]); for (let i = 0; i < s.length; i++) b[8 + i] = s.charCodeAt(i); return b; };
  const desc = (s) => { const b = new Uint8Array(12 + s.length + 1 + 4 + 4 + 2 + 1 + 67); b.set([0x64, 0x65, 0x73, 0x63]); new DataView(b.buffer).setUint32(8, s.length + 1); for (let i = 0; i < s.length; i++) b[12 + i] = s.charCodeAt(i); return b; };
  tags.push(['desc', desc('spike sRGB-like')], ['cprt', txt('none')], ['wtpt', xyz(0.9642, 1.0, 0.8249)],
    ['rXYZ', xyz(0.4361, 0.2225, 0.0139)], ['gXYZ', xyz(0.3851, 0.7169, 0.0971)], ['bXYZ', xyz(0.1431, 0.0606, 0.7141)],
    ['rTRC', curv], ['gTRC', curv], ['bTRC', curv]);
  let off = 128 + 4 + tags.length * 12; const parts = [];
  const table = new Uint8Array(4 + tags.length * 12), tv = new DataView(table.buffer); tv.setUint32(0, tags.length);
  tags.forEach(([sig, data], i) => { const pad = (4 - data.length % 4) % 4; for (let k = 0; k < 4; k++) table[4 + i * 12 + k] = sig.charCodeAt(k); tv.setUint32(4 + i * 12 + 4, off); tv.setUint32(4 + i * 12 + 8, data.length); parts.push(data, new Uint8Array(pad)); off += data.length + pad; });
  const out = new Uint8Array(off), dv = new DataView(out.buffer);
  dv.setUint32(0, off); dv.setUint32(8, 0x02100000);
  const put = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  put(12, 'mntr'); put(16, 'RGB '); put(20, 'XYZ '); put(36, 'acsp'); dv.setUint16(24, 2026); dv.setUint16(26, 1); dv.setUint16(28, 1);
  out.set(s15(0.9642), 68); out.set(s15(1.0), 72); out.set(s15(0.8249), 76);
  out.set(table, 128); let o = 128 + table.length; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
