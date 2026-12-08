package compress

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"maps"
	"math"
	"os"
	"path/filepath"
	"strings"
)

// recompress downsamples and JPEG-encodes one image XObject.
// It returns the replacement object, or a non-empty skip reason when the image is left untouched.
// Anything not provably safe is skipped: masks, alpha with /Matte, 1/16-bit, Indexed, CMYK, /Decode, JPX, JBIG2, CCITT.
func recompress(doc *document, key string, isMask bool, pt placement, tmp string, lv Level) (obj jsonObj, scaled bool, skip string) {
	s := doc.objects[key].Stream
	d := s.Dict
	W, H := int(doc.num(d["/Width"])), int(doc.num(d["/Height"]))
	comps := doc.components(d["/ColorSpace"])
	filters := doc.array(d["/Filter"])
	parms := doc.dict(first(doc.array(d["/DecodeParms"])))
	switch {
	case isMask:
		return obj, false, "mask-target"
	case d["/ImageMask"] == true:
		return obj, false, "imagemask"
	case d["/Mask"] != nil:
		return obj, false, "mask-key"
	case d["/Decode"] != nil:
		return obj, false, "decode-array"
	case doc.num(d["/BitsPerComponent"]) != 8:
		return obj, false, "bits-per-component"
	case W*H < MinPixels:
		return obj, false, "tiny"
	case comps == 0:
		return obj, false, "colorspace"
	case len(filters) != 1:
		return obj, false, "filter"
	case doc.dict(d["/SMask"])["/Matte"] != nil:
		return obj, false, "smask-matte" // pre-multiplied alpha needs image and mask to stay in step
	}
	raw, err := os.ReadFile(s.Datafile)
	if err != nil {
		return obj, false, "read-error"
	}

	var img image.Image
	switch filters[0] {
	case "/DCTDecode":
		if parms != nil {
			return obj, false, "dct-parms"
		}
		if img = decodeJPEG(raw, W, H, comps); img == nil {
			return obj, false, "jpeg-undecodable"
		}
	case "/FlateDecode":
		if float64(len(raw)) < LineArt*float64(W*H*comps) {
			return obj, false, "lineart-kept"
		}
		if img = decodeFlate(doc, raw, parms, W, H, comps); img == nil {
			return obj, false, "flate-undecodable"
		}
	default:
		return obj, false, "filter"
	}

	w, h := W, H
	if dpi := pt.dpi(W, H); dpi > lv.DPI*Threshold {
		f := lv.DPI / dpi
		w, h = max(1, int(math.Round(float64(W)*f))), max(1, int(math.Round(float64(H)*f)))
		img, scaled = downsample(img, w, h), true
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: lv.Quality}); err != nil {
		return obj, false, "encode-error"
	}
	if float64(buf.Len()) > MinGain*float64(len(raw)) {
		return obj, false, "no-gain"
	}
	file := filepath.Join(tmp, "new-"+strings.NewReplacer(":", "", " ", "-").Replace(key)+".jpg")
	if err := os.WriteFile(file, buf.Bytes(), 0o600); err != nil {
		return obj, false, "write-error"
	}
	nd := maps.Clone(d) // keeps /ColorSpace (incl. ICC profile), /SMask, /Intent, ...
	delete(nd, "/DecodeParms")
	nd["/Filter"], nd["/Width"], nd["/Height"] = "/DCTDecode", w, h
	return jsonObj{Stream: &jsonStream{Datafile: filepath.ToSlash(file), Dict: nd}}, scaled, ""
}

func first(a []any) any {
	if len(a) == 0 {
		return nil
	}
	return a[0]
}

// components returns 1 or 3 for gray/RGB-like colour spaces that a JPEG can carry unchanged, else 0.
func (d *document) components(cs any) int {
	switch v := d.resolve(cs).(type) {
	case string:
		switch v {
		case "/DeviceRGB":
			return 3
		case "/DeviceGray":
			return 1
		}
	case []any:
		if len(v) < 2 {
			return 0
		}
		switch v[0] {
		case "/CalRGB":
			return 3
		case "/CalGray":
			return 1
		case "/ICCBased":
			if n := d.num(d.dict(v[1])["/N"]); n == 1 || n == 3 {
				return int(n)
			}
		}
	}
	return 0
}

// decodeJPEG returns *image.Gray or *image.YCbCr, or nil when the JPEG does not match the PDF dictionary.
func decodeJPEG(raw []byte, W, H, comps int) image.Image {
	img, err := jpeg.Decode(bytes.NewReader(raw))
	if err != nil || img.Bounds().Dx() != W || img.Bounds().Dy() != H {
		return nil
	}
	switch m := img.(type) {
	case *image.Gray:
		if comps == 1 {
			return m
		}
	case *image.YCbCr:
		if comps == 3 {
			return m
		}
	case *image.RGBA: // RGB-coded JPEG (Adobe marker, transform 0)
		if comps == 3 {
			return toYCbCr(W, H, 4, m.Stride, m.Pix)
		}
	}
	return nil // CMYK and anything unexpected
}

// decodeFlate inflates 8-bit gray/RGB samples and undoes the PNG or TIFF predictor.
func decodeFlate(doc *document, raw []byte, parms map[string]any, W, H, comps int) image.Image {
	pred := 1
	if parms != nil {
		pred = int(doc.num(parms["/Predictor"]))
		colors, cols, bpc := doc.num(parms["/Colors"]), doc.num(parms["/Columns"]), doc.num(parms["/BitsPerComponent"])
		if pred > 1 && (int(max(colors, 1)) != comps || int(max(cols, 1)) != W || (bpc != 0 && bpc != 8)) {
			return nil
		}
	}
	row := W * comps
	want := row * H
	if pred >= 10 {
		want += H
	}
	data, err := inflate(raw, want)
	if err != nil || len(data) < want {
		return nil
	}
	switch {
	case pred == 2: // TIFF: horizontal differencing
		for o := 0; o < want; o += row {
			for x := comps; x < row; x++ {
				data[o+x] += data[o+x-comps]
			}
		}
	case pred >= 10: // PNG: one filter-type byte per row
		data = unfilterPNG(data, row, comps, H)
		if data == nil {
			return nil
		}
	case pred > 2:
		return nil
	}
	if comps == 1 {
		return &image.Gray{Pix: data[:row*H], Stride: W, Rect: image.Rect(0, 0, W, H)}
	}
	return toYCbCr(W, H, 3, row, data)
}

func unfilterPNG(data []byte, row, bpp, H int) []byte {
	out := make([]byte, row*H)
	for y := range H {
		ft := data[y*(row+1)]
		src := data[y*(row+1)+1 : (y+1)*(row+1)]
		cur := out[y*row : (y+1)*row]
		var up []byte
		if y > 0 {
			up = out[(y-1)*row : y*row]
		}
		for x := range row {
			var a, b, c int
			if x >= bpp {
				a = int(cur[x-bpp])
			}
			if up != nil {
				b = int(up[x])
				if x >= bpp {
					c = int(up[x-bpp])
				}
			}
			v := int(src[x])
			switch ft {
			case 0:
			case 1:
				v += a
			case 2:
				v += b
			case 3:
				v += (a + b) / 2
			case 4: // Paeth
				p := a + b - c
				pa, pb, pc := abs(p-a), abs(p-b), abs(p-c)
				switch {
				case pa <= pb && pa <= pc:
					v += a
				case pb <= pc:
					v += b
				default:
					v += c
				}
			default:
				return nil
			}
			cur[x] = byte(v)
		}
	}
	return out
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

// toYCbCr converts interleaved RGB (step 3) or RGBA (step 4) samples to a 4:4:4 YCbCr image.
func toYCbCr(W, H, step, stride int, pix []byte) *image.YCbCr {
	img := image.NewYCbCr(image.Rect(0, 0, W, H), image.YCbCrSubsampleRatio444)
	for y := range H {
		for x := range W {
			p := pix[y*stride+x*step:]
			i := y*W + x
			img.Y[i], img.Cb[i], img.Cr[i] = color.RGBToYCbCr(p[0], p[1], p[2])
		}
	}
	return img
}

// downsample area-averages img to w x h. Colour images come out as 4:2:0, which is what the encoder writes anyway.
func downsample(img image.Image, w, h int) image.Image {
	switch m := img.(type) {
	case *image.Gray:
		b := m.Bounds()
		return &image.Gray{Pix: scalePlane(m.Pix, b.Dx(), b.Dy(), m.Stride, w, h), Stride: w, Rect: image.Rect(0, 0, w, h)}
	case *image.YCbCr:
		b := m.Bounds()
		sw, sh := chromaSize(b.Dx(), b.Dy(), m.SubsampleRatio)
		out := image.NewYCbCr(image.Rect(0, 0, w, h), image.YCbCrSubsampleRatio420)
		cw, ch := chromaSize(w, h, image.YCbCrSubsampleRatio420)
		out.Y = scalePlane(m.Y, b.Dx(), b.Dy(), m.YStride, w, h)
		out.Cb = scalePlane(m.Cb, sw, sh, m.CStride, cw, ch)
		out.Cr = scalePlane(m.Cr, sw, sh, m.CStride, cw, ch)
		return out
	}
	return img
}

func chromaSize(w, h int, r image.YCbCrSubsampleRatio) (int, int) {
	switch r {
	case image.YCbCrSubsampleRatio422:
		return (w + 1) / 2, h
	case image.YCbCrSubsampleRatio420:
		return (w + 1) / 2, (h + 1) / 2
	case image.YCbCrSubsampleRatio440:
		return w, (h + 1) / 2
	case image.YCbCrSubsampleRatio411:
		return (w + 3) / 4, h
	case image.YCbCrSubsampleRatio410:
		return (w + 3) / 4, (h + 1) / 2
	}
	return w, h
}

// span is the source range [lo, lo+len(wt)) and the weights (summing to 1) that feed one output sample.
type span struct {
	lo int
	wt []float32
}

func spans(src, dst int) []span {
	out := make([]span, dst)
	step := float64(src) / float64(dst)
	for i := range out {
		a, b := float64(i)*step, float64(i+1)*step
		lo, hi := int(a), min(int(math.Ceil(b)), src)
		wt := make([]float32, hi-lo)
		for j := range wt {
			wt[j] = float32((math.Min(b, float64(lo+j+1)) - math.Max(a, float64(lo+j))) / step)
		}
		out[i] = span{lo, wt}
	}
	return out
}

// scalePlane resizes one 8-bit plane by exact area averaging (separable box filter, no intermediate plane).
// It is meant for downscaling; that is the only way this package uses it.
func scalePlane(src []byte, sw, sh, stride, dw, dh int) []byte {
	xs, ys := spans(sw, dw), spans(sh, dh)
	out := make([]byte, dw*dh)
	acc := make([]float32, dw)
	for y, sy := range ys {
		clear(acc)
		for j, wy := range sy.wt {
			row := src[(sy.lo+j)*stride:][:sw]
			for x, sx := range xs {
				var h float32
				for k, wx := range sx.wt {
					h += wx * float32(row[sx.lo+k])
				}
				acc[x] += wy * h
			}
		}
		for x, v := range acc {
			out[y*dw+x] = byte(v + 0.5)
		}
	}
	return out
}
