package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// The /pdf/<id> handler is plain net/http: testable without Wails or WebView2.
func TestServePDFRange(t *testing.T) {
	p := filepath.Join(t.TempDir(), "x.pdf")
	if err := os.WriteFile(p, []byte("0123456789"), 0o644); err != nil {
		t.Fatal(err)
	}
	a := NewApp()
	a.files["f1"] = &file{path: p}

	get := func(path, rng string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		if rng != "" {
			r.Header.Set("Range", rng)
		}
		w := httptest.NewRecorder()
		a.ServeHTTP(w, r)
		return w
	}

	if w := get("/pdf/f1", "bytes=2-5"); w.Code != http.StatusPartialContent || w.Body.String() != "2345" {
		t.Errorf("range: got %d %q", w.Code, w.Body.String())
	}
	if w := get("/pdf/f1", ""); w.Code != http.StatusOK || w.Body.Len() != 10 || w.Header().Get("Last-Modified") != "" {
		t.Errorf("full: got %d len=%d last-modified=%q", w.Code, w.Body.Len(), w.Header().Get("Last-Modified"))
	}
	// only registered ids are reachable: no path traversal, no arbitrary files
	for _, bad := range []string{"/pdf/nope", "/pdf/../app.go", "/pdf/" + p, "/other"} {
		if w := get(bad, ""); w.Code != http.StatusNotFound {
			t.Errorf("%s: got %d, want 404", bad, w.Code)
		}
	}
}

// Outputs can only be paths that came from a dialog; names inside a picked folder never collide.
func TestOutputPaths(t *testing.T) {
	dir := t.TempDir()
	a := NewApp()
	a.files["f1"] = &file{path: filepath.Join(dir, "report.pdf")}
	if a.checkOutput(filepath.Join(dir, "x.pdf")) == nil {
		t.Error("a path that was never picked must be refused")
	}
	if _, err := a.OutputIn(dir, "f1", "-compressed"); err == nil {
		t.Error("a folder that was never picked must be refused")
	}
	a.folders[dir] = true
	first, _ := a.OutputIn(dir, "f1", "-compressed")
	second, _ := a.OutputIn(dir, "f1", "-compressed")
	os.WriteFile(filepath.Join(dir, "report-compressed (3).pdf"), nil, 0o600)
	third, _ := a.OutputIn(dir, "f1", "-compressed")
	want := []string{"report-compressed.pdf", "report-compressed (2).pdf", "report-compressed (4).pdf"}
	for i, got := range []string{first, second, third} {
		if filepath.Base(got) != want[i] {
			t.Errorf("name %d: got %q, want %q", i, filepath.Base(got), want[i])
		}
		if a.checkOutput(got) != nil {
			t.Errorf("%q must be an allowed output", got)
		}
	}
}
