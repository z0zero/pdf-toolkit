package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"pdftoolkit/internal/compress"
	"pdftoolkit/internal/pdfops"
	"pdftoolkit/internal/qpdf"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// FileInfo is what the frontend knows about an opened PDF. The frontend never sends a path
// back for reading: it uses ID, which maps to a path registered here.
type FileInfo struct {
	ID            string        `json:"id"`
	Name          string        `json:"name"`
	Size          int64         `json:"size"`
	Pages         []pdfops.Page `json:"pages"`
	NeedsPassword bool          `json:"needsPassword"`
	Error         string        `json:"error,omitempty"`
}

// Result is the outcome of Merge, Rotate or Compress.
type Result struct {
	Path     string   `json:"path"`     // written file; empty when nothing was written
	InSize   int64    `json:"inSize"`   // compress only
	OutSize  int64    `json:"outSize"`  // size of the written file
	Mode     string   `json:"mode"`     // "written" | "unchanged" (compress found no gain) | "canceled"
	Warnings []string `json:"warnings"` // e.g. the input was damaged and repaired
}

type file struct{ path, password string }

// App holds the bound methods.
type App struct {
	ctx      context.Context
	qpdf     qpdf.Runner
	qpdfErr  string
	mu       sync.Mutex
	files    map[string]*file // id -> file chosen by the user
	next     int
	outputs  map[string]bool // paths the user picked in a save dialog (or inside a picked folder)
	folders  map[string]bool // folders the user picked
	cancelOp context.CancelFunc
}

var zeroTime time.Time

func NewApp() *App {
	return &App{files: map[string]*file{}, outputs: map[string]bool{}, folders: map[string]bool{}}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	bin, err := locateQpdf()
	if err != nil {
		a.qpdfErr = "The bundled qpdf was not found. Keep the \"qpdf\" folder next to pdftoolkit.exe."
		runtime.LogError(ctx, err.Error())
		return
	}
	a.qpdf = qpdf.Runner{Bin: bin}
}

// Health returns a message when the app cannot work (qpdf missing), else "".
func (a *App) Health() string { return a.qpdfErr }

// ---- files -------------------------------------------------------------------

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

// AddPaths registers real file paths (from the dialog, a drop or dev injection) and returns
// their metadata. Files that cannot be used come back with Error set and no ID.
func (a *App) AddPaths(paths []string) []FileInfo {
	out := make([]FileInfo, 0, len(paths))
	for _, p := range paths {
		fi := FileInfo{Name: filepath.Base(p)}
		st, err := os.Stat(p)
		switch {
		case err != nil:
			fi.Error = "The file could not be opened."
		case st.IsDir() || !strings.EqualFold(filepath.Ext(p), ".pdf"):
			fi.Error = "Not a PDF file."
		default:
			fi.Size = st.Size()
			a.mu.Lock()
			a.next++
			fi.ID = fmt.Sprintf("f%d", a.next)
			f := &file{path: p}
			a.files[fi.ID] = f
			a.mu.Unlock()
			a.inspect(&fi, f, "")
		}
		out = append(out, fi)
	}
	return out
}

// Unlock retries reading a password-protected file. On success the password is kept for
// later operations on this file.
func (a *App) Unlock(id, password string) (FileInfo, error) {
	a.mu.Lock()
	f, ok := a.files[id]
	a.mu.Unlock()
	if !ok {
		return FileInfo{}, errors.New("unknown file")
	}
	st, err := os.Stat(f.path)
	if err != nil {
		return FileInfo{}, errors.New("The file could not be opened.")
	}
	fi := FileInfo{ID: id, Name: filepath.Base(f.path), Size: st.Size()}
	a.inspect(&fi, f, password)
	return fi, nil
}

func (a *App) inspect(fi *FileInfo, f *file, password string) {
	pages, err := pdfops.Inspect(a.ctx, a.qpdf, f.path, password)
	switch {
	case errors.Is(err, qpdf.ErrPassword):
		fi.NeedsPassword = true
	case err != nil:
		log.Printf("inspect %s: %v", f.path, err)
		fi.Error = "This file is damaged or is not a PDF."
		a.Forget([]string{fi.ID})
		fi.ID = ""
	case len(pages) == 0:
		fi.Error = "The PDF has no pages."
		a.Forget([]string{fi.ID})
		fi.ID = ""
	default:
		fi.Pages = pages
		a.mu.Lock()
		f.password = password
		a.mu.Unlock()
	}
}

// Forget drops files the UI no longer shows.
func (a *App) Forget(ids []string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, id := range ids {
		delete(a.files, id)
	}
}

func (a *App) file(id string) (file, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	f, ok := a.files[id]
	if !ok {
		return file{}, false
	}
	return *f, true
}

// ---- output paths --------------------------------------------------------------
// The frontend can only name outputs that came from a native dialog: a picked save path,
// or a generated name inside a picked folder.

// PickSavePath shows the Save dialog. It returns "" when the user cancels.
func (a *App) PickSavePath(suggestedName string) (string, error) {
	p, ok := devPick("save", suggestedName)
	if !ok {
		var err error
		p, err = runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
			Title:           "Save PDF as",
			DefaultFilename: suggestedName,
			Filters:         []runtime.FileFilter{{DisplayName: "PDF (*.pdf)", Pattern: "*.pdf"}},
		})
		if err != nil || p == "" {
			return "", err
		}
	}
	if !strings.EqualFold(filepath.Ext(p), ".pdf") {
		p += ".pdf"
	}
	a.mu.Lock()
	a.outputs[p] = true
	a.mu.Unlock()
	return p, nil
}

// PickFolder shows the folder dialog. It returns "" when the user cancels.
func (a *App) PickFolder() (string, error) {
	p, ok := devPick("folder", "")
	if !ok {
		var err error
		p, err = runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{Title: "Choose the output folder"})
		if err != nil || p == "" {
			return "", err
		}
	}
	a.mu.Lock()
	a.folders[p] = true
	a.mu.Unlock()
	return p, nil
}

// OutputIn returns a free "<name of file id><suffix>.pdf" path inside a picked folder.
func (a *App) OutputIn(folder, id, suffix string) (string, error) {
	f, ok := a.file(id)
	a.mu.Lock()
	picked := a.folders[folder]
	a.mu.Unlock()
	if !ok || !picked {
		return "", errors.New("unknown file or folder")
	}
	stem := strings.TrimSuffix(filepath.Base(f.path), filepath.Ext(f.path)) + suffix
	p := filepath.Join(folder, stem+".pdf")
	a.mu.Lock()
	defer a.mu.Unlock()
	for n := 2; ; n++ {
		if _, err := os.Stat(p); os.IsNotExist(err) && !a.outputs[p] {
			break
		}
		p = filepath.Join(folder, fmt.Sprintf("%s (%d).pdf", stem, n))
	}
	a.outputs[p] = true
	return p, nil
}

func (a *App) checkOutput(out string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.outputs[out] {
		return errors.New("choose where to save the file first")
	}
	return nil
}

// Reveal opens Explorer with a file this app wrote selected.
func (a *App) Reveal(path string) {
	if a.checkOutput(path) != nil {
		return
	}
	if _, err := os.Stat(path); err == nil {
		_ = exec.Command("explorer.exe", "/select,"+path).Start()
	}
}

// ---- operations ----------------------------------------------------------------

// begin starts the single running operation; done must be called when it ends.
func (a *App) begin() (ctx context.Context, done func(), err error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cancelOp != nil {
		return nil, nil, errors.New("another operation is still running")
	}
	ctx, cancel := context.WithCancel(a.ctx)
	a.cancelOp = cancel
	return ctx, func() {
		cancel()
		a.mu.Lock()
		a.cancelOp = nil
		a.mu.Unlock()
	}, nil
}

// Cancel stops the running operation, if any. Nothing is written for it.
func (a *App) Cancel() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cancelOp != nil {
		a.cancelOp()
	}
}

const noWrite = "The file could not be written there (access denied or the file is open in another program)."

// writable reports whether a file can be created in dir. qpdf writes the output itself, so a
// folder without write access shows up as a qpdf failure, not as os.ErrPermission.
func writable(dir string) bool {
	f, err := os.CreateTemp(dir, ".pdftk-probe-*")
	if err != nil {
		return false
	}
	f.Close()
	os.Remove(f.Name())
	return true
}

// finish maps the outcome of an operation to what the UI shows.
func finish(ctx context.Context, out string, warnings string, err error) (Result, error) {
	switch {
	case ctx.Err() != nil:
		return Result{Mode: "canceled"}, nil
	case errors.Is(err, qpdf.ErrPassword):
		return Result{}, errors.New("The password for this file is missing or wrong.")
	case errors.Is(err, pdfops.ErrSameFile), errors.Is(err, compress.ErrSameFile):
		return Result{}, errors.New("Choose a different file name: the original is never overwritten.")
	case errors.Is(err, os.ErrPermission):
		return Result{}, errors.New(noWrite)
	case err != nil && !writable(filepath.Dir(out)):
		return Result{}, errors.New(noWrite)
	case err != nil:
		// The detail (qpdf output, full paths) goes to the log, not into the UI.
		log.Printf("operation failed: %v", err)
		return Result{}, errors.New("The file could not be processed. It may be damaged.")
	}
	r := Result{Path: out, Mode: "written"}
	if st, err := os.Stat(out); err == nil {
		r.OutSize = st.Size()
	}
	if warnings != "" {
		r.Warnings = []string{"The file had errors that were repaired; check the result."}
	}
	return r, nil
}

// PageRef is one output page: a page of an opened file plus a clockwise turn in degrees.
type PageRef struct {
	ID     string `json:"id"`
	Page   int    `json:"page"`
	Rotate int    `json:"rotate"`
}

func (a *App) items(refs []PageRef) ([]pdfops.Item, error) {
	items := make([]pdfops.Item, len(refs))
	for i, r := range refs {
		f, ok := a.file(r.ID)
		if !ok {
			return nil, errors.New("unknown file")
		}
		items[i] = pdfops.Item{File: f.path, Password: f.password, Page: r.Page, Rotate: r.Rotate}
	}
	return items, nil
}

// Merge writes the given pages, in order, to out.
func (a *App) Merge(pages []PageRef, out string) (Result, error) {
	items, err := a.items(pages)
	if err == nil {
		err = a.checkOutput(out)
	}
	if err != nil {
		return Result{}, err
	}
	ctx, done, err := a.begin()
	if err != nil {
		return Result{}, err
	}
	defer done()
	res, err := pdfops.Merge(ctx, a.qpdf, items, out)
	return finish(ctx, out, res.Warnings, err)
}

// Rotate writes a copy of file id with the given pages turned (Rotate is relative, clockwise).
func (a *App) Rotate(id string, pages []PageRef, out string) (Result, error) {
	f, ok := a.file(id)
	if !ok {
		return Result{}, errors.New("unknown file")
	}
	if err := a.checkOutput(out); err != nil {
		return Result{}, err
	}
	turns := map[int]int{}
	for _, p := range pages {
		turns[p.Page] = p.Rotate
	}
	ctx, done, err := a.begin()
	if err != nil {
		return Result{}, err
	}
	defer done()
	res, err := pdfops.Rotate(ctx, a.qpdf, f.path, out, f.password, turns)
	return finish(ctx, out, res.Warnings, err)
}

// Compress writes a smaller copy of file id to out. Progress is sent as "progress" events
// {id, done, total}. Mode "unchanged" means there was nothing to gain and no file was written.
func (a *App) Compress(id, level, out string) (Result, error) {
	f, ok := a.file(id)
	lv, known := compress.Levels[level]
	if !ok || !known {
		return Result{}, errors.New("unknown file or level")
	}
	if err := a.checkOutput(out); err != nil {
		return Result{}, err
	}
	ctx, done, err := a.begin()
	if err != nil {
		return Result{}, err
	}
	defer done()
	st, err := compress.Run(ctx, a.qpdf, f.path, out, lv, compress.Options{
		Password: f.password,
		Progress: func(n, total int) {
			runtime.EventsEmit(a.ctx, "progress", map[string]any{"id": id, "done": n, "total": total})
		},
	})
	if err == nil && st.Mode == "unchanged" {
		return Result{Mode: "unchanged", InSize: st.InSize, OutSize: st.InSize}, nil
	}
	r, err := finish(ctx, out, strings.Join(st.Warnings, "\n"), err)
	r.InSize = st.InSize
	return r, err
}

// ---- thumbnails ------------------------------------------------------------------

// ServeHTTP is the AssetServer fallback handler: GET /pdf/<id> serves a registered file with
// Range support (http.ServeContent), which is what pdf.js needs. Only files registered
// through AddPaths are reachable; arbitrary paths are not.
func (a *App) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	id, ok := strings.CutPrefix(r.URL.Path, "/pdf/")
	if !ok || (r.Method != http.MethodGet && r.Method != http.MethodHead) {
		http.NotFound(w, r)
		return
	}
	f, ok := a.file(id)
	if !ok {
		http.NotFound(w, r)
		return
	}
	fh, err := os.Open(f.path)
	if err != nil {
		http.Error(w, "cannot open file", http.StatusInternalServerError)
		return
	}
	defer fh.Close()
	devCountRequest(r)
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Cache-Control", "no-store")
	// Zero modtime: no Last-Modified => never a 304 (Wails turns 304 into 500 on WebView2).
	http.ServeContent(w, r, "", zeroTime, fh)
}
