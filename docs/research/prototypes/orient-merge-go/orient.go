// orient.go - page geometry inspection, Option R (/Rotate) and Option F ("fit": swap page size, keep content upright,
// uniformly scaled + centred) implemented as a qpdf JSON v2 patch (--update-from-json). No PDF library needed.
package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"
)

type PageGeom struct {
	N       int        `json:"n"`
	Obj     string     `json:"obj"`
	Box     [4]float64 `json:"box"` // effective visible box (CropBox ∩ MediaBox), normalised x0,y0,x1,y1
	Rotate  int        `json:"rotate"`
	VW      float64    `json:"vw"` // visual width/height as displayed (after /Rotate)
	VH      float64    `json:"vh"`
	Orient  string     `json:"orient"` // P, L or S
	Changed bool       `json:"changed,omitempty"`
}

type dump struct {
	Pages []struct {
		Object string `json:"object"`
	} `json:"pages"`
	Qpdf []json.RawMessage `json:"qpdf"`
}

type doc struct {
	hdr   map[string]any
	objs  map[string]map[string]any // "obj:N G R" -> {"value":..} | {"stream":{"dict":..}}
	pages []string                  // "N G R"
	maxID int
}

func loadDoc(ctx context.Context, in, pw string) (*doc, *Result, error) {
	args := []string{"--json=2", "--json-key=pages", "--json-key=qpdf", "--json-stream-data=none"}
	if pw != "" {
		args = append(args, "--password="+pw)
	}
	r, err := Run(ctx, append(args, LongPath(in)))
	if err != nil {
		return nil, r, err
	}
	var d dump
	dec := json.NewDecoder(bytes.NewReader(r.Stdout))
	dec.UseNumber()
	if err = dec.Decode(&d); err != nil {
		return nil, r, err
	}
	if len(d.Qpdf) != 2 {
		return nil, r, fmt.Errorf("unexpected qpdf json")
	}
	D := &doc{}
	if err = decNum(d.Qpdf[0], &D.hdr); err != nil {
		return nil, r, err
	}
	if err = decNum(d.Qpdf[1], &D.objs); err != nil {
		return nil, r, err
	}
	if n, ok := D.hdr["maxobjectid"].(json.Number); ok {
		v, _ := n.Int64()
		D.maxID = int(v)
	}
	for _, p := range d.Pages {
		D.pages = append(D.pages, p.Object)
	}
	return D, r, nil
}

func decNum(b []byte, v any) error {
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	return dec.Decode(v)
}

func isRef(v any) (string, bool) {
	s, ok := v.(string)
	return s, ok && strings.HasSuffix(s, " R") && len(s) > 3 && s[0] >= '0' && s[0] <= '9'
}

// resolve follows indirect references; returns the value and the object key it lives in ("" if direct).
func (d *doc) resolve(v any) (any, string) {
	key := ""
	for i := 0; i < 32; i++ {
		ref, ok := isRef(v)
		if !ok {
			break
		}
		key = "obj:" + ref
		o := d.objs[key]
		if o == nil {
			return nil, key
		}
		if val, ok := o["value"]; ok {
			v = val
		} else {
			return nil, key // stream
		}
	}
	return v, key
}

func (d *doc) dict(ref string) map[string]any {
	v, _ := d.resolve(ref)
	m, _ := v.(map[string]any)
	return m
}

// inherited looks up an inheritable page attribute (MediaBox, CropBox, Rotate) through /Parent.
func (d *doc) inherited(page map[string]any, key string) any {
	for i := 0; page != nil && i < 64; i++ {
		if v, ok := page[key]; ok {
			r, _ := d.resolve(v)
			return r
		}
		p, ok := page["/Parent"].(string)
		if !ok {
			break
		}
		page = d.dict(p)
	}
	return nil
}

func (d *doc) num(v any) float64 {
	v, _ = d.resolve(v)
	if n, ok := v.(json.Number); ok {
		f, _ := n.Float64()
		return f
	}
	return 0
}

func (d *doc) rect(v any) ([4]float64, bool) {
	a, ok := v.([]any)
	if !ok || len(a) != 4 {
		return [4]float64{}, false
	}
	x0, y0, x1, y1 := d.num(a[0]), d.num(a[1]), d.num(a[2]), d.num(a[3])
	return [4]float64{math.Min(x0, x1), math.Min(y0, y1), math.Max(x0, x1), math.Max(y0, y1)}, true
}

func (d *doc) geom(i int) (PageGeom, error) {
	g := PageGeom{N: i + 1, Obj: d.pages[i]}
	pg := d.dict(d.pages[i])
	if pg == nil {
		return g, fmt.Errorf("page %d: no dictionary", i+1)
	}
	mb, ok := d.rect(d.inherited(pg, "/MediaBox"))
	if !ok {
		mb = [4]float64{0, 0, 612, 792} // spec default when missing; viewers do the same
	}
	g.Box = mb
	if cb, ok := d.rect(d.inherited(pg, "/CropBox")); ok {
		c := [4]float64{math.Max(cb[0], mb[0]), math.Max(cb[1], mb[1]), math.Min(cb[2], mb[2]), math.Min(cb[3], mb[3])}
		if c[2] > c[0] && c[3] > c[1] {
			g.Box = c
		}
	}
	g.Rotate = ((int(d.num(d.inherited(pg, "/Rotate")))%360)+360) % 360
	w, h := g.Box[2]-g.Box[0], g.Box[3]-g.Box[1]
	g.VW, g.VH = w, h
	if g.Rotate%180 != 0 {
		g.VW, g.VH = h, w
	}
	switch {
	case g.VW > g.VH+0.5:
		g.Orient = "L"
	case g.VH > g.VW+0.5:
		g.Orient = "P"
	default:
		g.Orient = "S"
	}
	return g, nil
}

// Inspect returns per-page visual geometry (used by the UI for "only portrait / only landscape" selection).
func Inspect(ctx context.Context, in, pw string) ([]PageGeom, error) {
	d, _, err := loadDoc(ctx, in, pw)
	if err != nil {
		return nil, err
	}
	out := make([]PageGeom, len(d.pages))
	for i := range d.pages {
		if out[i], err = d.geom(i); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// SelectPages: sel = "all" | "portrait" | "landscape" | explicit 1-based list like "1,3,5-7".
func SelectPages(gs []PageGeom, sel string) ([]int, error) {
	var out []int
	switch sel {
	case "all", "portrait", "landscape":
		for _, g := range gs {
			if sel == "all" || (sel == "portrait" && g.Orient == "P") || (sel == "landscape" && g.Orient == "L") {
				out = append(out, g.N)
			}
		}
		return out, nil
	}
	for _, part := range strings.Split(sel, ",") {
		a, b, isRange := strings.Cut(part, "-")
		lo, err := strconv.Atoi(strings.TrimSpace(a))
		if err != nil {
			return nil, fmt.Errorf("bad page selection %q", part)
		}
		hi := lo
		if isRange {
			if hi, err = strconv.Atoi(strings.TrimSpace(b)); err != nil {
				return nil, fmt.Errorf("bad page selection %q", part)
			}
		}
		for n := lo; n <= hi; n++ {
			if n < 1 || n > len(gs) {
				return nil, fmt.Errorf("page %d out of range 1-%d", n, len(gs))
			}
			out = append(out, n)
		}
	}
	return out, nil
}

func rangeList(pages []int) string {
	s := make([]string, len(pages))
	for i, p := range pages {
		s[i] = strconv.Itoa(p)
	}
	return strings.Join(s, ",")
}

// RotatePages = Option R: lossless /Rotate change; dir is +90 or -90 (or 180).
func RotatePages(ctx context.Context, in, out, pw string, dir int, pages []int) (*Result, error) {
	if len(pages) == 0 {
		return nil, fmt.Errorf("no pages selected")
	}
	return RunToFile(ctx, out, func(tmp string) []string {
		a := []string{}
		if pw != "" {
			a = append(a, "--password="+pw, "--decrypt")
		}
		return append(a, LongPath(in), fmt.Sprintf("--rotate=%+d:%s", dir, rangeList(pages)), tmp)
	})
}

func ff(f float64) json.Number { return json.Number(strconv.FormatFloat(math.Round(f*1e4)/1e4, 'f', -1, 64)) }

var annotCoordKeys = []string{"/Rect", "/QuadPoints", "/L", "/Vertices", "/CL"}

// FitPages = Option F: every selected page gets the swapped page size; the original visible content is scaled
// uniformly (s = min(w/h, h/w)), centred and stays upright. Annotation geometry is transformed with the same matrix.
// Document-level structure (outlines, named dests, AcroForm, metadata, page object ids) is untouched.
func FitPages(ctx context.Context, in, out, pw string, pages []int) (*Result, []PageGeom, error) {
	d, _, err := loadDoc(ctx, in, pw)
	if err != nil {
		return nil, nil, err
	}
	patch := map[string]any{}
	next := d.maxID
	newStream := func(data string) string {
		next++
		patch[fmt.Sprintf("obj:%d 0 R", next)] = map[string]any{"stream": map[string]any{"dict": map[string]any{}, "data": base64.StdEncoding.EncodeToString([]byte(data))}}
		return fmt.Sprintf("%d 0 R", next)
	}
	suffix := ""
	var changed []PageGeom
	seen := map[int]bool{}
	for _, n := range pages {
		if n < 1 || n > len(d.pages) || seen[n] {
			continue
		}
		seen[n] = true
		g, err := d.geom(n - 1)
		if err != nil {
			return nil, nil, err
		}
		if g.Orient == "S" {
			continue // square: nothing to do
		}
		key := "obj:" + g.Obj
		pg := d.dict(g.Obj)
		x0, y0, w, h := g.Box[0], g.Box[1], g.Box[2]-g.Box[0], g.Box[3]-g.Box[1]
		s := math.Min(h/w, w/h)
		tx, ty := (h-s*w)/2-s*x0, (w-s*h)/2-s*y0
		// content: q <cm> <clip to old visible box> ...original streams... Q
		pre := newStream(fmt.Sprintf("q %s 0 0 %s %s %s cm %s %s %s %s re W n\n", ff(s), ff(s), ff(tx), ff(ty), ff(x0), ff(y0), ff(w), ff(h)))
		if suffix == "" {
			suffix = newStream("\nQ\n")
		}
		contents := []any{pre}
		switch c, _ := d.resolve(pg["/Contents"]); cv := c.(type) {
		case []any:
			contents = append(contents, cv...)
		default:
			if ref, ok := isRef(pg["/Contents"]); ok {
				contents = append(contents, ref) // single stream
			}
		}
		pg["/Contents"] = append(contents, suffix)
		nb := []any{json.Number("0"), json.Number("0"), ff(h), ff(w)}
		pg["/MediaBox"], pg["/CropBox"] = nb, nb // explicit CropBox also overrides an inherited one
		for _, k := range []string{"/TrimBox", "/BleedBox", "/ArtBox"} {
			delete(pg, k)
		}
		patch[key] = d.objs[key]
		// annotations
		av, akey := d.resolve(pg["/Annots"])
		if arr, ok := av.([]any); ok {
			if akey != "" {
				patch[akey] = d.objs[akey]
			}
			for _, a := range arr {
				ad, k := d.resolve(a)
				m, ok := ad.(map[string]any)
				if !ok {
					continue
				}
				d.xformAnnot(m, s, tx, ty)
				if k != "" {
					patch[k] = d.objs[k]
				}
			}
		}
		g.Changed = true
		changed = append(changed, g)
	}
	if len(changed) == 0 {
		return nil, nil, fmt.Errorf("no pages to change")
	}
	hdr := map[string]any{"jsonversion": 2, "pdfversion": d.hdr["pdfversion"], "maxobjectid": next}
	pj, err := json.Marshal(map[string]any{"version": 2, "qpdf": []any{hdr, patch}})
	if err != nil {
		return nil, nil, err
	}
	pf, err := os.CreateTemp("", "pdfk-patch-*.json")
	if err != nil {
		return nil, nil, err
	}
	defer os.Remove(pf.Name())
	pf.Write(pj)
	pf.Close()
	r, err := RunToFile(ctx, out, func(tmp string) []string {
		a := []string{}
		if pw != "" {
			a = append(a, "--password="+pw, "--decrypt")
		}
		return append(a, LongPath(in), "--update-from-json="+pf.Name(), tmp)
	})
	return r, changed, err
}

func (d *doc) xformAnnot(m map[string]any, s, tx, ty float64) {
	pts := func(a []any) {
		for j := range a {
			if _, isNum := a[j].(json.Number); !isNum {
				continue
			}
			v := d.num(a[j])
			if j%2 == 0 {
				a[j] = ff(s*v + tx)
			} else {
				a[j] = ff(s*v + ty)
			}
		}
	}
	for _, k := range annotCoordKeys {
		if a, ok := m[k].([]any); ok {
			pts(a)
		}
	}
	if il, ok := m["/InkList"].([]any); ok {
		for _, p := range il {
			if a, ok := p.([]any); ok {
				pts(a)
			}
		}
	}
}
