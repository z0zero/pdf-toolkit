package compress

import (
	"bytes"
	"compress/zlib"
	"fmt"
	"io"
	"math"
	"os"
	"reflect"
	"strconv"
	"strings"
)

// placement is the largest size, in points, at which an image is drawn on any page.
// guess is set when the size is not from a content stream but assumed to be a whole page.
type placement struct {
	w, h  float64
	guess bool
	alt   *placement // REVIEW FIX: a second, conservative bound (set when not every use of the image was measured)
}

// dpi is the effective resolution of a W x H pixel image at this placement.
func (p placement) dpi(W, H int) float64 {
	if p.alt != nil {
		q := p
		q.alt = nil
		return math.Min(q.dpi(W, H), p.alt.dpi(W, H))
	}
	if p.guess { // assume it fits the page in the orientation that needs less downsampling
		return 72 * math.Min(math.Max(float64(W)/p.w, float64(H)/p.h), math.Max(float64(W)/p.h, float64(H)/p.w))
	}
	return 72 * math.Min(float64(W)/p.w, float64(H)/p.h) // a stretched image is judged by its coarser axis
}

type matrix [6]float64

func (m matrix) mul(c matrix) matrix {
	return matrix{m[0]*c[0] + m[1]*c[2], m[0]*c[1] + m[1]*c[3], m[2]*c[0] + m[3]*c[2], m[2]*c[1] + m[3]*c[3],
		m[4]*c[0] + m[5]*c[2] + c[4], m[4]*c[1] + m[5]*c[3] + c[5]}
}

// placements walks every page's content (and nested form XObjects) and records how large each
// image XObject is drawn. fallback is the largest page, used for images it did not see.
// If any page cannot be read, the map is empty so every image uses the conservative fallback.
func placements(doc *document) (placed map[string]placement, fallback placement) {
	placed = map[string]placement{}
	fallback = placement{w: 595, h: 842, guess: true}
	ok := true
	done := map[xoEntry]bool{} // REVIEW FIX: every /XObject resource entry that a visited content stream actually drew

	var visit func(content []byte, res map[string]any, ctm matrix, depth int)
	visit = func(content []byte, res map[string]any, ctm matrix, depth int) {
		xobjects := doc.dict(res["/XObject"])
		if xobjects == nil {
			return
		}
		var stack []matrix
		walkContent(content, func(op string, args []any) {
			switch op {
			case "q":
				stack = append(stack, ctm)
			case "Q":
				if n := len(stack); n > 0 {
					ctm, stack = stack[n-1], stack[:n-1]
				}
			case "cm":
				if len(args) >= 6 {
					var m matrix
					for i, a := range args[len(args)-6:] {
						m[i], _ = a.(float64)
					}
					ctm = m.mul(ctm)
				}
			case "Do":
				if len(args) == 0 {
					return
				}
				name, _ := args[len(args)-1].(string)
				k, isRef := key(xobjects[name])
				x := doc.objects[k].Stream
				if !isRef || x == nil {
					return
				}
				done[xoEntry{mapID(xobjects), name}] = true
				switch x.Dict["/Subtype"] {
				case "/Image":
					w, h := math.Hypot(ctm[0], ctm[1]), math.Hypot(ctm[2], ctm[3])
					p := placed[k]
					placed[k] = placement{w: math.Max(p.w, w), h: math.Max(p.h, h)}
				case "/Form":
					data, err := doc.streamData(k)
					if err != nil || depth > 8 {
						ok = false
						return
					}
					fm := matrix{1, 0, 0, 1, 0, 0}
					if a := doc.array(x.Dict["/Matrix"]); len(a) == 6 {
						for i := range a {
							fm[i] = doc.num(a[i])
						}
					}
					fres := doc.dict(x.Dict["/Resources"])
					if fres == nil {
						fres = res
					}
					visit(data, fres, fm.mul(ctm), depth+1)
				}
			}
		})
	}

	seen := map[string]bool{}
	var walk func(node any, res, box any)
	walk = func(node any, res, box any) {
		if k, isRef := key(node); isRef {
			if seen[k] {
				return
			}
			seen[k] = true
		}
		n := doc.dict(node)
		if n == nil {
			return
		}
		if v, has := n["/Resources"]; has {
			res = v
		}
		if v, has := n["/MediaBox"]; has {
			box = v
		}
		if kids, has := n["/Kids"]; has {
			for _, kid := range doc.array(kids) {
				walk(kid, res, box)
			}
			return
		}
		uu := doc.num(n["/UserUnit"])
		if uu <= 0 {
			uu = 1
		}
		if b := doc.array(box); len(b) == 4 {
			w, h := math.Abs(doc.num(b[2])-doc.num(b[0]))*uu, math.Abs(doc.num(b[3])-doc.num(b[1]))*uu
			if w*h > fallback.w*fallback.h {
				fallback = placement{w: w, h: h, guess: true}
			}
		}
		var content []byte
		for _, c := range doc.array(n["/Contents"]) {
			k, _ := key(c)
			data, err := doc.streamData(k)
			if err != nil {
				ok = false
				return
			}
			content = append(append(content, data...), '\n')
		}
		visit(content, doc.dict(res), matrix{uu, 0, 0, uu, 0, 0}, 0)
	}
	if root := doc.dict(doc.dict(doc.objects["trailer"].Value)["/Root"]); root != nil {
		walk(root["/Pages"], nil, nil)
	}

	for k, p := range placed {
		if p.w < 1 || p.h < 1 { // degenerate or hidden: do not trust it
			delete(placed, k)
		}
	}
	if !ok {
		clear(placed)
	}
	// REVIEW FIX: an image that is also reachable through an /XObject entry no visited content stream drew
	// (annotation appearance, tiling pattern, Type 3 glyph, unused form) may be painted larger there.
	// Bound its DPI by the full-page assumption as well.
	fb := fallback
	doc.eachXObjectEntry(func(e xoEntry, k string) {
		if p, has := placed[k]; has && !done[e] {
			p.alt = &fb
			placed[k] = p
		}
	})
	return placed, fallback
}

type xoEntry struct {
	dict uintptr
	name string
}

func mapID(m map[string]any) uintptr { return reflect.ValueOf(m).Pointer() }

// eachXObjectEntry reports every (resource /XObject dictionary, name) -> object pair in the whole file.
func (d *document) eachXObjectEntry(fn func(e xoEntry, target string)) {
	var rec func(v any)
	rec = func(v any) {
		switch t := v.(type) {
		case map[string]any:
			if xo := d.dict(t["/XObject"]); xo != nil {
				for name, ref := range xo {
					if k, isRef := key(ref); isRef {
						fn(xoEntry{mapID(xo), name}, k)
					}
				}
			}
			for _, c := range t {
				rec(c)
			}
		case []any:
			for _, c := range t {
				rec(c)
			}
		}
	}
	for _, o := range d.objects {
		if o.Stream != nil {
			rec(o.Stream.Dict)
		} else {
			rec(o.Value)
		}
	}
}

// unescapeName turns #xx escapes of a content-stream name into bytes, matching how qpdf JSON spells names.
func unescapeName(s string) string {
	if !strings.Contains(s, "#") {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '#' && i+2 < len(s) {
			if v, err := strconv.ParseUint(s[i+1:i+3], 16, 8); err == nil {
				b.WriteByte(byte(v))
				i += 2
				continue
			}
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

// streamData returns the decoded bytes of a content stream (unfiltered or plain Flate only).
func (d *document) streamData(k string) ([]byte, error) {
	s := d.objects[k].Stream
	if s == nil {
		return nil, fmt.Errorf("%s is not a stream", k)
	}
	raw, err := os.ReadFile(s.Datafile)
	if err != nil {
		return nil, err
	}
	filters := d.array(s.Dict["/Filter"])
	switch {
	case len(filters) == 0:
		return raw, nil
	case len(filters) == 1 && filters[0] == "/FlateDecode" && len(d.array(s.Dict["/DecodeParms"])) == 0:
		return inflate(raw, 0)
	}
	return nil, fmt.Errorf("%s: unsupported filter %v", k, filters)
}

// inflate decodes zlib data. With want > 0 a damaged tail is tolerated once want bytes are out.
func inflate(raw []byte, want int) ([]byte, error) {
	r, err := zlib.NewReader(bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	out, err := io.ReadAll(r)
	if err != nil && (want == 0 || len(out) < want) {
		return nil, err
	}
	return out, nil
}

func isSpace(c byte) bool { return c == 0 || c == 9 || c == 10 || c == 12 || c == 13 || c == 32 }
func isDelim(c byte) bool { return strings.IndexByte("()<>[]{}/%", c) >= 0 }

// walkContent tokenizes a content stream and calls onOp(operator, operands) for each operator.
// Operands are float64, "/Name" strings, or nil for anything else. Inline images are skipped.
func walkContent(b []byte, onOp func(op string, args []any)) {
	var args []any
	n := len(b)
	for i := 0; i < n; {
		c := b[i]
		switch {
		case isSpace(c):
			i++
		case c == '%':
			for i < n && b[i] != '\n' && b[i] != '\r' {
				i++
			}
		case c == '(': // literal string with balanced parentheses and backslash escapes
			for depth := 0; i < n; i++ {
				if b[i] == '\\' {
					i++
				} else if b[i] == '(' {
					depth++
				} else if b[i] == ')' {
					if depth--; depth == 0 {
						i++
						break
					}
				}
			}
			args = append(args, nil)
		case c == '<' && i+1 < n && b[i+1] != '<': // hex string
			for i < n && b[i] != '>' {
				i++
			}
			i++
			args = append(args, nil)
		case c == '<' || c == '>' || c == '[' || c == ']' || c == '{' || c == '}' || c == ')':
			i++
		default:
			j := i + 1
			for j < n && !isSpace(b[j]) && !isDelim(b[j]) {
				j++
			}
			tok := string(b[i:j])
			i = j
			if c == '/' {
				args = append(args, unescapeName(tok))
			} else if f, err := strconv.ParseFloat(tok, 64); err == nil {
				args = append(args, f)
			} else if tok == "BI" {
				i = skipInlineImage(b, i)
				args = args[:0]
			} else {
				onOp(tok, args)
				args = args[:0]
			}
		}
	}
}

// skipInlineImage returns the index after the EI that ends the inline image starting at i.
func skipInlineImage(b []byte, i int) int {
	n := len(b)
	for i+2 < n && !(b[i] == 'I' && b[i+1] == 'D' && isSpace(b[i+2])) {
		i++
	}
	for i += 3; i+2 < n; i++ {
		if isSpace(b[i]) && b[i+1] == 'E' && b[i+2] == 'I' && (i+3 >= n || isSpace(b[i+3])) {
			return i + 3
		}
	}
	return n
}
