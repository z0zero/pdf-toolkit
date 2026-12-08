// Verifier: renders PDFs with pdfjs-dist and reports per-page geometry, marker positions, text, annots.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fontUrl = pathToFileURL(path.join(here, 'node_modules/pdfjs-dist/standard_fonts')).href + '/';

const r2 = (n) => Math.round(n * 100) / 100;

function classify(px, w, h) {
  // centroid + bbox for red / blue / green pixels + overall non-white bbox
  const acc = {
    red: { n: 0, sx: 0, sy: 0, x0: 1e9, y0: 1e9, x1: -1, y1: -1 },
    blue: { n: 0, sx: 0, sy: 0, x0: 1e9, y0: 1e9, x1: -1, y1: -1 },
    green: { n: 0, sx: 0, sy: 0, x0: 1e9, y0: 1e9, x1: -1, y1: -1 },
    ink: { n: 0, sx: 0, sy: 0, x0: 1e9, y0: 1e9, x1: -1, y1: -1 },
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const R = px[i], G = px[i + 1], B = px[i + 2], A = px[i + 3];
    let k = null;
    if (A < 10) continue;
    if (R > 200 && G < 60 && B < 60) k = 'red';
    else if (B > 200 && R < 60 && G < 60) k = 'blue';
    else if (G > 150 && R < 60 && B < 60) k = 'green';
    const add = (a) => { a.n++; a.sx += x; a.sy += y; if (x < a.x0) a.x0 = x; if (y < a.y0) a.y0 = y; if (x > a.x1) a.x1 = x; if (y > a.y1) a.y1 = y; };
    if (k) add(acc[k]);
    if (R < 235 || G < 235 || B < 235) add(acc.ink);
  }
  const out = {};
  for (const k of Object.keys(acc)) {
    const a = acc[k];
    out[k] = a.n ? { n: a.n, cx: r2(a.sx / a.n / w), cy: r2(a.sy / a.n / h), bbox: [a.x0, a.y0, a.x1 + 1, a.y1 + 1], bw: a.x1 + 1 - a.x0, bh: a.y1 + 1 - a.y0 } : null;
  }
  return out;
}

export function orientationOf(m) {
  // red marker drawn at visual top-left, blue at visual bottom-right, red is 2:1 wide
  if (!m.red || !m.blue) return 'no-markers';
  const r = m.red, b = m.blue;
  if (r.cx < 0.5 && r.cy < 0.5 && b.cx > 0.5 && b.cy > 0.5) return 'upright';
  if (r.cx > 0.5 && r.cy < 0.5 && b.cx < 0.5 && b.cy > 0.5) return 'rotated-90cw';
  if (r.cx > 0.5 && r.cy > 0.5 && b.cx < 0.5 && b.cy < 0.5) return 'rotated-180';
  if (r.cx < 0.5 && r.cy > 0.5 && b.cx > 0.5 && b.cy < 0.5) return 'rotated-90ccw';
  return 'unknown';
}

export async function inspect(data, { password, render = true, maxPages = 50 } = {}) {
  const task = pdfjs.getDocument({ data: new Uint8Array(data), password, standardFontDataUrl: fontUrl, verbosity: 0, useSystemFonts: false });
  const doc = await task.promise;
  const res = { numPages: doc.numPages, pages: [] };
  try { const md = await doc.getMetadata(); res.info = md.info; res.hasXmp = !!md.metadata; } catch (e) { res.infoErr = String(e); }
  try { const o = await doc.getOutline(); res.outline = o ? o.map((x) => x.title) : null; res.outlineRaw = o; } catch (e) { res.outlineErr = String(e); }
  try { res.pageLabels = await doc.getPageLabels(); } catch { }
  try { const f = await doc.getFieldObjects(); res.fields = f ? Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.map((x) => ({ value: x.value, page: x.page, rect: x.rect?.map(r2) }))])) : null; } catch (e) { res.fieldsErr = String(e); }
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const p = { n: i, view: page.view.map(r2), rotate: page.rotate, vw: r2(vp.width), vh: r2(vp.height), orient: vp.width > vp.height ? 'L' : vp.width < vp.height ? 'P' : 'S' };
    const tc = await page.getTextContent();
    p.text = tc.items.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    // text angle in viewport space
    const angles = new Set();
    for (const it of tc.items) {
      if (!it.str.trim()) continue;
      const t = pdfjs.Util.transform(vp.transform, it.transform);
      angles.add(Math.round(Math.atan2(t[1], t[0]) * 180 / Math.PI));
      p.fontPx = r2(Math.hypot(t[0], t[1]));
    }
    p.textAngles = [...angles];
    const an = await page.getAnnotations();
    p.annots = an.map((a) => {
      const [x0, y0] = vp.convertToViewportPoint(a.rect[0], a.rect[1]); const [x1, y1] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
      return { subtype: a.subtype, url: a.url, dest: a.dest ? (typeof a.dest === 'string' ? a.dest : 'explicit') : undefined, fieldName: a.fieldName, fieldValue: a.fieldValue, vrect: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)].map(r2) };
    });
    // resolve explicit dests to page index
    for (let j = 0; j < an.length; j++) {
      if (Array.isArray(an[j].dest)) {
        try { p.annots[j].destPage = (await doc.getPageIndex(an[j].dest[0])) + 1; } catch (e) { p.annots[j].destPage = 'ERR ' + e.message; }
      }
    }
    if (render) {
      const cf = doc.canvasFactory.create(Math.ceil(vp.width), Math.ceil(vp.height));
      await page.render({ canvasContext: cf.context, canvas: cf.canvas, viewport: vp, annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS === undefined ? 1 : pdfjs.AnnotationMode.ENABLE }).promise;
      const img = cf.context.getImageData(0, 0, cf.canvas.width, cf.canvas.height);
      p.markers = classify(img.data, cf.canvas.width, cf.canvas.height);
      p.upright = orientationOf(p.markers);
      p.redAspect = p.markers.red ? r2(p.markers.red.bw / p.markers.red.bh) : null;
      // does each link annot rect cover the green marker centroid?
      if (p.markers.green) {
        const gx = p.markers.green.cx * cf.canvas.width, gy = p.markers.green.cy * cf.canvas.height;
        for (const a of p.annots) a.coversGreen = gx >= a.vrect[0] && gx <= a.vrect[2] && gy >= a.vrect[1] && gy <= a.vrect[3];
      }
      if (process.env.DUMP_PNG) fs.writeFileSync(path.join(here, 'out', `${process.env.DUMP_PNG}-p${i}.png`), cf.canvas.toBuffer('image/png'));
    }
    res.pages.push(p);
  }
  await task.destroy();
  return res;
}

export function brief(r) {
  return r.pages.map((p) => {
    const m = p.markers || {};
    return `p${p.n} view=[${p.view}] rot=${p.rotate} vp=${p.vw}x${p.vh}(${p.orient}) ${p.upright ?? ''} redAR=${p.redAspect} red=${m.red ? m.red.cx + ',' + m.red.cy + ' ' + m.red.bw + 'x' + m.red.bh : '-'} ink=${m.ink ? JSON.stringify(m.ink.bbox) : '-'} textAng=${JSON.stringify(p.textAngles)} font=${p.fontPx} text="${p.text}" annots=${JSON.stringify(p.annots)}`;
  }).join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const f of process.argv.slice(2)) {
    const [file, pw] = f.split('::');
    console.log('### ' + file);
    try {
      const r = await inspect(fs.readFileSync(file), { password: pw });
      console.log(brief(r));
      console.log(JSON.stringify({ info: r.info && { Title: r.info.Title, Author: r.info.Author, Producer: r.info.Producer, IsAcroFormPresent: r.info.IsAcroFormPresent, EncryptFilterName: r.info.EncryptFilterName }, outline: r.outline, pageLabels: r.pageLabels, fields: r.fields }));
    } catch (e) { console.log('ERROR', e.name, e.message); }
  }
}
