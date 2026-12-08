# python gen_orient_break.py <out dir>  -> pat.pdf, strayq.pdf, rotcrop.pdf (hand-written objects)
# Reviewer break-it fixtures for rotate/merge (docs/research/05-validate-orient-merge-review.md).
import zlib, sys, os
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
def pdf(objs, path):
    # objs: dict num -> bytes (full object body) ; root is 1
    b = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"); offs = {}
    for n in sorted(objs):
        offs[n] = len(b); b += b"%d 0 obj\n" % n + objs[n] + b"\nendobj\n"
    x = len(b); m = max(objs) + 1
    b += b"xref\n0 %d\n" % m + b"0000000000 65535 f \n"
    for n in range(1, m):
        b += (b"%010d 00000 n \n" % offs[n]) if n in offs else b"0000000000 65535 f \n"
    b += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (m, x)
    open(path, "wb").write(b)
def stream(d, data, flate=False):
    if flate: data = zlib.compress(data); d += b" /Filter /FlateDecode"
    return b"<< " + d + b" /Length %d >>\nstream\n" % len(data) + data + b"\nendstream"
FONT = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
def text(x, y, s, size=14): return b"BT /F1 %d Tf %d %d Td (%s) Tj ET\n" % (size, x, y, s.encode())

# ---------- pat.pdf: p1 = Pattern fills (axial shading pattern + tiling pattern), p2 = control (sh operator + plain)
o = {}
o[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
o[2] = b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>"
o[5] = FONT
# axial shading red->blue across x 100..500
o[6] = b"<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [100 0 500 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> /Extend [true true] >>"
o[7] = b"<< /Type /Pattern /PatternType 2 /Shading 6 0 R /Matrix [1 0 0 1 0 0] >>"
# tiling pattern 40x40: black 20x20 square in each cell (checker-ish)
o[8] = stream(b"/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 40 40] /XStep 40 /YStep 40 /Resources << >> /Matrix [1 0 0 1 100 100]", b"0 0 0 rg 0 0 20 20 re f 0 0.6 0 rg 20 20 20 20 re f\n")
c1 = b"/Pattern cs /P1 scn 100 500 400 200 re f\n/Pattern cs /P2 scn 100 100 400 320 re f\n0 0 0 RG 2 w 100 500 400 200 re S 100 100 400 320 re S\n" + text(100, 740, "Pattern page: gradient red(left) to blue(right); checker tiles")
o[9] = stream(b"", c1)
o[3] = b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 9 0 R /Resources << /Font << /F1 5 0 R >> /Pattern << /P1 7 0 R /P2 8 0 R >> >> >>"
c2 = b"q 100 500 400 200 re W n /Sh1 sh Q\n0.2 0.6 0.2 rg 100 100 400 320 re f\n0 0 0 RG 2 w 100 500 400 200 re S 100 100 400 320 re S\n" + text(100, 740, "Control page: sh operator gradient and plain fill")
o[10] = stream(b"", c2)
o[4] = b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 10 0 R /Resources << /Font << /F1 5 0 R >> /Shading << /Sh1 6 0 R >> >> >>"
pdf(o, os.path.join(out, "pat.pdf"))

# ---------- strayq.pdf: p1 stray leading Q; p2 two content streams, first has q..Q Q (extra Q in middle); p3 unclosed q (extra q); p4 control
o = {}
o[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
o[2] = b"<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R] /Count 4 /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> >>"
o[7] = FONT
body = b"0.8 0.1 0.1 rg 50 600 300 120 re f\n0.1 0.1 0.8 rg 300 80 262 200 re f\n0 0 0 rg\n"
o[8] = stream(b"", b"Q\n" + body + text(60, 400, "Stray leading Q page", 24))
o[9] = stream(b"", b"q 0 0 0 rg 50 740 100 20 re f Q Q\n")
o[10] = stream(b"", body + text(60, 400, "Extra Q between two streams", 24))
o[11] = stream(b"", b"q q\n" + body + text(60, 400, "Unclosed q page", 24))
o[12] = stream(b"", body + text(60, 400, "Control balanced page", 24))
o[3] = b"<< /Type /Page /Parent 2 0 R /Contents 8 0 R >>"
o[4] = b"<< /Type /Page /Parent 2 0 R /Contents [9 0 R 10 0 R] >>"
o[5] = b"<< /Type /Page /Parent 2 0 R /Contents 11 0 R >>"
o[6] = b"<< /Type /Page /Parent 2 0 R /Contents 12 0 R >>"
pdf(o, os.path.join(out, "strayq.pdf"))

# ---------- rotcrop.pdf: p1 /Rotate 90 + MediaBox/CropBox offsets + URI link (indirect /Rect) over green target + internal link /XYZ to p2
#            + image with SMask drawn twice; p2 /Rotate 270 landscape media, shares annotation 20 with p1? (shared annot 21); p3 /UserUnit 2 small page
o = {}
o[1] = b"<< /Type /Catalog /Pages 2 0 R /Outlines 30 0 R >>"
o[2] = b"<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>"
o[6] = FONT
W_, H_ = 32, 32
rgb = bytearray(); a = bytearray()
for y in range(H_):
    for x in range(W_):
        rgb += bytes([x * 8, y * 8, 128]); 
        dx, dy = x - 15.5, y - 15.5
        a.append(255 if dx * dx + dy * dy < 200 else 40)
o[7] = stream(b"/Type /XObject /Subtype /Image /Width 32 /Height 32 /ColorSpace /DeviceGray /BitsPerComponent 8", bytes(a), True)
o[8] = stream(b"/Type /XObject /Subtype /Image /Width 32 /Height 32 /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask 7 0 R", bytes(rgb), True)
res = b"/Resources << /Font << /F1 6 0 R >> /XObject << /Im1 8 0 R >> >>"
# p1: media [100 200 712 992], crop [150 260 650 900]; junk outside crop
c = (b"1 0.5 0 rg 100 200 612 792 re f\n"  # orange fills whole media (visible in crop too -> background)
     b"1 1 1 rg 150 260 500 640 re f\n"      # white = crop area
     b"0 0.7 0 rg 200 700 150 60 re f\n"     # green target (URI link)
     b"0 0.7 0.7 rg 400 300 150 60 re f\n"   # cyan target (internal link)
     b"1 0 1 rg 200 500 100 40 re f\n"       # magenta target (shared annot)
     b"q 200 0 0 200 200 280 cm /Im1 Do Q\n q 60 0 0 60 450 500 cm /Im1 Do Q\n"
     + text(170, 860, "Rot90 crop page ABCDEFG", 18))
o[9] = stream(b"", c, True)
o[20] = b"[200 700 350 760]"
o[21] = b"<< /Type /Annot /Subtype /Link /Rect 20 0 R /Border [0 0 0] /A << /S /URI /URI (https://example.invalid/x) >> >>"
o[22] = b"<< /Type /Annot /Subtype /Link /Rect [400 300 550 360] /Border [0 0 0] /Dest [4 0 R /XYZ 100 300 null] >>"
o[23] = b"<< /Type /Annot /Subtype /Link /Rect [200 500 300 540] /Border [0 0 0] /A << /S /URI /URI (https://example.invalid/shared) >> >>"
o[24] = b"<< /Type /Annot /Subtype /Square /Rect [460 700 560 800] /C [1 0 0] /Border [0 0 4] /RD [2 2 2 2] >>"
o[3] = b"<< /Type /Page /Parent 2 0 R /MediaBox [100 200 712 992] /CropBox [150 260 650 900] /Rotate 90 /Contents 9 0 R " + res + b" /Annots [21 0 R 22 0 R 23 0 R 24 0 R] >>"
# p2: landscape media 792x612 with Rotate 270 (visually portrait), blue target at (100,300) top-left for the XYZ dest
c = (b"0 0 1 rg 100 280 120 20 re f\n1 0 1 rg 200 500 100 40 re f\n" + text(100, 320, "Page two XYZ target HIJKLMN", 18))
o[10] = stream(b"", c)
o[4] = b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 612] /Rotate 270 /Contents 10 0 R " + res + b" /Annots 25 0 R >>"
o[25] = b"[23 0 R]"
# p3: UserUnit 2, 300x200 landscape
c = b"0.9 0.9 0.2 rg 20 20 260 160 re f\n" + text(40, 100, "UserUnit two page OPQRST", 14)
o[11] = stream(b"", c)
o[5] = b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /UserUnit 2 /Contents 11 0 R " + res + b" >>"
o[30] = b"<< /Type /Outlines /First 31 0 R /Last 31 0 R /Count 1 >>"
o[31] = b"<< /Title (To p2 target) /Parent 30 0 R /Dest [4 0 R /XYZ 100 300 null] >>"
pdf(o, os.path.join(out, "rotcrop.pdf"))
