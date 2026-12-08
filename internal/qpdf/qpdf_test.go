package qpdf

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

// Run with:  PDFTK_QPDF=<qpdf.exe>  PDFTK_FIXTURES=<dir with *.pdf>  go test ./internal/qpdf
func runner(t *testing.T) (Runner, string) {
	t.Helper()
	bin, err := Locate(os.Getenv("PDFTK_QPDF"))
	if err != nil {
		t.Skipf("qpdf not available: %v", err)
	}
	fx := os.Getenv("PDFTK_FIXTURES")
	if fx == "" {
		t.Skip("PDFTK_FIXTURES not set")
	}
	return Runner{Bin: bin}, fx
}

func TestNPages(t *testing.T) {
	r, fx := runner(t)
	cases := map[string]int{"a4-portrait.pdf": 3, "big.pdf": 200, "text2000.pdf": 2000}
	for name, want := range cases {
		got, err := r.NPages(context.Background(), filepath.Join(fx, name))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if got != want {
			t.Errorf("%s: got %d pages, want %d", name, got, want)
		}
	}
}

func TestEncryptedNeedsPassword(t *testing.T) {
	r, fx := runner(t)
	_, err := r.NPages(context.Background(), filepath.Join(fx, "enc-user-qpdf-aes256.pdf"))
	if !errors.Is(err, ErrPassword) {
		t.Fatalf("want ErrPassword, got %v", err)
	}
}

func TestMissingFile(t *testing.T) {
	r, _ := runner(t)
	if _, err := r.NPages(context.Background(), `C:\does\not\exist.pdf`); err == nil {
		t.Fatal("want error")
	}
}
