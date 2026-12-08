// pdfk - validation prototype CLI. Usage:
//   pdfk info in.pdf [pw]
//   pdfk rotate in out +90|-90 all|portrait|landscape|1,3-5 [pw]
//   pdfk fit    in out all|portrait|landscape|1,3-5 [pw]
//   pdfk merge  out spec.json            (spec = MergeSpec)
//   pdfk npages in [pw]
// env: QPDF_EXE, PDFK_TIMEOUT_MS (cancel test), PDFK_REPEAT (timing repeats; prints median)
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strconv"
	"time"
)

func arg(i int) string {
	if len(os.Args) > i {
		return os.Args[i]
	}
	return ""
}

func main() {
	ctx := context.Background()
	if ms, _ := strconv.Atoi(os.Getenv("PDFK_TIMEOUT_MS")); ms > 0 {
		var c context.CancelFunc
		ctx, c = context.WithTimeout(ctx, time.Duration(ms)*time.Millisecond)
		defer c()
	}
	rep, _ := strconv.Atoi(os.Getenv("PDFK_REPEAT"))
	if rep < 1 {
		rep = 1
	}
	var durs []float64
	var peak uint64
	var err error
	for i := 0; i < rep && err == nil; i++ {
		t0 := time.Now()
		var r *Result
		r, err = run(ctx, i == 0)
		durs = append(durs, float64(time.Since(t0).Microseconds())/1000)
		if r != nil {
			if r.PeakRSS > peak {
				peak = r.PeakRSS
			}
			if r.Warnings && i == 0 {
				fmt.Fprintln(os.Stderr, "WARNINGS:", firstLine(r.Stderr))
			}
		}
	}
	sort.Float64s(durs)
	fmt.Fprintf(os.Stderr, "TIMING n=%d median=%.0fms min=%.0f max=%.0f peakRSS(last qpdf)=%.1fMB\n", len(durs), durs[len(durs)/2], durs[0], durs[len(durs)-1], float64(peak)/1e6)
	if err != nil {
		kind := "ERROR"
		if errors.Is(err, ErrPassword) {
			kind = "PASSWORD"
		} else if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
			kind = "CANCELLED"
		}
		fmt.Fprintln(os.Stderr, kind+":", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, verbose bool) (*Result, error) {
	switch arg(1) {
	case "info":
		gs, err := Inspect(ctx, arg(2), arg(3))
		if err == nil && verbose {
			for _, g := range gs {
				b, _ := json.Marshal(g)
				fmt.Println(string(b))
			}
		}
		return nil, err
	case "npages":
		n, err := NPages(ctx, arg(2), arg(3))
		if err == nil && verbose {
			fmt.Println(n)
		}
		return nil, err
	case "rotate", "fit":
		k := 4
		if arg(1) == "rotate" {
			k = 5
		}
		pw := arg(k + 1)
		gs, err := Inspect(ctx, arg(2), pw)
		if err != nil {
			return nil, err
		}
		pages, err := SelectPages(gs, arg(k))
		if err != nil {
			return nil, err
		}
		if verbose {
			fmt.Println("selected pages:", pages)
		}
		if arg(1) == "rotate" {
			dir, _ := strconv.Atoi(arg(4))
			return RotatePages(ctx, arg(2), arg(3), pw, dir, pages)
		}
		r, _, err := FitPages(ctx, arg(2), arg(3), pw, pages)
		return r, err
	case "merge":
		b, err := os.ReadFile(arg(3))
		if err != nil {
			return nil, err
		}
		var spec MergeSpec
		if err = json.Unmarshal(b, &spec); err != nil {
			return nil, err
		}
		if verbose {
			a, _ := mergeArgs(spec, "<out>")
			fmt.Println("qpdf args:", a)
		}
		return Merge(ctx, spec, arg(2))
	}
	return nil, fmt.Errorf("usage: pdfk info|npages|rotate|fit|merge ...")
}
