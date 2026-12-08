// Bench CLI: pdfcompress -qpdf <qpdf.exe> -dpi 150 -quality 75 in.pdf out.pdf  -> one JSON line of stats.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"syscall"
	"time"

	"pdfcompress/compress"
)

func main() {
	qpdf := flag.String("qpdf", "qpdf", "path to qpdf.exe")
	level := flag.String("level", "", "light | balanced | strong (overrides -dpi/-quality)")
	dpi := flag.Float64("dpi", 150, "target DPI (0 = structural only)")
	quality := flag.Int("quality", 75, "JPEG quality")
	workers := flag.Int("workers", 0, "image workers (0 = NumCPU)")
	password := flag.String("password", "", "PDF password")
	flag.Parse()
	if flag.NArg() != 2 {
		fmt.Fprintln(os.Stderr, "usage: pdfcompress [flags] in.pdf out.pdf")
		os.Exit(64)
	}
	lv := compress.Level{Name: "custom", DPI: *dpi, Quality: *quality}
	if *level != "" {
		var ok bool
		if lv, ok = compress.Levels[*level]; !ok {
			fmt.Fprintln(os.Stderr, "unknown level")
			os.Exit(64)
		}
	}
	t := time.Now()
	st, err := compress.Run(context.Background(), flag.Arg(0), flag.Arg(1), lv,
		compress.Options{Qpdf: *qpdf, Password: *password, Workers: *workers})
	self, _ := syscall.GetCurrentProcess()
	out := map[string]any{"stats": st, "wallMs": time.Since(t).Milliseconds(), "goPeakMB": compress.PeakMB(self)}
	if err != nil {
		out["error"] = err.Error()
	}
	json.NewEncoder(os.Stdout).Encode(out)
	if err != nil {
		os.Exit(1)
	}
}
