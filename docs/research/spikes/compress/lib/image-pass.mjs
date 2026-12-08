// Approach 2: pdf-lib based image downsample/re-encode pass. Pure JS + mozjpeg WASM => runs unchanged in a browser Worker.
// compressPdf(bytes, opts) -> { bytes, stats }
import {
  PDFDocument, PDFName, PDFDict, PDFArray, PDFRef, PDFRawStream, PDFNumber, PDFStream, decodePDFRawStream,
} from '@cantoo/pdf-lib';
import { unzlibSync, zlibSync } from 'fflate';
import { encodeJpeg, decodeJpeg, boxDownsample, jpegInfo } from './codecs.mjs';

const N = (s) => PDFName.of(s);
const mul = (m, c) => [m[0] * c[0] + m[1] * c[2], m[0] * c[1] + m[1] * c[3], m[2] * c[0] + m[3] * c[2], m[2] * c[1] + m[3] * c[3], m[4] * c[0] + m[5] * c[2] + c[4], m[4] * c[1] + m[5] * c[3] + c[5]];

// ---------- content stream walker: find the largest drawn size (in pt) of every image XObject ----------
const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);
function walkContent(bytes, onOp) {
  let i = 0; const n = bytes.length; let stack = [];
  while (i < n) {
    const c = bytes[i];
    if (WS.has(c)) { i++; continue; }
    if (c === 37) { while (i < n && bytes[i] !== 10 && bytes[i] !== 13) i++; continue; }
    if (c === 40) { let depth = 1; i++; while (i < n && depth > 0) { const d = bytes[i]; if (d === 92) i++; else if (d === 40) depth++; else if (d === 41) depth--; i++; } stack.push(null); continue; }
    if (c === 60) { if (bytes[i + 1] === 60) { i += 2; stack.push(null); continue; } while (i < n && bytes[i] !== 62) i++; i++; stack.push(null); continue; }
    if (c === 62) { i += bytes[i + 1] === 62 ? 2 : 1; continue; }
    if (c === 91 || c === 93 || c === 123 || c === 125) { i++; continue; }
    let j = i + (c === 47 ? 1 : 0);
    while (j < n && !WS.has(bytes[j]) && !DELIM.has(bytes[j])) j++;
    const tok = String.fromCharCode.apply(null, bytes.subarray(i, j)); i = j === i ? i + 1 : j;
    if (c === 47) { stack.push(tok); continue; }
    const num = Number(tok);
    if (tok !== '' && !Number.isNaN(num)) { stack.push(num); continue; }
    if (tok === 'BI') { // inline image: skip to EI
      let k = i; while (k < n - 2 && !(bytes[k] === 73 && bytes[k + 1] === 68 && WS.has(bytes[k + 2]) && WS.has(bytes[k - 1]))) k++;
      k += 3; while (k < n - 2 && !(WS.has(bytes[k]) && bytes[k + 1] === 69 && bytes[k + 2] === 73 && (k + 3 >= n || WS.has(bytes[k + 3])))) k++;
      i = k + 3; stack = []; continue;
    }
    onOp(tok, stack); stack = [];
  }
}
function streamBytes(obj) {
  try { if (obj instanceof PDFRawStream) return decodePDFRawStream(obj).decode(); if (obj instanceof PDFStream) return obj.getContents(); } catch { /* undecodable */ }
  return null;
}
function collectPlacements(doc) {
  const ctx = doc.context; const placed = new Map(); let complete = true;
  const visit = (bytes, resources, ctm0, depth) => {
    if (!bytes || !resources) { complete = false; return; }
    const xo = resources.lookupMaybe(N('XObject'), PDFDict); if (!xo) return;
    let ctm = ctm0; const st = [];
    walkContent(bytes, (op, args) => {
      if (op === 'q') st.push(ctm);
      else if (op === 'Q') { if (st.length) ctm = st.pop(); }
      else if (op === 'cm' && args.length >= 6) ctm = mul(args.slice(-6), ctm);
      else if (op === 'Do') {
        const name = args[args.length - 1]; if (typeof name !== 'string') return;
        const raw = xo.get(N(name.slice(1))); const obj = raw instanceof PDFRef ? ctx.lookup(raw) : raw;
        if (!(obj instanceof PDFStream)) return;
        const sub = obj.dict.get(N('Subtype'));
        if (sub === N('Image') && raw instanceof PDFRef) {
          const w = Math.hypot(ctm[0], ctm[1]), h = Math.hypot(ctm[2], ctm[3]); const k = raw.toString();
          const p = placed.get(k) ?? { w: 0, h: 0, n: 0 }; p.w = Math.max(p.w, w); p.h = Math.max(p.h, h); p.n++; placed.set(k, p);
        } else if (sub === N('Form') && depth < 8) {
          const m = obj.dict.lookupMaybe(N('Matrix'), PDFArray); const fm = m ? m.asArray().map((x) => x.asNumber()) : [1, 0, 0, 1, 0, 0];
          visit(streamBytes(obj), obj.dict.lookupMaybe(N('Resources'), PDFDict) ?? resources, mul(fm, ctm), depth + 1);
        }
      }
    });
  };
  for (const page of doc.getPages()) {
    const c = page.node.Contents(); let parts = [];
    if (c instanceof PDFArray) for (let i = 0; i < c.size(); i++) parts.push(streamBytes(c.lookup(i)));
    else if (c) parts.push(streamBytes(c));
    if (parts.some((p) => !p)) { complete = false; continue; }
    const total = parts.reduce((s, p) => s + p.length + 1, 0), all = new Uint8Array(total); let o = 0;
    for (const p of parts) { all.set(p, o); o += p.length; all[o++] = 10; }
    const uu = page.node.lookupMaybe(N('UserUnit'), PDFNumber)?.asNumber() ?? 1;
    visit(all, page.node.Resources(), [uu, 0, 0, uu, 0, 0], 0);
  }
  return { placed, complete };
}

// ---------- image decode helpers ----------
function unpredict(data, predictor, colors, columns) {
  const bpp = colors, row = columns * colors;
  if (predictor === 1 || !predictor) return data;
  if (predictor === 2) { for (let o = 0; o + row <= data.length; o += row) for (let x = bpp; x < row; x++) data[o + x] = (data[o + x] + data[o + x - bpp]) & 255; return data; }
  if (predictor < 10) return null;
  const rows = Math.floor(data.length / (row + 1)), out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y++) {
    const ft = data[y * (row + 1)], s = y * (row + 1) + 1, d = y * row, up = d - row;
    for (let x = 0; x < row; x++) {
      const a = x >= bpp ? out[d + x - bpp] : 0, b = y ? out[up + x] : 0, c = (x >= bpp && y) ? out[up + x - bpp] : 0; let v = data[s + x];
      if (ft === 1) v += a; else if (ft === 2) v += b; else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
      out[d + x] = v & 255;
    }
  }
  return out;
}
const single = (v) => (v instanceof PDFArray ? (v.size() === 1 ? v.get(0) : null) : v);
function colorInfo(ctx, cs) {
  cs = cs instanceof PDFRef ? ctx.lookup(cs) : cs;
  if (cs === N('DeviceRGB') || cs === N('CalRGB')) return { comps: 3 };
  if (cs === N('DeviceGray') || cs === N('CalGray')) return { comps: 1 };
  if (cs instanceof PDFArray) {
    const kind = cs.lookup(0);
    if (kind === N('ICCBased')) { const s = cs.lookup(1); const n = s?.dict?.lookupMaybe(N('N'), PDFNumber)?.asNumber(); if (n === 3 || n === 1) return { comps: n, icc: true }; return { skip: `ICC-N${n}` }; }
    if (kind === N('CalRGB')) return { comps: 3 }; if (kind === N('CalGray')) return { comps: 1 };
    return { skip: `cs-${kind?.toString?.() ?? '?'}` };
  }
  return { skip: `cs-${cs?.toString?.() ?? 'none'}` };
}

/**
 * opts: { dpi, quality, threshold=1.25, lineArt: 'keep'|'downsample'|'jpeg', minGain=0.9, reflate=true, objectStreams=true, encode? }
 */
export async function compressPdf(input, opts) {
  const o = { threshold: 1.25, lineArt: 'keep', minGain: 0.9, reflate: true, objectStreams: true, minPixels: 64 * 64, ...opts };
  const enc = o.encode ?? ((rgba, w, h, q, gray) => encodeJpeg(rgba, w, h, q, gray));
  const stats = { images: 0, recompressed: 0, downsampled: 0, skipped: {}, reflated: 0, bytesSavedImages: 0, noGain: false };
  const skip = (why) => { stats.skipped[why] = (stats.skipped[why] ?? 0) + 1; };
  const doc = await PDFDocument.load(input, { updateMetadata: false });
  const ctx = doc.context;
  const { placed } = collectPlacements(doc);

  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    if (d.get(N('Subtype')) !== N('Image')) {
      // lossless: re-deflate plain Flate streams at max level when it helps (content streams, fonts, ICC...)
      if (o.reflate && single(d.get(N('Filter'))) === N('FlateDecode') && obj.contents.length > 512) {
        try { const z = zlibSync(unzlibSync(obj.contents), { level: 9 }); if (z.length < obj.contents.length) { ctx.assign(ref, PDFRawStream.of(d, z)); d.set(N('Length'), PDFNumber.of(z.length)); stats.reflated++; } } catch { /* leave */ }
      }
      continue;
    }
    stats.images++;
    const W = d.lookupMaybe(N('Width'), PDFNumber)?.asNumber(), H = d.lookupMaybe(N('Height'), PDFNumber)?.asNumber();
    const bpc = d.lookupMaybe(N('BitsPerComponent'), PDFNumber)?.asNumber();
    const filter = single(d.get(N('Filter')) instanceof PDFRef ? ctx.lookup(d.get(N('Filter'))) : d.get(N('Filter')));
    if (d.lookup(N('ImageMask'))?.toString() === 'true') { skip('imagemask'); continue; }
    if (d.has(N('Mask'))) { skip('mask-key'); continue; }
    if (d.has(N('Decode'))) { skip('decode-array'); continue; }
    if (bpc !== 8) { skip(`bpc-${bpc}`); continue; }
    if (!W || !H || W * H < o.minPixels) { skip('tiny'); continue; }
    if (filter !== N('DCTDecode') && filter !== N('FlateDecode')) { skip(`filter-${filter?.toString?.() ?? 'none/chain'}`); continue; }
    const ci = colorInfo(ctx, d.get(N('ColorSpace'))); if (ci.skip) { skip(ci.skip); continue; }
    const pl = placed.get(ref.toString()); if (!pl || !pl.w || !pl.h) { skip('no-placement'); continue; }

    const effDpi = Math.max(W / (pl.w / 72), H / (pl.h / 72));
    const scale = effDpi > o.dpi * o.threshold ? o.dpi / effDpi : 1;
    const isDct = filter === N('DCTDecode');
    let rgba, lineArt = false;
    try {
      if (isDct) {
        const info = jpegInfo(obj.contents);
        if (!info || info.components !== ci.comps || info.precision !== 8) { skip(`jpeg-${info?.components}c`); continue; }
        const dec = await decodeJpeg(obj.contents); if (dec.width !== W || dec.height !== H) { skip('jpeg-dim-mismatch'); continue; }
        rgba = dec.data;
      } else {
        const parms = single(d.lookup(N('DecodeParms')));
        const pred = parms instanceof PDFDict ? parms.lookupMaybe(N('Predictor'), PDFNumber)?.asNumber() ?? 1 : 1;
        const raw = unpredict(unzlibSync(obj.contents), pred, ci.comps, W);
        if (!raw || raw.length < W * H * ci.comps) { skip('flate-undecodable'); continue; }
        lineArt = obj.contents.length / (W * H * ci.comps) < 0.35; // Flate squeezes it well => flat colours / text => JPEG would ring
        if (lineArt && o.lineArt === 'keep') { skip('lineart-kept'); continue; }
        if (lineArt && o.lineArt === 'downsample' && scale === 1) { skip('lineart-kept'); continue; }
        rgba = new Uint8ClampedArray(W * H * 4);
        if (ci.comps === 3) for (let i = 0, j = 0; i < W * H; i++, j += 3) { rgba[i * 4] = raw[j]; rgba[i * 4 + 1] = raw[j + 1]; rgba[i * 4 + 2] = raw[j + 2]; rgba[i * 4 + 3] = 255; }
        else for (let i = 0; i < W * H; i++) { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = raw[i]; rgba[i * 4 + 3] = 255; }
      }
    } catch (e) { skip('decode-error'); continue; }

    let w = W, h = H;
    if (scale < 1) { w = Math.max(1, Math.round(W * scale)); h = Math.max(1, Math.round(H * scale)); rgba = boxDownsample(rgba, W, H, w, h); }
    let out, newFilter;
    if (lineArt && o.lineArt === 'downsample') { // stay lossless-ish: resample then Flate
      const raw = new Uint8Array(w * h * ci.comps);
      if (ci.comps === 3) for (let i = 0, j = 0; i < w * h; i++, j += 3) { raw[j] = rgba[i * 4]; raw[j + 1] = rgba[i * 4 + 1]; raw[j + 2] = rgba[i * 4 + 2]; }
      else for (let i = 0; i < w * h; i++) raw[i] = rgba[i * 4];
      out = zlibSync(raw, { level: 9 }); newFilter = 'FlateDecode';
    } else { out = await enc(rgba, w, h, o.quality, ci.comps === 1); newFilter = 'DCTDecode'; }
    if (out.length > obj.contents.length * o.minGain) { skip('no-gain'); continue; }

    const nd = d.clone(ctx);
    nd.delete(N('DecodeParms')); nd.delete(N('Interpolate'));
    nd.set(N('Filter'), N(newFilter)); nd.set(N('Width'), PDFNumber.of(w)); nd.set(N('Height'), PDFNumber.of(h));
    nd.set(N('BitsPerComponent'), PDFNumber.of(8)); nd.set(N('Length'), PDFNumber.of(out.length));
    ctx.assign(ref, PDFRawStream.of(nd, out)); // SMask + ColorSpace (incl. ICC) refs untouched
    stats.bytesSavedImages += obj.contents.length - out.length; stats.recompressed++; if (scale < 1) stats.downsampled++;
  }
  const bytes = await doc.save({ useObjectStreams: o.objectStreams, addDefaultPage: false, updateFieldAppearances: false });
  if (bytes.length >= input.length) { stats.noGain = true; return { bytes: input, stats }; }
  return { bytes, stats };
}
