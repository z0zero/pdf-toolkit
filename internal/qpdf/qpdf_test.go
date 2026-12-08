package qpdf_test

import (
	"context"
	"errors"
	"testing"

	"pdftoolkit/internal/qpdf"
	"pdftoolkit/internal/testenv"
)

func TestNPages(t *testing.T) {
	r := qpdf.Runner{Bin: testenv.Qpdf(t)}
	// text2000.pdf exists only after scripts\gen-fixtures.ps1 -Large; its subtest skips otherwise.
	cases := map[string]int{"a4-portrait.pdf": 3, "big.pdf": 200, "text2000.pdf": 2000}
	for name, want := range cases {
		t.Run(name, func(t *testing.T) {
			got, err := r.NPages(context.Background(), testenv.Fixture(t, "pages", name), "")
			if err != nil {
				t.Fatal(err)
			}
			if got != want {
				t.Errorf("got %d pages, want %d", got, want)
			}
		})
	}
}

func TestEncryptedNeedsPassword(t *testing.T) {
	r := qpdf.Runner{Bin: testenv.Qpdf(t)}
	_, err := r.NPages(context.Background(), testenv.Fixture(t, "pages", "enc-user-qpdf-aes256.pdf"), "")
	if !errors.Is(err, qpdf.ErrPassword) {
		t.Fatalf("want ErrPassword, got %v", err)
	}
}

func TestMissingFile(t *testing.T) {
	r := qpdf.Runner{Bin: testenv.Qpdf(t)}
	if _, err := r.NPages(context.Background(), `C:\does\not\exist.pdf`, ""); err == nil {
		t.Fatal("want error")
	}
}
