// Package pdfops implements the page-level operations (inspect, rotate, merge) on top of qpdf.
package pdfops

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"

	"pdftoolkit/internal/qpdf"
)

// Page is the geometry of one page as a viewer shows it.
type Page struct {
	N      int     `json:"n"`     // 1-based
	Width  float64 `json:"width"` // visual size in points, after /Rotate and CropBox
	Height float64 `json:"height"`
	Rotate int     `json:"rotate"` // 0, 90, 180, 270
	Orient string  `json:"orient"` // "P" portrait, "L" landscape, "S" square
}

// document is the part of qpdf JSON v2 needed for page geometry.
type document struct {
	objs  map[string]map[string]any // "obj:N G R" -> {"value": ...} | {"stream": ...}
	pages []string                  // "N G R"
}

// Inspect returns the visual geometry of every page.
func Inspect(ctx context.Context, q qpdf.Runner, in, password string) ([]Page, error) {
	res, err := q.Run(ctx, qpdf.WithPassword(password,
		"--json=2", "--json-key=pages", "--json-key=qpdf", "--json-stream-data=none", qpdf.LongPath(in))...)
	if err != nil {
		return nil, err
	}
	var top struct {
		Pages []struct {
			Object string `json:"object"`
		} `json:"pages"`
		Qpdf []json.RawMessage `json:"qpdf"`
	}
	if err := json.Unmarshal(res.Stdout, &top); err != nil || len(top.Qpdf) != 2 {
		return nil, fmt.Errorf("unexpected qpdf output: %v", err)
	}
	d := &document{}
	dec := json.NewDecoder(bytes.NewReader(top.Qpdf[1]))
	dec.UseNumber()
	if err := dec.Decode(&d.objs); err != nil {
		return nil, err
	}
	out := make([]Page, len(top.Pages))
	for i, p := range top.Pages {
		out[i] = d.page(i+1, p.Object)
	}
	return out, nil
}

func isRef(v any) (string, bool) {
	s, ok := v.(string)
	return s, ok && strings.HasSuffix(s, " R") && len(s) > 3 && s[0] >= '0' && s[0] <= '9'
}

// resolve follows indirect references to a direct value (nil for a stream or a missing object).
func (d *document) resolve(v any) any {
	for range 32 {
		ref, ok := isRef(v)
		if !ok {
			return v
		}
		v = d.objs["obj:"+ref]["value"]
	}
	return nil
}

func (d *document) dict(v any) map[string]any {
	m, _ := d.resolve(v).(map[string]any)
	return m
}

// inherited looks up an inheritable page attribute (MediaBox, CropBox, Rotate) through /Parent.
func (d *document) inherited(page map[string]any, key string) any {
	for i := 0; page != nil && i < 64; i++ {
		if v, ok := page[key]; ok {
			return d.resolve(v)
		}
		page = d.dict(page["/Parent"])
	}
	return nil
}

func (d *document) num(v any) float64 {
	if n, ok := d.resolve(v).(json.Number); ok {
		f, _ := n.Float64()
		return f
	}
	return 0
}

func (d *document) rect(v any) ([4]float64, bool) {
	a, ok := v.([]any)
	if !ok || len(a) != 4 {
		return [4]float64{}, false
	}
	x0, y0, x1, y1 := d.num(a[0]), d.num(a[1]), d.num(a[2]), d.num(a[3])
	return [4]float64{math.Min(x0, x1), math.Min(y0, y1), math.Max(x0, x1), math.Max(y0, y1)}, true
}

func (d *document) page(n int, ref string) Page {
	pg := d.dict(ref)
	box, ok := d.rect(d.inherited(pg, "/MediaBox"))
	if !ok {
		box = [4]float64{0, 0, 612, 792} // what viewers assume when it is missing
	}
	if cb, ok := d.rect(d.inherited(pg, "/CropBox")); ok {
		c := [4]float64{math.Max(cb[0], box[0]), math.Max(cb[1], box[1]), math.Min(cb[2], box[2]), math.Min(cb[3], box[3])}
		if c[2] > c[0] && c[3] > c[1] {
			box = c
		}
	}
	p := Page{N: n, Width: box[2] - box[0], Height: box[3] - box[1]}
	p.Rotate = ((int(d.num(d.inherited(pg, "/Rotate"))) % 360) + 360) % 360
	if p.Rotate%180 != 0 {
		p.Width, p.Height = p.Height, p.Width
	}
	switch {
	case p.Width > p.Height+0.5:
		p.Orient = "L"
	case p.Height > p.Width+0.5:
		p.Orient = "P"
	default:
		p.Orient = "S"
	}
	return p
}

// SelectPages turns "all" | "portrait" | "landscape" | a list such as "1,3,5-7" into
// 1-based page numbers.
func SelectPages(pages []Page, sel string) ([]int, error) {
	var out []int
	switch sel {
	case "all", "portrait", "landscape":
		for _, p := range pages {
			if sel == "all" || (sel == "portrait" && p.Orient == "P") || (sel == "landscape" && p.Orient == "L") {
				out = append(out, p.N)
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
		if lo < 1 || hi > len(pages) || lo > hi {
			return nil, fmt.Errorf("page selection %q is outside 1-%d", part, len(pages))
		}
		for n := lo; n <= hi; n++ {
			out = append(out, n)
		}
	}
	return out, nil
}
