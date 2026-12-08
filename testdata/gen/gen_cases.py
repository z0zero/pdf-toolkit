# Generates fx/cases.pdf: code paths of the Go image pass that the shared fixtures do not exercise.
# p1 Flate RGB + PNG predictor 15 (row filters 0..4 cycling)   p2 Flate gray + TIFF predictor 2
# p3 image inside a Form XObject (form /Matrix scales it)       p4 photo with soft /SMask on a coloured page
# p5 ICCBased N=3 JPEG                                          p6 same image drawn small and large (max must win)
# p7 /UserUnit 2 page                                           p8 image only in /Resources, never drawn (fallback)
# p9 rotated placement (cm with rotation)                       p10 SMask with /Matte (must be skipped)
import io, os, zlib
import numpy as np
from PIL import Image, ImageCms
import pikepdf, skimage
from pikepdf import Name, Dictionary, Array, Stream

D = os.path.join(os.path.dirname(skimage.__file__), 'data')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fx')
os.makedirs(OUT, exist_ok=True)
pdf = pikepdf.new()

def photo(name, w):
    im = Image.open(os.path.join(D, name)).convert('RGB')
    return im.resize((w, int(w * im.height / im.width)), Image.LANCZOS)

def jpeg(im, q=92):
    b = io.BytesIO(); im.save(b, 'JPEG', quality=q, subsampling=0); return b.getvalue()

def png_filter(a):  # a: H x W x C uint8 -> PNG-filtered bytes, filter types 0..4 cycling per row
    H, W, C = a.shape; rows = a.reshape(H, W * C).astype(np.int16); out = bytearray()
    for y in range(H):
        cur = rows[y]; up = rows[y - 1] if y else np.zeros_like(cur)
        left = np.concatenate([np.zeros(C, np.int16), cur[:-C]]); ul = np.concatenate([np.zeros(C, np.int16), up[:-C]])
        ft = y % 5
        if ft == 0: r = cur
        elif ft == 1: r = cur - left
        elif ft == 2: r = cur - up
        elif ft == 3: r = cur - (left + up) // 2
        else:
            p = left + up - ul; pa, pb, pc = abs(p - left), abs(p - up), abs(p - ul)
            r = cur - np.where((pa <= pb) & (pa <= pc), left, np.where(pb <= pc, up, ul))
        out.append(ft); out += (r % 256).astype(np.uint8).tobytes()
    return bytes(out)

def img(data, w, h, cs, **extra):
    st = Stream(pdf, data); st.Type = Name.XObject; st.Subtype = Name.Image
    st.Width, st.Height, st.BitsPerComponent, st.ColorSpace = w, h, 8, cs
    for k, v in extra.items(): st['/' + k] = v
    return st

def page(xobjects, ops, size=(595.28, 841.89), n=[0], **extra):
    n[0] += 1
    ops = ops + f' BT /F1 12 Tf 50 800 Td (Case page {n[0]} text must survive) Tj ET'
    font = Dictionary(Type=Name.Font, Subtype=Name.Type1, BaseFont=Name.Helvetica)
    d = Dictionary(Type=Name.Page, MediaBox=Array([0, 0, *size]), Contents=Stream(pdf, ops.encode()),
                   Resources=Dictionary(XObject=Dictionary(**xobjects), Font=Dictionary(F1=font)))
    for k, v in extra.items(): d['/' + k] = v
    pdf.pages.append(pikepdf.Page(d))

FL = Name.FlateDecode
# 1 PNG predictor
im = photo('astronaut.png', 1200); a = np.asarray(im)
page({'Im0': img(zlib.compress(png_filter(a), 6), im.width, im.height, Name.DeviceRGB, Filter=FL,
                 DecodeParms=Dictionary(Predictor=15, Colors=3, Columns=im.width, BitsPerComponent=8))}, 'q 288 0 0 288 80 400 cm /Im0 Do Q')
# 2 TIFF predictor, gray
im = photo('coffee.png', 1500).convert('L'); a = np.asarray(im).astype(np.int16)
d = a.copy(); d[:, 1:] = a[:, 1:] - a[:, :-1]
page({'Im0': img(zlib.compress((d % 256).astype(np.uint8).tobytes(), 6), im.width, im.height, Name.DeviceGray, Filter=[FL],
                 DecodeParms=[Dictionary(Predictor=2, Colors=1, Columns=im.width)])}, 'q 360 0 0 240 80 400 cm /Im0 Do Q')
# 3 inside a form
im = photo('rocket.jpg', 1600)
form = Stream(pdf, b'q 100 0 0 66.7 0 0 cm /Im0 Do Q'); form.Type = Name.XObject; form.Subtype = Name.Form
form.BBox = Array([0, 0, 100, 67]); form.Matrix = Array([3, 0, 0, 3, 0, 0])
form.Resources = Dictionary(XObject=Dictionary(Im0=img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)))
page({'Fm0': form}, 'q 1 0 0 1 80 400 cm /Fm0 Do Q')
# 4 soft mask
im = photo('chelsea.png', 1400); yy, xx = np.mgrid[0:im.height, 0:im.width]
alpha = np.clip(255 - np.hypot(xx - im.width / 2, yy - im.height / 2) / (im.width / 2) * 255, 0, 255).astype(np.uint8)
sm = img(zlib.compress(alpha.tobytes(), 6), im.width, im.height, Name.DeviceGray, Filter=FL)
page({'Im0': img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode, SMask=sm)},
     '0.2 0.5 0.9 rg 0 0 595 842 re f q 336 0 0 224 80 400 cm /Im0 Do Q')
# 5 ICCBased
icc = Stream(pdf, ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()); icc.N = 3
im = photo('motorcycle_left.png', 1800)
page({'Im0': img(jpeg(im), im.width, im.height, Array([Name.ICCBased, pdf.make_indirect(icc)]), Filter=Name.DCTDecode)}, 'q 432 0 0 292 80 400 cm /Im0 Do Q')
# 6 drawn twice: 72 pt wide and 480 pt wide -> effective dpi must come from the 480 pt use (240 dpi)
im = photo('retina.jpg', 1600)
page({'Im0': img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)},
     'q 72 0 0 72 50 700 cm /Im0 Do Q q 480 0 0 480 50 150 cm /Im0 Do Q')
# 7 UserUnit 2: drawn 200 units = 400 pt wide
im = photo('coffee.png', 1200)
page({'Im0': img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)}, 'q 200 0 0 133 40 150 cm /Im0 Do Q', size=(297.64, 420.94), UserUnit=2)
# 8 never drawn
im = photo('hubble_deep_field.jpg', 872)
page({'Im0': img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)}, '')
# 9 rotated 30 degrees, 300 pt wide
im = photo('ihc.png', 1500)
page({'Im0': img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode)},
     'q 259.81 150 -100 173.2 200 300 cm /Im0 Do Q')
# 10 SMask with Matte
im = photo('chelsea.png', 1000)
sm = img(zlib.compress(np.full((im.height, im.width), 200, np.uint8).tobytes(), 6), im.width, im.height, Name.DeviceGray, Filter=FL, Matte=Array([1, 1, 1]))
page({'Im0': img(jpeg(im), im.width, im.height, Name.DeviceRGB, Filter=Name.DCTDecode, SMask=sm)}, 'q 300 0 0 200 80 400 cm /Im0 Do Q')
pdf.save(os.path.join(OUT, 'cases.pdf'), object_stream_mode=pikepdf.ObjectStreamMode.disable, compress_streams=False)
print('cases', os.path.getsize(os.path.join(OUT, 'cases.pdf')))
