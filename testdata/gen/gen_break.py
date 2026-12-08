# python gen_break.py <out dir>  -> a_reuse.pdf, b_rotcrop.pdf, c_variants.pdf, d_screenshot.pdf
# Reviewer break-it fixtures for the compress image pass (docs/research/04-validate-compress-review.md).
import io, os, sys, zlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont
import pikepdf, skimage
from pikepdf import Name, Dictionary, Array, Stream, String

D = os.path.join(os.path.dirname(skimage.__file__), 'data')
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
FL = Name.FlateDecode


def photo(name, w, mode='RGB'):
    im = Image.open(os.path.join(D, name)).convert('RGB')
    return im.resize((w, int(w * im.height / im.width)), Image.LANCZOS).convert(mode)


def jpeg(im, q=92, **kw):
    b = io.BytesIO()
    kw.setdefault('subsampling', 0)
    im.save(b, 'JPEG', quality=q, **kw)
    return b.getvalue()


class Doc:
    def __init__(self):
        self.pdf = pikepdf.new()
        self.n = 0

    def img(self, data, w, h, cs, **extra):
        st = Stream(self.pdf, data)
        st.Type = Name.XObject
        st.Subtype = Name.Image
        st.Width, st.Height, st.BitsPerComponent, st.ColorSpace = w, h, 8, cs
        for k, v in extra.items():
            st['/' + k] = v
        return st

    def page(self, xobjects, ops, size=(595.28, 841.89), label='', textpos=(50, 800), res_extra=None, **extra):
        self.n += 1
        if isinstance(ops, str):
            ops = ops.encode('latin1')
        ops = ops + f' BT /F1 12 Tf {textpos[0]} {textpos[1]} Td (Break page {self.n} {label} text must survive) Tj ET'.encode()
        font = Dictionary(Type=Name.Font, Subtype=Name.Type1, BaseFont=Name.Helvetica)
        res = Dictionary(XObject=Dictionary(xobjects), Font=Dictionary(F1=font))
        for k, v in (res_extra or {}).items():
            res['/' + k] = v
        d = Dictionary(Type=Name.Page, MediaBox=Array([0, 0, *size]), Contents=Stream(self.pdf, ops), Resources=res)
        for k, v in extra.items():
            d['/' + k] = v
        self.pdf.pages.append(pikepdf.Page(d))
        return self.pdf.pages[-1]

    def save(self, name):
        p = os.path.join(OUT, name)
        self.pdf.save(p, object_stream_mode=pikepdf.ObjectStreamMode.disable, compress_streams=False)
        print(name, os.path.getsize(p))


def form(pdf, ops, bbox, res=None, **extra):
    f = Stream(pdf, ops)
    f.Type = Name.XObject
    f.Subtype = Name.Form
    f.BBox = Array(bbox)
    if res is not None:
        f.Resources = res
    for k, v in extra.items():
        f['/' + k] = v
    return f


# ---------- A: image reused small in page content and LARGE elsewhere ----------
d = Doc()
pdf = d.pdf
# A1 annotation appearance (stamp) draws it 400 pt wide; page content draws it 24 pt wide
im = photo('astronaut.png', 1600)
I = d.img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)
ap = form(pdf, b'q 400 0 0 400 0 0 cm /Im0 Do Q', [0, 0, 400, 400], Dictionary(XObject=Dictionary(Im0=I)))
pg = d.page({'/Im0': I}, 'q 24 0 0 24 50 760 cm /Im0 Do Q', label='annot-AP')
pg.obj.Annots = Array([pdf.make_indirect(Dictionary(Type=Name.Annot, Subtype=Name.Stamp, Rect=Array([100, 300, 500, 700]), F=4,
                                                    AP=Dictionary(N=ap), Contents=String('stamp')))])
# A2 tiling pattern paints it 400 pt wide; page content draws it 24 pt wide
im = photo('coffee.png', 1600)
I = d.img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)
pat = Stream(pdf, b'q 400 0 0 267 0 0 cm /Im0 Do Q')
pat.Type = Name.Pattern
pat.PatternType = 1
pat.PaintType = 1
pat.TilingType = 1
pat.BBox = Array([0, 0, 400, 267])
pat.XStep = 400
pat.YStep = 267
pat.Matrix = Array([1, 0, 0, 1, 100, 300])
pat.Resources = Dictionary(XObject=Dictionary(Im0=I))
d.page({'/Im0': I}, 'q 24 0 0 16 50 760 cm /Im0 Do Q /Pattern cs /P0 scn 100 300 400 267 re f', label='pattern',
       res_extra={'Pattern': Dictionary(P0=pat)})
# A3 control: only in annotation AP (never in page content) -> should use the full-page fallback
im = photo('rocket.jpg', 1600)
I = d.img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)
ap = form(pdf, b'q 400 0 0 267 0 0 cm /Im0 Do Q', [0, 0, 400, 267], Dictionary(XObject=Dictionary(Im0=I)))
pg = d.page({}, '', label='annot-only')
pg.obj.Annots = Array([pdf.make_indirect(Dictionary(Type=Name.Annot, Subtype=Name.Stamp, Rect=Array([100, 300, 500, 567]), F=4, AP=Dictionary(N=ap)))])
d.save('a_reuse.pdf')

# ---------- B: /Rotate 90, CropBox offset, MediaBox with non-zero origin, links + image drawn twice ----------
d = Doc()
pdf = d.pdf
im = photo('motorcycle_left.png', 2000)
I = d.img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)
pg = d.page({'/Im0': I}, 'q 400 0 0 270 120 300 cm /Im0 Do Q q 60 0 0 40 120 600 cm /Im0 Do Q', label='rot90-crop', textpos=(120, 700),
            Rotate=90, CropBox=Array([70, 110, 560, 780]))
pg.obj.MediaBox = Array([20, 30, 615.28, 871.89])
pg.obj.Annots = Array([
    pdf.make_indirect(Dictionary(Type=Name.Annot, Subtype=Name.Link, Rect=Array([120, 300, 520, 570]), Border=Array([0, 0, 2]),
                                 C=Array([1, 0, 0]), A=Dictionary(S=Name.URI, URI=String('https://example.invalid/target')))),
    pdf.make_indirect(Dictionary(Type=Name.Annot, Subtype=Name.Link, Rect=Array([120, 690, 400, 715]), Border=Array([0, 0, 1]),
                                 Dest=Array([pg.obj, Name.XYZ, 100, 500, 0])))])
im = photo('chelsea.png', 1800)
I = d.img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)
d.page({'/Im0': I}, 'q -300 0 0 -200 400 600 cm /Im0 Do Q', label='rot270-flip', Rotate=270, TrimBox=Array([10, 10, 580, 830]))
d.save('b_rotcrop.pdf')

# ---------- C: JPEG / image variants ----------
d = Doc()
pdf = d.pdf


def P(data, w, h, cs, label, **extra):
    I = d.img(data, w, h, cs, Filter=Name.DCTDecode, **extra)
    d.page({'/Im0': I}, f'q 400 0 0 {400 * h / w:.2f} 90 350 cm /Im0 Do Q', label=label)
    return I


im = photo('astronaut.png', 1800)
P(jpeg(im, progressive=True), im.width, im.height, Name.DeviceRGB, 'progressive-rgb')  # 1
cm = photo('coffee.png', 1800, 'CMYK')
P(jpeg(cm), cm.width, cm.height, Name.DeviceCMYK, 'cmyk-decode', Decode=Array([1, 0] * 4))  # 2
P(jpeg(cm), cm.width, cm.height, Name.DeviceCMYK, 'cmyk-nodecode')  # 3
g = photo('rocket.jpg', 1800, 'L')
P(jpeg(g, progressive=True), g.width, g.height,
  Array([Name.CalGray, Dictionary(WhitePoint=Array([0.9505, 1, 1.089]), Gamma=2.2)]), 'gray-calgray-progressive')  # 4
im = photo('motorcycle_left.png', 1800)
P(jpeg(im, subsampling=1), im.width, im.height, Name.DeviceRGB, 'ycc-422')  # 5
P(jpeg(im, subsampling=2, restart_marker_blocks=4, optimize=True), im.width, im.height, Name.DeviceRGB, 'ycc-420-restart')  # 6
try:
    P(jpeg(im, keep_rgb=True), im.width, im.height, Name.DeviceRGB, 'rgb-coded-jpeg')  # 7
except Exception as e:
    print('keep_rgb unsupported', e)
    d.page({}, '', label='placeholder')
im2 = im.resize((1799, 1201))
P(jpeg(im2, subsampling=2), 1799, 1201, Name.DeviceRGB, 'odd-420')  # 8
# 9 hard-edged SMask stored as DCT gray, different size from base
im = photo('chelsea.png', 1500)
yy, xx = np.mgrid[0:500, 0:750]
alpha = Image.fromarray(((np.hypot(xx - 375, yy - 250) < 240) * 255).astype(np.uint8))
sm = d.img(jpeg(alpha, 95), 750, 500, Name.DeviceGray, Filter=Name.DCTDecode)
I = d.img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode, SMask=sm)
d.page({'/Im0': I}, '0.9 0.2 0.2 rg 0 0 595 842 re f q 400 0 0 267 90 350 cm /Im0 Do Q', label='smask-dct')
# 10 colour-key /Mask, Flate RGB photo
im = photo('retina.jpg', 1200)
a = np.asarray(im)
I = d.img(zlib.compress(a.tobytes(), 6), im.width, im.height, Name.DeviceRGB, Filter=FL, Mask=Array([0, 12, 0, 12, 0, 12]))
d.page({'/Im0': I}, '0.2 0.8 0.3 rg 0 0 595 842 re f q 400 0 0 400 90 250 cm /Im0 Do Q', label='colorkey')
# 11 Indexed photo (256 colours), Flate
pi = photo('coffee.png', 1500).quantize(256)
pal = bytes(pi.getpalette()[:768])
I = d.img(zlib.compress(pi.tobytes(), 6), pi.width, pi.height, Array([Name.Indexed, Name.DeviceRGB, 255, String(pal)]), Filter=FL)
d.page({'/Im0': I}, 'q 400 0 0 267 90 350 cm /Im0 Do Q', label='indexed')
# 12 name with escaped char, form without own /Resources, inline image containing " EI " bytes, odd string, Flate content
im = photo('ihc.png', 1600)
I = d.img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)
fm = form(pdf, b'q 0.5 0 0 0.5 0 0 cm q 800 0 0 600 0 0 cm /Im#20A Do Q Q', [0, 0, 800, 600])
inline = b'q 20 0 0 20 500 780 cm BI /W 4 /H 4 /CS /G /BPC 8 ID \x00 EI \x10 EI Q\x80EI \x00\x00\x00\x00\x00\x00 EI Q '
ops = inline + b'q 1 0 0 1 90 350 cm /Fm0 Do Q BT /F1 8 Tf 50 60 Td (unbalanced \\( paren /Im#20A Do) Tj ET'
pg = d.page({'/Im A': I, '/Fm0': fm}, ops, label='escaped-name-form')
c = Stream(pdf, zlib.compress(pg.obj.Contents.read_bytes()))
c.Filter = FL
pg.obj.Contents = c
# 13 Flate RGB photo with PNG predictor 12 (all rows Up) + a 16-bit gray sibling (must be skipped)
im = photo('astronaut.png', 1000)
a = np.asarray(im)
H, W, C = a.shape
rows = a.reshape(H, W * C).astype(np.int16)
up = np.vstack([np.zeros((1, W * C), np.int16), rows[:-1]])
pdata = np.hstack([np.full((H, 1), 2, np.uint8), ((rows - up) % 256).astype(np.uint8)]).tobytes()
I = d.img(zlib.compress(pdata, 6), W, H, Name.DeviceRGB, Filter=FL, DecodeParms=Dictionary(Predictor=12, Colors=3, Columns=W))
g16 = (np.asarray(photo('coffee.png', 800, 'L')).astype('>u2') * 257)
I2 = d.img(zlib.compress(g16.tobytes(), 6), g16.shape[1], g16.shape[0], Name.DeviceGray, Filter=FL)
I2.BitsPerComponent = 16
d.page({'/Im0': I, '/Im1': I2}, 'q 300 0 0 300 50 420 cm /Im0 Do Q q 300 0 0 200 50 150 cm /Im1 Do Q', label='pred12+16bit')
d.save('c_variants.pdf')

# ---------- D: screenshot-like Flate image above the line-art threshold ----------
d = Doc()
pdf = d.pdf
W, H = 1800, 1200
rng = np.random.default_rng(7)
yy, xx = np.mgrid[0:H, 0:W]
bg = np.stack([200 + 40 * xx / W, 215 + 30 * yy / H, 235 - 30 * xx / W], -1) + rng.normal(0, 6, (H, W, 3))
shot = Image.fromarray(np.clip(bg, 0, 255).astype(np.uint8))
dr = ImageDraw.Draw(shot)


def font(sz):
    for f in ('arial.ttf', 'segoeui.ttf', 'DejaVuSans.ttf'):
        try:
            return ImageFont.truetype(f, sz)
        except Exception:
            pass
    return ImageFont.load_default()


cols = [(200, 0, 0), (0, 90, 200), (0, 130, 0), (20, 20, 20), (150, 0, 150)]
y = 20
for i in range(29):
    sz = [14, 16, 18, 20, 24, 28][i % 6]
    dr.text((30, y), f'Row {i}: The quick brown fox jumps over the lazy dog 0123456789 size {sz}px  Rp 1.234.567,89  il1I| O0o',
            fill=cols[i % 5], font=font(sz))
    y += sz + 18
a = np.asarray(shot)
raw = zlib.compress(a.tobytes(), 6)
print('screenshot flate ratio', len(raw) / a.size)
I = d.img(raw, W, H, Name.DeviceRGB, Filter=FL)
d.page({'/Im0': I}, 'q 540 0 0 360 27 400 cm /Im0 Do Q', label='screenshot')  # 240 dpi
d.save('d_screenshot.pdf')
