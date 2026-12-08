// Package qpdf is a thin wrapper around the qpdf.exe command line tool.
// It has no Wails dependency so it is testable with plain `go test`.
package qpdf

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
)

// ErrPassword is returned when the input is encrypted and the password is missing or wrong.
var ErrPassword = errors.New("pdf is password protected")

// Locate returns the bundled qpdf.exe: <exe dir>\qpdf\qpdf.exe. This is the only
// lookup a production build does; it reads no environment variable.
func Locate() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	p := filepath.Join(filepath.Dir(exe), "qpdf", "qpdf.exe")
	if _, err := os.Stat(p); err != nil {
		return "", fmt.Errorf("qpdf.exe not found next to the app (%s): %w", p, err)
	}
	return p, nil
}

// LocateDev is the lookup for tests and dev builds: the PDFTK_QPDF environment variable,
// else <repo root>\qpdf\qpdf.exe (written by scripts/fetch-qpdf.ps1; the repo root is the
// first directory holding go.mod above the working directory or the executable),
// else Locate.
func LocateDev() (string, error) {
	if p := os.Getenv("PDFTK_QPDF"); p != "" {
		if _, err := os.Stat(p); err != nil {
			return "", fmt.Errorf("PDFTK_QPDF: %w", err)
		}
		return p, nil
	}
	starts := []string{}
	if wd, err := os.Getwd(); err == nil {
		starts = append(starts, wd)
	}
	if exe, err := os.Executable(); err == nil {
		starts = append(starts, filepath.Dir(exe))
	}
	for _, dir := range starts {
		for {
			if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
				p := filepath.Join(dir, "qpdf", "qpdf.exe")
				if _, err := os.Stat(p); err == nil {
					return p, nil
				}
				break
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				break
			}
			dir = parent
		}
	}
	return Locate()
}

// Runner runs qpdf. Bin is the absolute path of qpdf.exe.
type Runner struct{ Bin string }

// Result is the outcome of a successful run. Warnings is qpdf's stderr when it exited
// with code 3 ("succeeded with warnings", e.g. a damaged file that was repaired).
type Result struct {
	Stdout   []byte
	Warnings string
}

// Run executes qpdf. All arguments go through a UTF-8 @argfile (one per line): no
// command-line length limit, no quoting problems, and passwords stay out of the process list.
// A cancelled context kills the process and returns ctx.Err().
func (r Runner) Run(ctx context.Context, args ...string) (Result, error) {
	if r.Bin == "" {
		return Result{}, errors.New("qpdf.exe was not found next to the app")
	}
	for _, a := range args {
		if strings.ContainsAny(a, "\r\n") {
			return Result{}, errors.New("argument contains a line break")
		}
	}
	af, err := os.CreateTemp("", "pdftk-args-*.txt")
	if err != nil {
		return Result{}, err
	}
	defer os.Remove(af.Name())
	_, err = af.WriteString(strings.Join(args, "\n") + "\n")
	if cerr := af.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return Result{}, err
	}
	cmd := exec.CommandContext(ctx, r.Bin, "@"+af.Name())
	// CREATE_NO_WINDOW: without it a console window flashes when a GUI app spawns a console exe.
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	var so, se bytes.Buffer
	cmd.Stdout, cmd.Stderr = &so, &se
	runErr := cmd.Run()
	if ctx.Err() != nil {
		return Result{}, ctx.Err()
	}
	if runErr == nil {
		return Result{Stdout: so.Bytes()}, nil
	}
	var ee *exec.ExitError
	if !errors.As(runErr, &ee) {
		return Result{}, fmt.Errorf("qpdf: %w", runErr)
	}
	if ee.ExitCode() == 3 {
		return Result{Stdout: so.Bytes(), Warnings: strings.TrimSpace(se.String())}, nil
	}
	if strings.Contains(se.String(), "invalid password") {
		return Result{}, ErrPassword
	}
	return Result{}, errors.New(cleanMessage(se.String()))
}

var tmpSeq atomic.Uint64

// RunToFile runs qpdf so that it writes a temp file beside out, then renames it over out.
// mk gets the temp path and returns the full argument list. On error or cancel nothing is
// left behind and an existing out is not touched.
func (r Runner) RunToFile(ctx context.Context, out string, mk func(tmp string) []string) (Result, error) {
	out = LongPath(out)
	tmp := filepath.Join(filepath.Dir(out), fmt.Sprintf(".%s.%d-%d.tmp", filepath.Base(out), os.Getpid(), tmpSeq.Add(1)))
	res, err := r.Run(ctx, mk(tmp)...)
	if err == nil {
		err = os.Rename(tmp, out) // replaces an existing file on Windows
	}
	if err != nil {
		os.Remove(tmp)
		return Result{}, err
	}
	return res, nil
}

// NPages returns the page count of a PDF.
func (r Runner) NPages(ctx context.Context, path, password string) (int, error) {
	res, err := r.Run(ctx, WithPassword(password, "--show-npages", LongPath(path))...)
	if err != nil {
		return 0, err
	}
	return strconv.Atoi(strings.TrimSpace(string(res.Stdout)))
}

// WithPassword prepends --password=<pw> when a password is set.
func WithPassword(pw string, args ...string) []string {
	if pw == "" {
		return args
	}
	return append([]string{"--password=" + pw}, args...)
}

// SameFile reports whether a and b name the same existing file, however they are spelled
// (case, relative path, short name, link).
func SameFile(a, b string) bool {
	ai, err := os.Stat(a)
	if err != nil {
		return false
	}
	bi, err := os.Stat(b)
	return err == nil && os.SameFile(ai, bi)
}

// LongPath adds the extended-length prefix to absolute paths of 248+ characters, which
// qpdf.exe (not longPathAware) cannot open otherwise.
func LongPath(p string) string {
	abs, err := filepath.Abs(p)
	if err != nil || len(abs) < 248 || strings.HasPrefix(abs, `\\`) {
		return p
	}
	return `\\?\` + abs
}

// cleanMessage turns qpdf's stderr into one short line without the "qpdf: " prefix.
func cleanMessage(stderr string) string {
	s := strings.TrimSpace(stderr)
	if i := strings.IndexAny(s, "\r\n"); i >= 0 {
		s = s[:i]
	}
	s = strings.TrimSpace(strings.TrimPrefix(s, "qpdf: "))
	if s == "" {
		s = "qpdf failed without a message"
	}
	return s
}
