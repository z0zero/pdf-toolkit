# Generates fx/scan50.pdf: ~50 MB of DISTINCT A4 300-dpi scanned pages (gray JPEG q85 + colour JPEG q85 4:2:0).
# Same page model as ../native/gen_fixtures.py (scanreal). Photo pixels come from the scikit-image wheel only.
import io, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import pikepdf, skimage
from pikepdf import Name, Dictionary, Array, Stream

D = os.path.join(os.path.dirname(skimage.__file__), 'data')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fx')
os.makedirs(OUT, exist_ok=True)
W, H = 2480, 3508
font = ImageFont.truetype('C:/Windows/Fonts/times.ttf', 46)
fontb = ImageFont.truetype('C:/Windows/Fonts/timesbd.ttf', 70)
words = ('the of and to in is that for it as was with be by on not he this are or his from at which but have an had they you were their one all we can her has there been if more when will would who so no').split()
photos = ['coffee.png', 'astronaut.png', 'chelsea.png', 'rocket.jpg']

def jpeg(im, q, sub=0):
    b = io.BytesIO(); im.save(b, 'JPEG', quality=q, subsampling=sub); return b.getvalue()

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
    im = im.rotate(float(r.normal(0, 0.25)), resample=Image.BICUBIC, fillcolor=255)
    im = im.filter(ImageFilter.GaussianBlur(0.9))
    a = np.asarray(im).astype(np.float32)
    lf = np.asarray(Image.fromarray((r.random((12, 9)) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)).astype(np.float32) / 255
    fibre = np.asarray(Image.fromarray((r.random((H // 3, W // 3)) * 255).astype(np.uint8)).resize((W, H), Image.BILINEAR)).astype(np.float32) / 255
    paper = 238 - 10 * lf - 6 * (fibre - 0.5)
    a = a / 255 * paper + r.normal(0, 2.2, (H, W))
    g = np.clip(a, 0, 255).astype(np.uint8)
    if not color: return Image.fromarray(g)
    rgb = np.stack([g, np.clip(g.astype(np.int16) - 3, 0, 255).astype(np.uint8), np.clip(g.astype(np.int16) - 10, 0, 255).astype(np.uint8)], -1)
    im = Image.fromarray(rgb)
    ph = Image.open(os.path.join(D, photos[seed % len(photos)])).convert('RGB')
    ph = ph.resize((1200, int(1200 * ph.height / ph.width)), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.7))
    im.paste(ph, (W - 300 - ph.width, 1500))
    return im

target = float(sys.argv[1]) * 1e6 if len(sys.argv) > 1 else 50e6
pdf = pikepdf.new(); total = 0; n = 0
while total < target:
    n += 1; color = n % 4 == 0
    im = text_page(1000 + n, color)
    data = jpeg(im, 85, 2) if color else jpeg(im.convert('L'), 85)
    st = Stream(pdf, data); st.Type = Name.XObject; st.Subtype = Name.Image
    st.Width, st.Height, st.BitsPerComponent, st.Filter = W, H, 8, Name.DCTDecode
    st.ColorSpace = Name.DeviceRGB if color else Name.DeviceGray
    page = Dictionary(Type=Name.Page, MediaBox=Array([0, 0, 595.28, 841.89]), Resources=Dictionary(XObject=Dictionary(Im0=st)),
                      Contents=Stream(pdf, b'q 595.28 0 0 841.89 0 0 cm /Im0 Do Q'))
    pdf.pages.append(pikepdf.Page(page)); total += len(data)
pdf.save(os.path.join(OUT, 'scan50.pdf'), object_stream_mode=pikepdf.ObjectStreamMode.disable, compress_streams=False)
print('scan50 pages', n, 'bytes', os.path.getsize(os.path.join(OUT, 'scan50.pdf')))
