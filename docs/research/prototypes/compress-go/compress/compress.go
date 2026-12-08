// Package compress shrinks a PDF with qpdf as the only PDF engine.
//
// Pipeline (3 qpdf spawns):
//  1. qpdf --json-output: every object as JSON, every stream's raw bytes in a temp file.
//  2. Go image pass: downsample + JPEG re-encode the image XObjects that are safe to touch.
//  3. qpdf --update-from-json (only the changed objects) + --object-streams=generate, then qpdf --check.
//
// The output is never larger than the input: on no gain, or on any failure after step 1,
// the caller gets a byte copy of the original and Stats.Mode says so.
package compress

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

// Level is one user-facing compression preset.
type Level struct {
	Name    string
	DPI     float64 // images drawn above DPI*Threshold are downsampled to DPI; 0 = no image pass
	Quality int     // JPEG quality for re-encoded images
}

// Levels are the three presets (see the validation report for the measurements behind them).
var Levels = map[string]Level{
	"light":    {Name: "light", DPI: 200, Quality: 85},
	"balanced": {Name: "balanced", DPI: 150, Quality: 75},
	"strong":   {Name: "strong", DPI: 110, Quality: 60},
}

const (
	Threshold  = 1.25    // do not resample for less than a 25 % linear reduction
	MinGain    = 0.90    // replace a stream only if the new one is <= 90 % of the old
	MinPixels  = 64 * 64 // icons are not worth touching
	MaxWorkers = 4       // each worker holds one decoded image (about 10-30 MB for an A4 300-dpi scan)
	LineArt    = 0.35    // a Flate image compressing below this ratio is flat colour or text: never JPEG it
)

type Stats struct {
	InSize, OutSize                   int64
	Mode                              string // "images+structural" | "structural" | "original"
	Images, Recompressed, Downsampled int
	Placed                            int // images whose drawn size was measured (the rest assume a full page)
	Skipped                           map[string]int
	DumpMs, ImageMs, WriteMs, CheckMs int64
	QpdfPeakMB                        float64 // largest peak working set of a qpdf child (Windows only)
}

// Options are the per-call knobs. Workers <= 0 means min(NumCPU, MaxWorkers).
type Options struct {
	Qpdf     string // path to qpdf.exe
	Password string
	Workers  int
}

// Run compresses in -> out at the given level.
func Run(ctx context.Context, in, out string, lv Level, o Options) (Stats, error) {
	st := Stats{Skipped: map[string]int{}}
	fi, err := os.Stat(in)
	if err != nil {
		return st, err
	}
	st.InSize = fi.Size()
	if oi, e := os.Stat(out); e == nil && os.SameFile(fi, oi) { // REVIEW FIX: catches case / relative / 8.3 / link spellings
		return st, fmt.Errorf("output path must differ from the input path")
	}
	tmp, err := os.MkdirTemp("", "pdfcompress-")
	if err != nil {
		return st, err
	}
	defer os.RemoveAll(tmp)
	q := &qpdf{exe: o.Qpdf, password: o.Password, st: &st}

	var updates map[string]jsonObj
	if lv.DPI > 0 {
		t := time.Now()
		doc, err := q.dump(ctx, in, tmp)
		if err != nil {
			return st, err // unreadable or wrong password: there is nothing to fall back to
		}
		st.DumpMs = time.Since(t).Milliseconds()
		t = time.Now()
		updates = imagePass(ctx, doc, tmp, lv, o.Workers, &st)
		st.ImageMs = time.Since(t).Milliseconds()
	}

	t := time.Now()
	cand := filepath.Join(tmp, "out.pdf")
	args := []string{in}
	st.Mode = "structural"
	if len(updates) > 0 {
		upd := filepath.Join(tmp, "update.json")
		if err := writeUpdate(upd, updates); err != nil {
			return st, err
		}
		args = append(args, "--update-from-json="+filepath.ToSlash(upd))
		st.Mode = "images+structural"
	}
	err = q.run(ctx, append(args, "--object-streams=generate", cand)...)
	st.WriteMs = time.Since(t).Milliseconds()
	if err == nil {
		t = time.Now()
		err = q.run(ctx, "--check", cand)
		st.CheckMs = time.Since(t).Milliseconds()
	}
	if ctx.Err() != nil {
		return st, ctx.Err()
	}
	if err != nil && lv.DPI == 0 {
		return st, err // qpdf cannot read the input at all
	}
	src := cand
	if cs, e := os.Stat(cand); err != nil || e != nil || cs.Size() >= st.InSize {
		src, st.Mode = in, "original"
	}
	st.OutSize, err = copyFile(src, out)
	return st, err
}

// imagePass re-encodes the eligible images in parallel and returns the objects to replace.
func imagePass(ctx context.Context, doc *document, tmp string, lv Level, workers int, st *Stats) map[string]jsonObj {
	var images []string
	for key, obj := range doc.objects {
		if obj.Stream != nil && obj.Stream.Dict["/Subtype"] == "/Image" {
			images = append(images, key)
		}
	}
	if len(images) == 0 {
		return nil
	}
	placed, fallback := placements(doc)
	masks := doc.maskTargets()
	if workers <= 0 {
		workers = min(runtime.NumCPU(), MaxWorkers)
	}
	var (
		mu      sync.Mutex
		wg      sync.WaitGroup
		updates = map[string]jsonObj{}
		jobs    = make(chan string)
	)
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for key := range jobs {
				pt, measured := placed[key]
				if !measured {
					pt = fallback
				}
				newObj, scaled, skip := recompress(doc, key, masks[key], pt, tmp, lv)
				mu.Lock()
				st.Images++
				if measured {
					st.Placed++
				}
				if skip != "" {
					st.Skipped[skip]++
				} else {
					updates[key] = newObj
					st.Recompressed++
					if scaled {
						st.Downsampled++
					}
				}
				mu.Unlock()
			}
		}()
	}
	for _, key := range images {
		if ctx.Err() != nil {
			break
		}
		jobs <- key
	}
	close(jobs)
	wg.Wait()
	return updates
}

func copyFile(src, dst string) (int64, error) {
	if filepath.Clean(src) == filepath.Clean(dst) {
		return 0, fmt.Errorf("output path must differ from the input path")
	}
	s, err := os.Open(src)
	if err != nil {
		return 0, err
	}
	defer s.Close()
	d, err := os.Create(dst + ".part") // REVIEW FIX: never leave a half-written or truncated file under the final name
	if err != nil {
		return 0, err
	}
	n, err := io.Copy(d, s)
	if cerr := d.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(dst+".part", dst)
	}
	if err != nil {
		os.Remove(dst + ".part")
	}
	return n, err
}
