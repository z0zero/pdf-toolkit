# Generates two more realistic fixtures into ../spike-compress/fixtures : realphoto.pdf, scanreal.pdf
# Real photographic pixels come ONLY from files physically inside the scikit-image wheel (skimage/data/*.png|jpg) - no downloads.
import io, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import pikepdf, skimage
from pikepdf import Name, Dictionary, Array, Stream

D = os.path.join(os.path.dirname(skimage.__file__), 'data')
OUT = os.path.join(os.path.dirname(__file__), '..', 'spike-compress', 'fixtures')
rng = np.random.default_rng(42)

def load(name, scale=1, noise=0.0):
    im = Image.open(os.path.join(D, name)).convert('RGB')
    if scale != 1:
        im = im.resize((im.width * scale, im.height * scale), Image.LANCZOS)
    if noise:
        a = np.asarray(im).astype(np.float32) + rng.normal(0, noise, (im.height, im.width, 3))
        im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    return im

def jpeg(im, q, sub=0):
    b = io.BytesIO(); im.save(b, 'JPEG', quality=q, subsampling=sub); return b.getvalue()

def add_page(pdf, items, text=None, size=(595.28, 841.89)):
    """items: list of (kind, data, w_px, h_px, x, y, w_pt, h_pt, extra_dict)"""
    xo = Dictionary(); ops = []
    for i, (data, d, x, y, w, h) in enumerate(items):
        st = Stream(pdf, data); st.Type = Name.XObject; st.Subtype = Name.Image
        for k, v in d.items(): st[k] = v
        xo[f'/Im{i}'] = st
        ops.append(f'q {w:.2f} 0 0 {h:.2f} {x:.2f} {y:.2f} cm /Im{i} Do Q')
    res = Dictionary(XObject=xo)
    if text:
        res.Font = Dictionary(F1=Dictionary(Type=Name.Font, Subtype=Name.Type1, BaseFont=Name.Helvetica, Encoding=Name.WinAnsiEncoding))
        yy = size[1] - 50
        for line in text:
            ops.append(f'BT /F1 11 Tf 50 {yy:.1f} Td ({line}) Tj ET'); yy -= 14
    page = Dictionary(Type=Name.Page, MediaBox=Array([0, 0, size[0], size[1]]), Resources=res,
                      Contents=Stream(pdf, '\n'.join(ops).encode()))
    pdf.pages.append(pikepdf.Page(page))

def jd(im, gray=False):
    return {'/Width': im.width, '/Height': im.height, '/ColorSpace': Name.DeviceGray if gray else Name.DeviceRGB, '/BitsPerComponent': 8, '/Filter': Name.DCTDecode}

# ---------------- realphoto ----------------
pdf = pikepdf.new()
LOREM = 'Real photographic content from the scikit-image wheel test images. Caption text must stay extractable.'
specs = [  # (file, scale, noise, q, width_pt)  -> effective dpi = px / (width_pt/72)
    ('astronaut.png', 3, 1.5, 92, 368.6),      # 1536 px @ 300 dpi  (camera photo, oversampled)
    ('coffee.png', 5, 1.5, 92, 432),           # 3000x2000 @ 500 dpi (phone photo pasted into a doc)
    ('motorcycle_left.png', 3, 1.5, 90, 432),  # ~2200 px @ ~370 dpi
    ('chelsea.png', 1, 0, 88, 324.7),          # 451 px @ 100 dpi  (web image - should be left alone)
    ('retina.jpg', 1, 0, 90, 338.6),           # 1411 px @ 300 dpi
    ('hubble_deep_field.jpg', 1, 0, 90, 418.6),# 872 px @ 150 dpi
    ('rocket.jpg', 2, 1.0, 92, 432),           # 1280 px @ 213 dpi
    ('ihc.png', 2, 0, 90, 307.2),              # microscopy, 1024 px @ 240 dpi
]
for n, (f, sc, nz, q, wpt) in enumerate(specs, 1):
    im = load(f, sc, nz); hpt = wpt * im.height / im.width
    add_page(pdf, [(jpeg(im, q), jd(im), 80, 760 - hpt - 60, wpt, hpt)], [f'Photo page {n}: {f} {im.width}x{im.height} px', LOREM, LOREM[::-1].replace('(', '').replace(')', '')])
# one lossless real photo (PNG-style Flate RGB, predictor-less) as produced by "insert picture" of a PNG
im = load('astronaut.png', 2, 0)
import zlib
add_page(pdf, [(zlib.compress(im.tobytes(), 6), {'/Width': im.width, '/Height': im.height, '/ColorSpace': Name.DeviceRGB, '/BitsPerComponent': 8, '/Filter': Name.FlateDecode}, 80, 300, 368.6, 368.6)], ['Photo page 9: astronaut as lossless Flate RGB 1024x1024', LOREM])
pdf.save(os.path.join(OUT, 'realphoto.pdf'), object_stream_mode=pikepdf.ObjectStreamMode.disable, compress_streams=False)
print('realphoto', os.path.getsize(os.path.join(OUT, 'realphoto.pdf')))

# ---------------- scanreal ----------------
W, H = 2480, 3508  # A4 @ 300 dpi
font = ImageFont.truetype('C:/Windows/Fonts/times.ttf', 46)
fontb = ImageFont.truetype('C:/Windows/Fonts/timesbd.ttf', 70)
words = ('the of and to in is that for it as was with be by on not he this are or his from at which but have an had they you were their one all we can her has there been if more when will would who so no').split()
def text_page(seed, color=False):
    r = np.random.default_rng(seed)
    im = Image.new('L', (W, H), 255); d = ImageDraw.Draw(im)
    d.text((300, 260), f'Scanned document page {seed}', font=fontb, fill=20)
    y = 420
    while y < H - 330:
        line = ''
        while len(line) < 95: line += words[r.integers(len(words))] + ' '
        d.text((300, y), line[:98], font=font, fill=30); y += 62
        if r.random() < 0.08: y += 50
    im = im.rotate(float(r.normal(0, 0.25)), resample=Image.BICUBIC, fillcolor=255)   # slight skew
    im = im.filter(ImageFilter.GaussianBlur(0.9))                                      # scanner MTF
    a = np.asarray(im).astype(np.float32)
    # paper: off-white, low-frequency shading, fibre texture (blurred noise), sensor noise (gaussian)
    lf = np.asarray(Image.fromarray((r.random((12, 9)) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)).astype(np.float32) / 255
    fibre = np.asarray(Image.fromarray((r.random((H // 3, W // 3)) * 255).astype(np.uint8)).resize((W, H), Image.BILINEAR)).astype(np.float32) / 255
    paper = 238 - 10 * lf - 6 * (fibre - 0.5)
    a = a / 255 * paper + r.normal(0, 2.2, (H, W))
    g = np.clip(a, 0, 255).astype(np.uint8)
    if not color: return Image.fromarray(g)
    rgb = np.stack([g, np.clip(g.astype(np.int16) - 3, 0, 255).astype(np.uint8), np.clip(g.astype(np.int16) - 10, 0, 255).astype(np.uint8)], -1)  # yellowish paper
    im = Image.fromarray(rgb)
    ph = load('coffee.png', 2, 2.0).filter(ImageFilter.GaussianBlur(0.7)); im.paste(ph, (W - 300 - ph.width, 1500))
    return im
pdf = pikepdf.new()
for n in range(1, 6):
    im = text_page(n); add_page(pdf, [(jpeg(im.convert('L'), 85), jd(im, True), 0, 0, 595.28, 841.89)])
im = text_page(6, color=True); add_page(pdf, [(jpeg(im, 85, 2), jd(im), 0, 0, 595.28, 841.89)])   # colour scan, 4:2:0
for n in (7, 8):   # bitonal scans, 1 bpc Flate (what "black & white" scanner mode + a non-CCITT writer produces)
    im = text_page(n).point(lambda v: 255 if v > 150 else 0).convert('1')
    add_page(pdf, [(zlib.compress(im.tobytes(), 9), {'/Width': W, '/Height': H, '/ColorSpace': Name.DeviceGray, '/BitsPerComponent': 1, '/Filter': Name.FlateDecode}, 0, 0, 595.28, 841.89)])
pdf.save(os.path.join(OUT, 'scanreal.pdf'), object_stream_mode=pikepdf.ObjectStreamMode.disable, compress_streams=False)
print('scanreal', os.path.getsize(os.path.join(OUT, 'scanreal.pdf')))
