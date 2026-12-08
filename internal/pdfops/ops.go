package pdfops

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"pdftoolkit/internal/qpdf"
)

// ErrSameFile is returned when the output would overwrite an input.
var ErrSameFile = errors.New("the output file must be different from the input file")

// Item is one output page of Rotate or Merge: a page of a source file plus a relative rotation.
type Item struct {
	File     string // source path
	Password string
	Page     int // 1-based page in File
	Rotate   int // relative, clockwise: multiples of 90 (negative allowed)
}

func norm(deg int) int { return ((deg % 360) + 360) % 360 }

// Rotate writes a copy of in with a lossless /Rotate change for the pages in turns
// (1-based page -> relative clockwise degrees). The output is not encrypted.
func Rotate(ctx context.Context, q qpdf.Runner, in, out, password string, turns map[int]int) (qpdf.Result, error) {
	rot := rotateArgs(func(yield func(page, deg int)) {
		for p, d := range turns {
			yield(p, d)
		}
	})
	if len(rot) == 0 {
		return qpdf.Result{}, errors.New("no pages to rotate")
	}
	if qpdf.SameFile(in, out) {
		return qpdf.Result{}, ErrSameFile
	}
	return q.RunToFile(ctx, out, func(tmp string) []string {
		a := qpdf.WithPassword(password, "--decrypt", qpdf.LongPath(in))
		return append(append(a, rot...), tmp)
	})
}

// rotateArgs builds one --rotate option per angle from (output page, degrees) pairs.
func rotateArgs(each func(yield func(page, deg int))) []string {
	byAngle := map[int][]int{}
	each(func(page, deg int) {
		if d := norm(deg); d != 0 && d%90 == 0 {
			byAngle[d] = append(byAngle[d], page)
		}
	})
	var args []string
	for _, d := range []int{90, 180, 270} {
		if pages := byAngle[d]; len(pages) > 0 {
			slices.Sort(pages)
			args = append(args, fmt.Sprintf("--rotate=+%d:%s", d, ranges(pages)))
		}
	}
	return args
}

// ranges formats page numbers as a qpdf range, collapsing ascending runs: 2,3,4,9 -> "2-4,9".
// The order is kept (it matters for --pages).
func ranges(pages []int) string {
	var parts []string
	for i := 0; i < len(pages); {
		j := i
		for j+1 < len(pages) && pages[j+1] == pages[j]+1 {
			j++
		}
		if j > i {
			parts = append(parts, fmt.Sprintf("%d-%d", pages[i], pages[j]))
		} else {
			parts = append(parts, strconv.Itoa(pages[i]))
		}
		i = j + 1
	}
	return strings.Join(parts, ",")
}

// Merge writes the given pages, in order, to out in one qpdf run. The same file or page may
// appear any number of times. Links and form fields are kept; outlines are not (the output
// starts from an empty document). The output is not encrypted.
func Merge(ctx context.Context, q qpdf.Runner, items []Item, out string) (qpdf.Result, error) {
	args, err := mergeArgs(items)
	if err != nil {
		return qpdf.Result{}, err
	}
	for _, it := range items {
		if qpdf.SameFile(it.File, out) {
			return qpdf.Result{}, ErrSameFile
		}
	}
	return q.RunToFile(ctx, out, func(tmp string) []string { return append(args, tmp) })
}

func mergeArgs(items []Item) ([]string, error) {
	if len(items) == 0 {
		return nil, errors.New("nothing to merge")
	}
	a := []string{"--empty", "--pages"}
	for i := 0; i < len(items); {
		j := i
		var pages []int
		for ; j < len(items) && items[j].File == items[i].File; j++ {
			if items[j].Page < 1 {
				return nil, fmt.Errorf("bad page number %d", items[j].Page)
			}
			pages = append(pages, items[j].Page)
		}
		a = append(a, "--file="+qpdf.LongPath(items[i].File))
		if items[i].Password != "" {
			a = append(a, "--password="+items[i].Password)
		}
		a = append(a, "--range="+ranges(pages))
		i = j
	}
	a = append(a, "--")
	// --rotate page numbers refer to the output document.
	return append(a, rotateArgs(func(yield func(page, deg int)) {
		for i, it := range items {
			yield(i+1, it.Rotate)
		}
	})...), nil
}
