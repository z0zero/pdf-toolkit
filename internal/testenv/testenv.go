// Package testenv locates the external things integration tests need (qpdf.exe and the
// generated fixtures) and skips the calling test with a clear message when they are absent.
package testenv

import (
	"os"
	"path/filepath"
	"testing"

	"pdftoolkit/internal/qpdf"
)

// Qpdf returns the qpdf.exe to test against: PDFTK_QPDF, else <repo root>\qpdf\qpdf.exe.
func Qpdf(t testing.TB) string {
	t.Helper()
	bin, err := qpdf.LocateDev()
	if err != nil {
		t.Skipf("SKIP: qpdf not available (run scripts/fetch-qpdf.ps1 or set PDFTK_QPDF): %v", err)
	}
	return bin
}

// Fixture returns the path of a generated fixture, e.g. Fixture(t, "pages", "big.pdf").
// The fixture root is PDFTK_FIXTURES, else <repo root>\testdata\fixtures.
func Fixture(t testing.TB, elem ...string) string {
	t.Helper()
	root := os.Getenv("PDFTK_FIXTURES")
	if root == "" {
		dir, err := os.Getwd()
		if err != nil {
			t.Fatal(err)
		}
		for {
			if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
				break
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				t.Skip("SKIP: repo root (go.mod) not found above the working directory; set PDFTK_FIXTURES")
			}
			dir = parent
		}
		root = filepath.Join(dir, "testdata", "fixtures")
	}
	p := filepath.Join(append([]string{root}, elem...)...)
	if _, err := os.Stat(p); err != nil {
		t.Skipf("SKIP: fixture %s not found (run scripts/gen-fixtures.ps1 or set PDFTK_FIXTURES)", p)
	}
	return p
}
