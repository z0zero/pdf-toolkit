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
	"syscall"
)

// ErrPassword is returned when the input is encrypted and needs a password.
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

// Run executes qpdf with args. qpdf exit code 3 (= success with warnings) is not an error.
func (r Runner) Run(ctx context.Context, args ...string) (stdout string, warnings string, err error) {
	cmd := exec.CommandContext(ctx, r.Bin, args...)
	// CREATE_NO_WINDOW: without it a console window flashes when a GUI app spawns a console exe.
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	var so, se bytes.Buffer
	cmd.Stdout, cmd.Stderr = &so, &se
	runErr := cmd.Run()
	if runErr != nil {
		var ee *exec.ExitError
		if errors.As(runErr, &ee) && ee.ExitCode() == 3 {
			return so.String(), se.String(), nil
		}
		if strings.Contains(se.String(), "invalid password") {
			return "", se.String(), ErrPassword
		}
		return "", se.String(), fmt.Errorf("qpdf: %w: %s", runErr, strings.TrimSpace(se.String()))
	}
	return so.String(), se.String(), nil
}

// NPages returns the page count of a PDF.
func (r Runner) NPages(ctx context.Context, path string) (int, error) {
	out, _, err := r.Run(ctx, "--show-npages", path)
	if err != nil {
		return 0, err
	}
	return strconv.Atoi(strings.TrimSpace(out))
}
