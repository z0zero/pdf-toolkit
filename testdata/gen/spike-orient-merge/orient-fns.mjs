// Library-agnostic orientation functions (same code as orient.mjs, factored for reuse). make(L) with L = pdf-lib or @cantoo/pdf-lib module.
export function make(L) {
  const { PDFName, PDFArray, PDFNumber, PDFDict, degrees } = L;
  function pageGeom(page) {
    const c = page.getCropBox();
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const vw = rot % 180 ? c.height : c.width, vh = rot % 180 ? c.width : c.height;
    return { box: c, rot, vw, vh, orient: vw > vh ? 'L' : vw < vh ? 'P' : 'S' };
  }
  function optionR(page, dir = 90) { const g = pageGeom(page); page.setRotation(degrees((g.rot + dir + 360) % 360)); }
  async function optionFEmbed(doc, index) {
    const page = doc.getPage(index); const g = pageGeom(page); const { x, y, width: w, height: h } = g.box;
    const emb = await doc.embedPage(page, { left: x, bottom: y, right: x + w, top: y + h });
    const np = doc.insertPage(index, [h, w]); if (g.rot) np.setRotation(degrees(g.rot));
    const s = Math.min(h / w, w / h);
    np.drawPage(emb, { x: (h - s * w) / 2, y: (w - s * h) / 2, xScale: s, yScale: s });
    doc.removePage(index + 1); return np;
  }
  const KEYS = ['Rect', 'QuadPoints', 'L', 'Vertices', 'CL'];
  function optionFInplace(doc, index) {
    const page = doc.getPage(index); const ctx = doc.context; const g = pageGeom(page);
    const { x: x0, y: y0, width: w, height: h } = g.box;
    const s = Math.min(h / w, w / h); const tx = (h - s * w) / 2 - s * x0, ty = (w - s * h) / 2 - s * y0;
    page.node.normalize();
    page.node.wrapContentStreams(ctx.register(ctx.flateStream(`q ${s} 0 0 ${s} ${tx} ${ty} cm ${x0} ${y0} ${w} ${h} re W n\n`)), ctx.register(ctx.flateStream(`\nQ`)));
    page.node.set(PDFName.of('MediaBox'), ctx.obj([0, 0, h, w]));
    for (const k of ['CropBox', 'TrimBox', 'BleedBox', 'ArtBox']) page.node.delete(PDFName.of(k));
    if (g.rot) page.node.set(PDFName.of('Rotate'), PDFNumber.of(g.rot));
    const annots = page.node.Annots();
    if (annots) for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i, PDFDict);
      for (const key of KEYS) { const arr = a.lookupMaybe(PDFName.of(key), PDFArray); if (!arr) continue;
        a.set(PDFName.of(key), ctx.obj(arr.asArray().map((v, j) => { const q = ctx.lookup(v, PDFNumber).asNumber(); return j % 2 === 0 ? s * q + tx : s * q + ty; }))); }
    }
    return { s };
  }
  return { pageGeom, optionR, optionFEmbed, optionFInplace };
}
