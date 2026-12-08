// qpdf.go - thin runner around qpdf.exe: @argfile, atomic output, cancellation, exit-code mapping, peak RSS.
package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var QpdfExe = os.Getenv("QPDF_EXE") // build phase: resolve next to the app exe

var ErrPassword = errors.New("password required or invalid")

type Result struct {
	Stdout   []byte
	Stderr   string
	Code     int // 0 ok, 3 warnings (output written), 2 error
	Dur      time.Duration
	PeakRSS  uint64
	Warnings bool
}

// Run executes qpdf with all arguments passed through a UTF-8 @argfile (one arg per line):
// avoids the 32k command-line limit, quoting problems, and keeps passwords out of the process list.
func Run(ctx context.Context, args []string) (*Result, error) {
	for _, a := range args {
		if strings.ContainsAny(a, "\r\n") {
			return nil, fmt.Errorf("argument contains newline")
		}
	}
	af, err := os.CreateTemp("", "pdfk-args-*.txt")
	if err != nil {
		return nil, err
	}
	defer os.Remove(af.Name())
	if _, err = af.WriteString(strings.Join(args, "\n") + "\n"); err != nil {
		return nil, err
	}
	af.Close()

	cmd := exec.CommandContext(ctx, QpdfExe, "@"+af.Name())
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	var so, se bytes.Buffer
	cmd.Stdout, cmd.Stderr = &so, &se
	t0 := time.Now()
	if err = cmd.Start(); err != nil {
		return nil, err
	}
	h, _ := syscall.OpenProcess(0x1000|0x0400, false, uint32(cmd.Process.Pid)) // QUERY_LIMITED_INFORMATION|QUERY_INFORMATION
	werr := cmd.Wait()
	r := &Result{Stdout: so.Bytes(), Stderr: se.String(), Dur: time.Since(t0), Code: cmd.ProcessState.ExitCode()}
	if h != 0 {
		r.PeakRSS = peakRSS(h)
		syscall.CloseHandle(h)
	}
	if ctx.Err() != nil {
		return r, ctx.Err() // cancelled: process was killed
	}
	switch r.Code {
	case 0:
		return r, nil
	case 3:
		r.Warnings = true
		return r, nil
	}
	if strings.Contains(r.Stderr, "invalid password") {
		return r, fmt.Errorf("%w: %s", ErrPassword, firstLine(r.Stderr))
	}
	_ = werr
	return r, fmt.Errorf("qpdf exit %d: %s", r.Code, firstLine(r.Stderr))
}

// RunToFile runs qpdf writing to a temp file beside `out`, then renames atomically. `mk` receives the temp path.
func RunToFile(ctx context.Context, out string, mk func(tmp string) []string) (*Result, error) {
	out = LongPath(out)
	tmp := filepath.Join(filepath.Dir(out), fmt.Sprintf(".%s.%d.tmp", filepath.Base(out), os.Getpid()))
	r, err := Run(ctx, mk(tmp))
	if err != nil {
		os.Remove(tmp)
		return r, err
	}
	if err = os.Rename(tmp, out); err != nil { // os.Rename replaces existing files on Windows (MoveFileEx REPLACE_EXISTING)
		os.Remove(tmp)
		return r, err
	}
	return r, nil
}

func firstLine(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexAny(s, "\r\n"); i >= 0 {
		return s[:i]
	}
	return s
}

type procMemCounters struct {
	cb                         uint32
	PageFaultCount             uint32
	PeakWorkingSetSize         uintptr
	WorkingSetSize             uintptr
	QuotaPeakPagedPoolUsage    uintptr
	QuotaPagedPoolUsage        uintptr
	QuotaPeakNonPagedPoolUsage uintptr
	QuotaNonPagedPoolUsage     uintptr
	PagefileUsage              uintptr
	PeakPagefileUsage          uintptr
}

var procGPMI = syscall.NewLazyDLL("kernel32.dll").NewProc("K32GetProcessMemoryInfo")

func peakRSS(h syscall.Handle) uint64 {
	var c procMemCounters
	c.cb = uint32(unsafe.Sizeof(c))
	if ok, _, _ := procGPMI.Call(uintptr(h), uintptr(unsafe.Pointer(&c)), uintptr(c.cb)); ok == 0 {
		return 0
	}
	return uint64(c.PeakWorkingSetSize)
}

// LongPath: qpdf.exe is not longPathAware; paths >= 248 chars only open with the extended-length prefix (two backslashes, "?", backslash) on an absolute path.
func LongPath(p string) string {
	abs, err := filepath.Abs(p)
	const bs = string(rune(92))
	if err != nil || len(abs) < 248 || strings.HasPrefix(abs, bs+bs) {
		return p
	}
	return bs + bs + "?" + bs + abs
}
