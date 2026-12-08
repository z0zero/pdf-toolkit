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
	a.files["f1"] = p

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
