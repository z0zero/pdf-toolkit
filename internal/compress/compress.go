// Package compress shrinks a PDF with qpdf as the only PDF engine.
//
// Pipeline:
//  1. qpdf --decrypt: a plain working copy in a temp folder (also the password check).
//  2. qpdf --json-output: every object as JSON, every stream's raw bytes in a temp file.
//  3. Go image pass: downsample + JPEG re-encode the image XObjects that are safe to touch.
//  4. qpdf --update-from-json (only the changed objects) + --object-streams=generate, then qpdf --check.
//
// Text and vector content is never touched. The output is never larger than the input:
// when there is no gain, no file is written and Stats.Mode is "unchanged".
package compress

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"

	"pdftoolkit/internal/qpdf"
)

// Level is one user-facing compression preset.
type Level struct {
	Name    string
	DPI     float64 // images drawn above DPI*Threshold are downsampled to DPI
	Quality int     // JPEG quality for re-encoded images
}

// Levels are the three presets (measurements: docs/research/04-validate-compress.md).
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
	// MinFileGain: a result above 98 % of the input is reported as "unchanged" and not written.
	MinFileGain = 0.98
)

// ErrSameFile is returned when the output would overwrite the input.
var ErrSameFile = errors.New("the output file must be different from the input file")

// Stats describes what a run did.
type Stats struct {
	InSize, OutSize                   int64
	Mode                              string // "compressed" | "unchanged" (no gain: no file written)
	Images, Recompressed, Downsampled int
	Skipped                           map[string]int // reason -> number of images left untouched
	Warnings                          []string       // qpdf warnings, e.g. a damaged input that was repaired
}

// Options are the per-call knobs.
type Options struct {
	Password string
	Workers  int                   // <= 0 means min(NumCPU, MaxWorkers)
	Progress func(done, total int) // optional; called from worker goroutines as images finish
}

// Run compresses in to out at the given level. On error, cancel or "unchanged" no output
// is written and an existing out is left as it was.
func Run(ctx context.Context, q qpdf.Runner, in, out string, lv Level, o Options) (Stats, error) {
	st := Stats{Skipped: map[string]int{}}
	fi, err := os.Stat(in)
	if err != nil {
		return st, err
	}
	st.InSize = fi.Size()
	if qpdf.SameFile(in, out) {
		return st, ErrSameFile
	}
	tmp, err := os.MkdirTemp("", "pdftk-compress-")
	if err != nil {
		return st, err
	}
	defer os.RemoveAll(tmp)
	warn := func(w string) {
		if w != "" {
			st.Warnings = append(st.Warnings, w)
		}
	}

	// A decrypted working copy keeps every later step independent of the input's encryption.
	plain := filepath.Join(tmp, "in.pdf")
	res, err := q.Run(ctx, qpdf.WithPassword(o.Password, "--decrypt", qpdf.LongPath(in), filepath.ToSlash(plain))...)
	if err != nil {
		return st, err
	}
	warn(res.Warnings)

	doc, _, err := dump(ctx, q, plain, tmp)
	if err != nil {
		return st, err
	}
	updates := imagePass(ctx, doc, tmp, lv, o, &st)
	if ctx.Err() != nil {
		return st, ctx.Err()
	}

	cand := filepath.Join(tmp, "out.pdf")
	args := []string{filepath.ToSlash(plain)}
	if len(updates) > 0 {
		upd := filepath.Join(tmp, "update.json")
		if err := writeUpdate(upd, updates); err != nil {
			return st, err
		}
		args = append(args, "--update-from-json="+filepath.ToSlash(upd))
	}
	if _, err = q.Run(ctx, append(args, "--object-streams=generate", filepath.ToSlash(cand))...); err != nil {
		return st, fmt.Errorf("writing the compressed file failed: %w", err)
	}
	if res, err = q.Run(ctx, "--check", filepath.ToSlash(cand)); err != nil {
		return st, fmt.Errorf("the compressed file did not pass validation: %w", err)
	}
	if len(st.Warnings) == 0 {
		warn(res.Warnings)
	}
	ci, err := os.Stat(cand)
	if err != nil {
		return st, err
	}
	if float64(ci.Size()) > MinFileGain*float64(st.InSize) {
		st.Mode, st.OutSize = "unchanged", st.InSize
		return st, nil
	}
	if err := moveFile(cand, qpdf.LongPath(out)); err != nil {
		return st, err
	}
	st.Mode, st.OutSize = "compressed", ci.Size()
	return st, nil
}

// imagePass re-encodes the eligible images in parallel and returns the objects to replace.
func imagePass(ctx context.Context, doc *document, tmp string, lv Level, o Options, st *Stats) map[string]jsonObj {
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
	workers := o.Workers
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
				if skip != "" {
					st.Skipped[skip]++
				} else {
					updates[key] = newObj
					st.Recompressed++
					if scaled {
						st.Downsampled++
					}
				}
				done := st.Images
				mu.Unlock()
				if o.Progress != nil {
					o.Progress(done, len(images))
				}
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

// moveFile puts src at dst without ever exposing a partial file under the final name:
// copy to a temp name beside dst (src may be on another volume), then rename.
func moveFile(src, dst string) error {
	data, err := os.Open(src)
	if err != nil {
		return err
	}
	defer data.Close()
	part, err := os.CreateTemp(filepath.Dir(dst), "."+filepath.Base(dst)+".*.tmp")
	if err != nil {
		return err
	}
	_, err = part.ReadFrom(data)
	if cerr := part.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(part.Name(), dst)
	}
	if err != nil {
		os.Remove(part.Name())
	}
	return err
}
