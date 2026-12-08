//go:build pdftk_dev

package main

// Dev/test hooks: compiled only with -tags pdftk_dev (production gets devhooks_prod.go).
// All are inert unless the PDFTK_DEV_* environment variables are set.
//   PDFTK_DEV_REPORT  file to write JSON reports to (startup timings, bench results)
//   PDFTK_DEV_FILES   ';'-separated PDF paths injected at UI start (e2e: replaces dialog/drop)
//   PDFTK_DEV_BENCH   "transport" or "transport+all": time thumbnails of the first injected file (toolsench)
//   PDFTK_DEV_OUT     folder that replaces the save / folder dialogs (e2e)
//   PDFTK_DEV_QUIT_MS quit this many ms after a report was written
//   PDFTK_USERDATA    WebView2 user data folder override (see main.go)
//   PDFTK_QPDF        qpdf.exe override (default: <repo root>\qpdf\qpdf.exe, see qpdf.LocateDev)

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"pdftoolkit/internal/qpdf"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

const profileSuffix = "-dev"

var (
	tMain        = time.Now()
	devMu        sync.Mutex
	devReqs      int
	devRangeReqs int
	devMarks     = map[string]float64{}
)

func devCountRequest(r *http.Request) {
	devMu.Lock()
	defer devMu.Unlock()
	devReqs++
	if r.Header.Get("Range") != "" {
		devRangeReqs++
	}
}

// processCreated returns the kernel's creation time of this process, so marks
// include exe load + Go runtime init, not just time since main().
func processCreated() time.Time {
	var c, e, k, u syscall.Filetime
	h, _ := syscall.GetCurrentProcess()
	if err := syscall.GetProcessTimes(h, &c, &e, &k, &u); err != nil {
		return tMain
	}
	return time.Unix(0, c.Nanoseconds())
}

func devMark(name string) {
	ms := float64(time.Since(processCreated()).Microseconds()) / 1000
	devMu.Lock()
	devMarks[name] = ms
	devMu.Unlock()
}

type procMem struct {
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
	PrivateUsage               uintptr
}

var procGetMem = syscall.NewLazyDLL("kernel32.dll").NewProc("K32GetProcessMemoryInfo")

// Dev is bound to the frontend next to App.
type Dev struct {
	ctx context.Context
	app *App
}

// devEnv reads a dev-only environment override.
func devEnv(name string) string { return os.Getenv(name) }

// devPick replaces the native save / folder dialogs in e2e runs: with PDFTK_DEV_OUT set,
// outputs go to that folder without a dialog.
func devPick(kind, name string) (string, bool) {
	dir := os.Getenv("PDFTK_DEV_OUT")
	if dir == "" {
		return "", false
	}
	if kind == "folder" {
		return dir, true
	}
	return filepath.Join(dir, name), true
}

// locateQpdf: PDFTK_QPDF, else <repo root>\qpdf\qpdf.exe, else next to the exe.
func locateQpdf() (string, error) { return qpdf.LocateDev() }

type DevConfig struct {
	Enabled bool     `json:"enabled"`
	Files   []string `json:"files"`
	Bench   string   `json:"bench"`
}

func (d *Dev) Config() DevConfig {
	c := DevConfig{Bench: os.Getenv("PDFTK_DEV_BENCH"), Files: []string{}}
	if f := os.Getenv("PDFTK_DEV_FILES"); f != "" {
		c.Files = strings.Split(f, ";")
	}
	c.Enabled = os.Getenv("PDFTK_DEV_REPORT") != "" || len(c.Files) > 0
	return c
}

// GoMem returns the Go host process memory (bytes) and /pdf request counters.
func (d *Dev) GoMem() map[string]uint64 {
	var m procMem
	m.cb = uint32(unsafe.Sizeof(m))
	h, _ := syscall.GetCurrentProcess()
	procGetMem.Call(uintptr(h), uintptr(unsafe.Pointer(&m)), uintptr(m.cb))
	devMu.Lock()
	defer devMu.Unlock()
	return map[string]uint64{
		"peakWorkingSet": uint64(m.PeakWorkingSetSize), "workingSet": uint64(m.WorkingSetSize),
		"private": uint64(m.PrivateUsage), "pdfRequests": uint64(devReqs), "pdfRangeRequests": uint64(devRangeReqs),
	}
}

// Report is called by the frontend: with kind "ui-ready" at startup, and by benches.
func (d *Dev) Report(kind string, data map[string]any) {
	out := os.Getenv("PDFTK_DEV_REPORT")
	if out == "" {
		return
	}
	devMark(kind)
	mem := d.GoMem()
	devMu.Lock()
	rec := map[string]any{
		"kind": kind, "data": data, "marksMsSinceProcessCreate": devMarks, "goMem": mem,
		"goMainMs":               float64(tMain.Sub(processCreated()).Microseconds()) / 1000,
		"processCreateUnixMicro": processCreated().UnixMicro(),
	}
	b, _ := json.MarshalIndent(rec, "", " ")
	devMu.Unlock()
	_ = os.WriteFile(out+".tmp", b, 0o644)
	_ = os.Rename(out+".tmp", out)
	if ms, _ := strconv.Atoi(os.Getenv("PDFTK_DEV_QUIT_MS")); ms > 0 {
		go func() { time.Sleep(time.Duration(ms) * time.Millisecond); runtime.Quit(d.ctx) }()
	}
}
