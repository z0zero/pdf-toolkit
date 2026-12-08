package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"pdftoolkit/internal/qpdf"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// FileInfo is what the frontend knows about an opened PDF. The frontend never
// sends a path back for reading: it uses ID, which maps to a path registered here.
type FileInfo struct {
	ID    string `json:"id"`
	Path  string `json:"path"`
	Name  string `json:"name"`
	Size  int64  `json:"size"`
	Pages int    `json:"pages"`
	Error string `json:"error,omitempty"`
}

// App holds the bound methods.
type App struct {
	ctx  context.Context
	qpdf qpdf.Runner

	mu    sync.Mutex
	files map[string]string // id -> absolute path (only paths chosen by the user)
	next  int
}

var zeroTime time.Time

func NewApp() *App { return &App{files: map[string]string{}} }

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	if bin, err := qpdf.Locate(devEnv("PDFTK_QPDF")); err == nil {
		a.qpdf = qpdf.Runner{Bin: bin}
	} else {
		runtime.LogError(ctx, err.Error())
	}
}

// OpenPDFs shows the native multi-select dialog and registers the chosen files.
func (a *App) OpenPDFs() ([]FileInfo, error) {
	paths, err := runtime.OpenMultipleFilesDialog(a.ctx, runtime.OpenDialogOptions{
		Title:   "Select PDF files",
		Filters: []runtime.FileFilter{{DisplayName: "PDF (*.pdf)", Pattern: "*.pdf"}},
	})
	if err != nil {
		return nil, err
	}
	return a.AddPaths(paths), nil
}

// AddPaths registers real file paths (from the dialog, OnFileDrop or dev injection)
// and returns their metadata. Non-PDF and unreadable files come back with Error set.
func (a *App) AddPaths(paths []string) []FileInfo {
	out := make([]FileInfo, 0, len(paths))
	for _, p := range paths {
		fi := FileInfo{Path: p, Name: filepath.Base(p)}
		st, err := os.Stat(p)
		switch {
		case err != nil:
			fi.Error = err.Error()
		case st.IsDir() || !strings.EqualFold(filepath.Ext(p), ".pdf"):
			fi.Error = "not a PDF file"
		default:
			fi.Size = st.Size()
			n, err := a.qpdf.NPages(a.ctx, p)
			if err != nil {
				fi.Error = err.Error()
			} else {
				fi.Pages = n
				a.mu.Lock()
				a.next++
				fi.ID = fmt.Sprintf("f%d", a.next)
				a.files[fi.ID] = p
				a.mu.Unlock()
			}
		}
		out = append(out, fi)
	}
	return out
}

func (a *App) pathOf(id string) (string, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	p, ok := a.files[id]
	return p, ok
}

// ServeHTTP is the AssetServer fallback handler: GET /pdf/<id> serves a registered
// file with Range support (http.ServeContent), which is what pdf.js needs.
// Only files registered through AddPaths are reachable; arbitrary paths are not.
func (a *App) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	id, ok := strings.CutPrefix(r.URL.Path, "/pdf/")
	if !ok || (r.Method != http.MethodGet && r.Method != http.MethodHead) {
		http.NotFound(w, r)
		return
	}
	p, ok := a.pathOf(id)
	if !ok {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(p)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer f.Close()
	devCountRequest(r)
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Cache-Control", "no-store")
	// Zero modtime: no Last-Modified => never a 304 (Wails turns 304 into 500 on WebView2).
	http.ServeContent(w, r, "", zeroTime, f)
}
