// fitform.go - REVIEWER PROBE: Option F with the page content turned into a Form XObject (instead of a q/cm/Q wrapper).
// Fixes: pattern/shading-pattern misplacement, unbalanced Q escaping the wrapper, indirect annotation arrays,
// annotations shared by several pages (transformed once only).
package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"os"
)

// rawInherited is like inherited but returns the unresolved value (keeps an indirect reference as-is).
func (d *doc) rawInherited(page map[string]any, key string) any {
	for i := 0; page != nil && i < 64; i++ {
		if v, ok := page[key]; ok {
			return v
		}
		p, ok := page["/Parent"].(string)
		if !ok {
			break
		}
		page = d.dict(p)
	}
	return nil
}

// contentRefs returns the content stream references of a page (0, 1 or many).
func (d *doc) contentRefs(pg map[string]any) []string {
	var out []string
	if ref, ok := isRef(pg["/Contents"]); ok {
		if o := d.objs["obj:"+ref]; o != nil && o["stream"] != nil {
			return []string{ref}
		}
	}
	c, _ := d.resolve(pg["/Contents"])
	if arr, ok := c.([]any); ok {
		for _, e := range arr {
			if r, ok := isRef(e); ok {
				out = append(out, r)
			}
		}
	}
	return out
}

func FitPagesForm(ctx context.Context, in, out, pw string, pages []int) (*Result, []PageGeom, error) {
	d, _, err := loadDoc(ctx, in, pw)
	if err != nil {
		return nil, nil, err
	}
	src, srcPw := in, pw
	need := false
	for _, n := range pages {
		if n >= 1 && n <= len(d.pages) && len(d.contentRefs(d.dict(d.pages[n-1]))) > 1 {
			need = true
		}
	}
	if need { // pre-pass: one content stream per page
		tf, err := os.CreateTemp("", "pdfk-coal-*.pdf")
		if err != nil {
			return nil, nil, err
		}
		tf.Close()
		defer os.Remove(tf.Name())
		a := []string{}
		if pw != "" {
			a = append(a, "--password="+pw, "--decrypt")
		}
		if _, err = Run(ctx, append(a, LongPath(in), "--coalesce-contents", tf.Name())); err != nil {
			return nil, nil, err
		}
		src, srcPw = tf.Name(), ""
		if d, _, err = loadDoc(ctx, src, ""); err != nil {
			return nil, nil, err
		}
	}
	patch := map[string]any{}
	next := d.maxID
	newStream := func(data string) string {
		next++
		patch[fmt.Sprintf("obj:%d 0 R", next)] = map[string]any{"stream": map[string]any{"dict": map[string]any{}, "data": base64.StdEncoding.EncodeToString([]byte(data))}}
		return fmt.Sprintf("%d 0 R", next)
	}
	formRes := map[string]string{} // content stream ref -> JSON of the /Resources + /BBox it was converted with
	doneAnnot := map[string]bool{}
	pristine := map[string][]byte{}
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
			continue
		}
		key := "obj:" + g.Obj
		pg := d.dict(g.Obj)
		x0, y0, w, h := g.Box[0], g.Box[1], g.Box[2]-g.Box[0], g.Box[3]-g.Box[1]
		s := math.Min(h/w, w/h)
		tx, ty := (h-s*w)/2-s*x0, (w-s*h)/2-s*y0
		cm := fmt.Sprintf("q %s 0 0 %s %s %s cm ", ff(s), ff(s), ff(tx), ff(ty))
		refs := d.contentRefs(pg)
		if len(refs) == 1 {
			c := refs[0]
			res := d.rawInherited(pg, "/Resources")
			if res == nil {
				res = map[string]any{}
			}
			bbox := []any{ff(x0), ff(y0), ff(x0 + w), ff(y0 + h)}
			sig, _ := json.Marshal([]any{res, bbox})
			prev, used := formRes[c]
			if !used || prev == string(sig) {
				st := d.objs["obj:"+c]["stream"].(map[string]any)
				sd, _ := st["dict"].(map[string]any)
				if sd == nil {
					sd = map[string]any{}
				}
				sd["/Type"], sd["/Subtype"], sd["/BBox"], sd["/Resources"] = "/XObject", "/Form", bbox, res
				delete(sd, "/Matrix")
				patch["obj:"+c] = map[string]any{"stream": map[string]any{"dict": sd}} // no data => qpdf keeps the stream data
				formRes[c] = string(sig)
				pg["/Contents"] = newStream(cm + "/PdfkFx Do Q\n")
				pg["/Resources"] = map[string]any{"/XObject": map[string]any{"/PdfkFx": c}}
				refs = nil
			}
		}
		if len(refs) > 0 { // fallback (stream shared by pages with different resources/boxes): old wrapper
			pre := newStream(fmt.Sprintf("%s%s %s %s %s re W n\n", cm, ff(x0), ff(y0), ff(w), ff(h)))
			if suffix == "" {
				suffix = newStream("\nQ\n")
			}
			cs := []any{pre}
			for _, r := range refs {
				cs = append(cs, r)
			}
			pg["/Contents"] = append(cs, suffix)
		}
		nb := []any{json.Number("0"), json.Number("0"), ff(h), ff(w)}
		pg["/MediaBox"], pg["/CropBox"] = nb, nb
		for _, k := range []string{"/TrimBox", "/BleedBox", "/ArtBox"} {
			delete(pg, k)
		}
		patch[key] = d.objs[key]
		av, akey := d.resolve(pg["/Annots"])
		if arr, ok := av.([]any); ok {
			if akey != "" {
				patch[akey] = d.objs[akey]
			}
			for i, a := range arr {
				ad, k := d.resolve(a)
				m, ok := ad.(map[string]any)
				if !ok {
					continue
				}
				if k != "" {
					if doneAnnot[k] { // annotation object shared with an already-fitted page: give this page its own copy
						var cp map[string]any
						decNum(pristine[k], &cp)
						next++
						patch[fmt.Sprintf("obj:%d 0 R", next)] = map[string]any{"value": cp}
						arr[i] = fmt.Sprintf("%d 0 R", next)
						m = cp
					} else {
						doneAnnot[k] = true
						pristine[k], _ = json.Marshal(m)
						patch[k] = d.objs[k]
					}
				} else {
					arr[i] = m
				}
				for _, ck := range append(annotCoordKeys, "/InkList") { // inline indirect coordinate arrays
					if _, isr := isRef(m[ck]); isr {
						if v, _ := d.resolve(m[ck]); v != nil {
							b, _ := json.Marshal(v)
							var cp any
							decNum(b, &cp)
							m[ck] = cp
						}
					}
				}
				d.xformAnnot(m, s, tx, ty)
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
		if srcPw != "" {
			a = append(a, "--password="+srcPw, "--decrypt")
		}
		return append(a, LongPath(src), "--update-from-json="+pf.Name(), tmp)
	})
	return r, changed, err
}
