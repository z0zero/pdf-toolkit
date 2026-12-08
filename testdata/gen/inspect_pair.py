# python inspect_pair.py orig.pdf out.pdf [pngprefix]  -> per-page image table, box/annot diff, per-page PSNR @150dpi (annotations drawn)
import sys, json, math
import numpy as np
import pikepdf, pymupdf

o, n = sys.argv[1], sys.argv[2]
prefix = sys.argv[3] if len(sys.argv) > 3 else None
po, pn = pikepdf.open(o), pikepdf.open(n)


def imgs(page, seen=None):
    out = {}

    def walk(res, pre):
        if res is None or '/XObject' not in res:
            return
        for k, x in res.XObject.items():
            if x.get('/Subtype') == '/Image':
                out[pre + k] = f"{int(x.Width)}x{int(x.Height)} {x.get('/Filter')} cs={str(x.get('/ColorSpace'))[:28]} len={len(x.read_raw_bytes())}" + (
                    f" smask={int(x.SMask.Width)}x{int(x.SMask.Height)} {x.SMask.get('/Filter')}" if '/SMask' in x else '')
            elif x.get('/Subtype') == '/Form':
                walk(x.get('/Resources'), pre + k)
    walk(page.obj.get('/Resources'), '')
    for a in page.obj.get('/Annots', []):
        if '/AP' in a and '/N' in a.AP:
            walk(a.AP.N.get('/Resources'), 'AP')
    r = page.obj.get('/Resources')
    if r is not None and '/Pattern' in r:
        for k, p in r.Pattern.items():
            walk(p.get('/Resources'), 'PAT' + k)
    return out


def geom(page):
    d = page.obj
    g = {k: [round(float(v), 2) for v in d[k]] for k in ('/MediaBox', '/CropBox', '/TrimBox', '/BleedBox', '/ArtBox') if k in d}
    g['Rotate'] = int(d.get('/Rotate', 0))
    g['UserUnit'] = float(d.get('/UserUnit', 1))
    ann = []
    for a in d.get('/Annots', []):
        e = {'sub': str(a.Subtype), 'rect': [round(float(v), 2) for v in a.Rect]}
        if '/A' in a:
            e['uri'] = str(a.A.get('/URI'))
        if '/Dest' in a:
            e['dest'] = [str(x) if not isinstance(x, pikepdf.Dictionary) else 'page%d' % (list(p.obj.objgen for p in a.Dest[0].owner.pages).index(a.Dest[0].objgen) if False else 0) for x in a.Dest][1:]
            e['destpage'] = a.Dest[0].objgen == d.objgen
        ann.append(e)
    g['annots'] = ann
    return g


mo, mn = pymupdf.open(o), pymupdf.open(n)
ok = True
print(f'pages {len(po.pages)} -> {len(pn.pages)}')
for i, (a, b) in enumerate(zip(po.pages, pn.pages)):
    ga, gb = geom(a), geom(b)
    same = ga == gb
    ok &= same
    ia, ib = imgs(a), imgs(b)
    ra = mo[i].get_pixmap(dpi=150, annots=True)
    rb = mn[i].get_pixmap(dpi=150, annots=True)
    A = np.frombuffer(ra.samples, np.uint8).astype(np.float64)
    B = np.frombuffer(rb.samples, np.uint8).astype(np.float64)
    ps = None
    if A.shape == B.shape:
        mse = ((A - B) ** 2).mean()
        ps = 99 if mse == 0 else round(10 * math.log10(65025 / mse), 2)
    ta, tb = mo[i].get_text(), mn[i].get_text()
    print(f'p{i + 1} geom+annots same={same} text same={ta == tb} psnr150={ps}')
    if not same:
        print('   ORIG', json.dumps(ga))
        print('   OUT ', json.dumps(gb))
    for k in ia:
        print(f'   {k}: {ia[k]}  ->  {ib.get(k)}' if ia[k] != ib.get(k) else f'   {k}: {ia[k]}  (unchanged)')
    if prefix:
        ra.save(f'{prefix}-p{i + 1}-orig.png')
        rb.save(f'{prefix}-p{i + 1}-out.png')
print('outlines', len(po.Root.get('/Outlines', {}).keys()) if '/Outlines' in po.Root else None, '->', len(pn.Root.get('/Outlines', {}).keys()) if '/Outlines' in pn.Root else None)
