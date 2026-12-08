// merge.go - page-level merge across N files with optional per-page rotation, one qpdf run.
package main

import (
	"context"
	"fmt"
	"strconv"
	"strings"
)

type MergeItem struct {
	File     string `json:"file"`
	Password string `json:"password,omitempty"`
	Page     int    `json:"page"`             // 1-based page in File
	Rotate   int    `json:"rotate,omitempty"` // relative: 90, 180, 270 (or -90)
}

type MergeSpec struct {
	Items   []MergeItem `json:"items"`
	Primary string      `json:"primary,omitempty"` // "" => --empty (recommended). Else: file whose doc-level data is kept.
	Extra   []string    `json:"extra,omitempty"`   // extra qpdf flags (benchmarks only)
}

func mergeArgs(spec MergeSpec, out string) ([]string, error) {
	if len(spec.Items) == 0 {
		return nil, fmt.Errorf("nothing to merge")
	}
	a := append([]string{}, spec.Extra...)
	if spec.Primary == "" {
		a = append(a, "--empty")
	} else {
		a = append(a, LongPath(spec.Primary))
	}
	a = append(a, "--pages")
	rot := map[int][]string{}
	for i := 0; i < len(spec.Items); {
		it := spec.Items[i]
		a = append(a, "--file="+LongPath(it.File))
		if it.Password != "" {
			a = append(a, "--password="+it.Password)
		}
		var rng []string
		j := i
		for ; j < len(spec.Items) && spec.Items[j].File == it.File; j++ {
			p := spec.Items[j]
			if p.Page < 1 {
				return nil, fmt.Errorf("item %d: bad page %d", j, p.Page)
			}
			// compress ascending runs: 2,3,4 -> 2-4
			k := j
			for k+1 < len(spec.Items) && spec.Items[k+1].File == it.File && spec.Items[k+1].Page == spec.Items[k].Page+1 {
				k++
			}
			if k > j {
				rng = append(rng, fmt.Sprintf("%d-%d", p.Page, spec.Items[k].Page))
			} else {
				rng = append(rng, strconv.Itoa(p.Page))
			}
			j = k
		}
		a = append(a, "--range="+strings.Join(rng, ","))
		i = j
	}
	a = append(a, "--")
	for i, it := range spec.Items { // --rotate page numbers refer to the OUTPUT document
		if r := ((it.Rotate % 360) + 360) % 360; r != 0 {
			rot[r] = append(rot[r], strconv.Itoa(i+1))
		}
	}
	for _, r := range []int{90, 180, 270} {
		if len(rot[r]) > 0 {
			a = append(a, fmt.Sprintf("--rotate=+%d:%s", r, strings.Join(rot[r], ",")))
		}
	}
	return append(a, out), nil
}

func Merge(ctx context.Context, spec MergeSpec, out string) (*Result, error) {
	if _, err := mergeArgs(spec, out); err != nil {
		return nil, err
	}
	return RunToFile(ctx, out, func(tmp string) []string { a, _ := mergeArgs(spec, tmp); return a })
}

// NPages is the cheap page count used when a file is added to the merge list.
func NPages(ctx context.Context, file, pw string) (int, error) {
	a := []string{"--show-npages"}
	if pw != "" {
		a = append(a, "--password="+pw)
	}
	r, err := Run(ctx, append(a, LongPath(file)))
	if err != nil {
		return 0, err
	}
	return strconv.Atoi(strings.TrimSpace(string(r.Stdout)))
}
