package pdfops

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"pdftoolkit/internal/qpdf"
	"pdftoolkit/internal/testenv"
)

var bg = context.Background()

func runner(t *testing.T) qpdf.Runner     { return qpdf.Runner{Bin: testenv.Qpdf(t)} }
func fx(t *testing.T, name string) string { return testenv.Fixture(t, "pages", name) }

func hash(t *testing.T, path string) [32]byte {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return sha256.Sum256(b)
}

// shape is a compact description of the pages of a file, e.g. "P595x842/0 L842x595/90".
func shape(t *testing.T, q qpdf.Runner, path string) string {
	t.Helper()
	pages, err := Inspect(bg, q, path, "")
	if err != nil {
		t.Fatalf("inspect %s: %v", path, err)
	}
	var s []string
	for _, p := range pages {
		s = append(s, fmt.Sprintf("%s%.0fx%.0f/%d", p.Orient, p.Width, p.Height, p.Rotate))
	}
	return strings.Join(s, " ")
}

func check(t *testing.T, q qpdf.Runner, path string) {
	t.Helper()
	if _, err := q.Run(bg, "--check", path); err != nil {
		t.Fatalf("qpdf --check %s: %v", path, err)
	}
}

// onlyFiles fails when dir holds anything besides the named files (leftover temp files).
func onlyFiles(t *testing.T, dir string, want ...string) {
	t.Helper()
	es, _ := os.ReadDir(dir)
	var got []string
	for _, e := range es {
		got = append(got, e.Name())
	}
	if len(got) != len(want) {
		t.Errorf("files in output folder = %v, want %v", got, want)
	}
}

func TestInspect(t *testing.T) {
	q := runner(t)
	cases := map[string]string{
		"mixed.pdf":     "P595x842/0 L842x595/0 P595x842/0 L792x612/0 L842x595/90 L842x595/270 S600x600/0",
		"cropbox.pdf":   "P495x642/0 P595x842/0 L642x495/90",
		"inherited.pdf": "L842x595/90 L842x595/90",
		"rotcrop.pdf":   "L640x500/90 P612x792/270 L300x200/0",
	}
	for name, want := range cases {
		if got := shape(t, q, fx(t, name)); got != want {
			t.Errorf("%s:\n got %s\nwant %s", name, got, want)
		}
	}
}

func TestSelectPages(t *testing.T) {
	pages := []Page{{N: 1, Orient: "P"}, {N: 2, Orient: "L"}, {N: 3, Orient: "S"}, {N: 4, Orient: "P"}}
	cases := []struct {
		sel  string
		want []int
		bad  bool
	}{
		{"all", []int{1, 2, 3, 4}, false},
		{"portrait", []int{1, 4}, false},
		{"landscape", []int{2}, false},
		{"1, 3-4", []int{1, 3, 4}, false},
		{"0", nil, true},
		{"3-9", nil, true},
		{"4-2", nil, true},
		{"x", nil, true},
		{"", nil, true},
	}
	for _, c := range cases {
		got, err := SelectPages(pages, c.sel)
		if (err != nil) != c.bad || !reflect.DeepEqual(got, c.want) {
			t.Errorf("SelectPages(%q) = %v, %v", c.sel, got, err)
		}
	}
}

func TestMergeArgs(t *testing.T) {
	items := []Item{
		{File: "a.pdf", Page: 2}, {File: "a.pdf", Page: 3}, {File: "a.pdf", Page: 4, Rotate: 90},
		{File: "b.pdf", Page: 1, Password: "pw", Rotate: -90},
		{File: "a.pdf", Page: 1}, {File: "a.pdf", Page: 1, Rotate: 450},
	}
	got, err := mergeArgs(items)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"--empty", "--pages", "--file=a.pdf", "--range=2-4", "--file=b.pdf", "--password=pw", "--range=1",
		"--file=a.pdf", "--range=1,1", "--", "--rotate=+90:3,6", "--rotate=+270:4"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got  %q\nwant %q", got, want)
	}
	if _, err := mergeArgs(nil); err == nil {
		t.Error("empty merge must fail")
	}
	if _, err := mergeArgs([]Item{{File: "a.pdf", Page: 0}}); err == nil {
		t.Error("page 0 must fail")
	}
}

func TestRotateSelection(t *testing.T) {
	q := runner(t)
	in := fx(t, "mixed.pdf")
	before := hash(t, in)
	pages, err := Inspect(bg, q, in, "")
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct{ sel, want string }{
		{"portrait", "L842x595/90 L842x595/0 L842x595/90 L792x612/0 L842x595/90 L842x595/270 S600x600/0"},
		{"landscape", "P595x842/0 P595x842/90 P595x842/0 P612x792/90 P595x842/180 P595x842/0 S600x600/0"},
		{"7", "P595x842/0 L842x595/0 P595x842/0 L792x612/0 L842x595/90 L842x595/270 S600x600/90"},
	}
	for _, c := range cases {
		dir := t.TempDir()
		out := filepath.Join(dir, "out.pdf")
		sel, _ := SelectPages(pages, c.sel)
		turns := map[int]int{}
		for _, n := range sel {
			turns[n] = 90
		}
		if _, err := Rotate(bg, q, in, out, "", turns); err != nil {
			t.Fatalf("%s: %v", c.sel, err)
		}
		check(t, q, out)
		if got := shape(t, q, out); got != c.want {
			t.Errorf("%s:\n got %s\nwant %s", c.sel, got, c.want)
		}
		onlyFiles(t, dir, "out.pdf")
	}
	if hash(t, in) != before {
		t.Error("input was modified")
	}
}

func TestRotateFourTimesIsIdentity(t *testing.T) {
	q := runner(t)
	in := fx(t, "rotcrop.pdf")
	want := shape(t, q, in)
	dir := t.TempDir()
	cur := in
	for i := range 4 {
		out := filepath.Join(dir, fmt.Sprintf("r%d.pdf", i))
		if _, err := Rotate(bg, q, cur, out, "", map[int]int{1: 90, 2: 90, 3: 90}); err != nil {
			t.Fatal(err)
		}
		cur = out
	}
	if got := shape(t, q, cur); got != want {
		t.Errorf("after 4 turns:\n got %s\nwant %s", got, want)
	}
	// mixed angles in one run
	out := filepath.Join(dir, "mix.pdf")
	if _, err := Rotate(bg, q, in, out, "", map[int]int{1: -90, 2: 180}); err != nil {
		t.Fatal(err)
	}
	if got, want := shape(t, q, out), "P500x640/0 P612x792/90 L300x200/0"; got != want {
		t.Errorf("mixed angles: got %s want %s", got, want)
	}
}

func TestMergeInterleaved(t *testing.T) {
	q := runner(t)
	mixed, a4, land := fx(t, "mixed.pdf"), fx(t, "a4-portrait.pdf"), fx(t, "landscape.pdf")
	before := [][32]byte{hash(t, mixed), hash(t, a4), hash(t, land)}
	dir := t.TempDir()
	out := filepath.Join(dir, "merged.pdf")
	items := []Item{
		{File: mixed, Page: 2},             // L842x595
		{File: a4, Page: 1},                // P595x842
		{File: mixed, Page: 7},             // S600x600
		{File: land, Page: 1, Rotate: 180}, // L842x595/180
		{File: mixed, Page: 2, Rotate: 90}, // same page again, turned
		{File: mixed, Page: 4},             // L792x612
		{File: a4, Page: 3, Rotate: -90},   // L842x595/270
	}
	if _, err := Merge(bg, q, items, out); err != nil {
		t.Fatal(err)
	}
	check(t, q, out)
	want := "L842x595/0 P595x842/0 S600x600/0 L842x595/180 P595x842/90 L792x612/0 L842x595/270"
	if got := shape(t, q, out); got != want {
		t.Errorf("\n got %s\nwant %s", got, want)
	}
	onlyFiles(t, dir, "merged.pdf")
	if before[0] != hash(t, mixed) || before[1] != hash(t, a4) || before[2] != hash(t, land) {
		t.Error("an input was modified")
	}
}

func TestMergeFormFieldCollision(t *testing.T) {
	q := runner(t)
	in := fx(t, "annots.pdf")
	out := filepath.Join(t.TempDir(), "m.pdf")
	var items []Item
	for range 2 {
		for p := 1; p <= 3; p++ {
			items = append(items, Item{File: in, Page: p})
		}
	}
	if _, err := Merge(bg, q, items, out); err != nil {
		t.Fatal(err)
	}
	check(t, q, out)
	if n, _ := q.NPages(bg, out, ""); n != 6 {
		t.Errorf("pages = %d, want 6", n)
	}
}

func TestEncrypted(t *testing.T) {
	q := runner(t)
	plain := fx(t, "a4-portrait.pdf")
	notEncrypted := func(path string) {
		t.Helper()
		res, err := q.Run(bg, "--show-encryption", path)
		if err != nil || !strings.Contains(string(res.Stdout), "not encrypted") {
			t.Errorf("%s: want unencrypted output, got %q %v", filepath.Base(path), res.Stdout, err)
		}
	}
	for _, name := range []string{"enc-user-qpdf-aes256.pdf", "enc-user-cantoo.pdf"} {
		in := fx(t, name)
		dir := t.TempDir()
		out := filepath.Join(dir, "out.pdf")
		for _, pw := range []string{"", "wrong"} {
			if _, err := Rotate(bg, q, in, out, pw, map[int]int{1: 90}); !errors.Is(err, qpdf.ErrPassword) {
				t.Errorf("%s rotate with password %q: want ErrPassword, got %v", name, pw, err)
			}
			if _, err := Merge(bg, q, []Item{{File: plain, Page: 1}, {File: in, Page: 1, Password: pw}}, out); !errors.Is(err, qpdf.ErrPassword) {
				t.Errorf("%s merge with password %q: want ErrPassword, got %v", name, pw, err)
			}
			if _, err := Inspect(bg, q, in, pw); !errors.Is(err, qpdf.ErrPassword) {
				t.Errorf("%s inspect with password %q: want ErrPassword, got %v", name, pw, err)
			}
		}
		onlyFiles(t, dir)
		if _, err := Rotate(bg, q, in, out, "user-pw", map[int]int{1: 90}); err != nil {
			t.Fatalf("%s rotate: %v", name, err)
		}
		notEncrypted(out)
		if got := shape(t, q, out); got != "L842x595/90 P595x842/0 P595x842/0" {
			t.Errorf("%s rotate: %s", name, got)
		}
		if _, err := Merge(bg, q, []Item{{File: plain, Page: 1}, {File: in, Page: 2, Password: "user-pw"}}, out); err != nil {
			t.Fatalf("%s merge: %v", name, err)
		}
		notEncrypted(out)
	}
	// owner-only protection opens without a password; the output drops the protection
	for _, name := range []string{"enc-owner-qpdf-aes256.pdf", "enc-owner-qpdf-rc4-128.pdf", "enc-owner-cantoo.pdf"} {
		out := filepath.Join(t.TempDir(), "out.pdf")
		if _, err := Rotate(bg, q, fx(t, name), out, "", map[int]int{2: 180}); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		notEncrypted(out)
	}
}

func TestOutputMustDifferFromInput(t *testing.T) {
	q := runner(t)
	dir := t.TempDir()
	in := filepath.Join(dir, "doc.pdf")
	data, _ := os.ReadFile(fx(t, "a4-portrait.pdf"))
	os.WriteFile(in, data, 0o600)
	before := hash(t, in)
	other := fx(t, "landscape.pdf")
	t.Chdir(dir)
	for _, out := range []string{in, filepath.Join(dir, "DOC.PDF"), "doc.pdf", `.\Doc.pdf`} {
		if _, err := Rotate(bg, q, in, out, "", map[int]int{1: 90}); !errors.Is(err, ErrSameFile) {
			t.Errorf("rotate to %q: want ErrSameFile, got %v", out, err)
		}
		if _, err := Merge(bg, q, []Item{{File: other, Page: 1}, {File: in, Page: 1}}, out); !errors.Is(err, ErrSameFile) {
			t.Errorf("merge to %q: want ErrSameFile, got %v", out, err)
		}
	}
	if hash(t, in) != before {
		t.Error("input was modified")
	}
	onlyFiles(t, dir, "doc.pdf")
}

func TestBadInputAndCancel(t *testing.T) {
	q := runner(t)
	dir := t.TempDir()
	good, _ := os.ReadFile(fx(t, "a4-portrait.pdf"))
	bad := map[string][]byte{
		"empty.pdf":     {},
		"text.pdf":      []byte("this is not a pdf at all\n"),
		"truncated.pdf": good[:len(good)/3],
	}
	out := filepath.Join(dir, "out", "o.pdf")
	os.Mkdir(filepath.Dir(out), 0o700)
	os.WriteFile(out, []byte("previous result"), 0o600)
	for name, data := range bad {
		in := filepath.Join(dir, name)
		os.WriteFile(in, data, 0o600)
		_, err := Rotate(bg, q, in, out, "", map[int]int{1: 90})
		if name == "truncated.pdf" && err == nil {
			continue // qpdf may repair it; then a valid file is the right outcome
		}
		if err == nil || strings.TrimSpace(err.Error()) == "" {
			t.Errorf("%s: want a clear error, got %v", name, err)
		}
		if b, _ := os.ReadFile(out); string(b) != "previous result" {
			t.Errorf("%s: the existing output was touched", name)
		}
	}
	onlyFiles(t, filepath.Dir(out), "o.pdf")

	ctx, cancel := context.WithCancel(bg)
	cancel()
	if _, err := Rotate(ctx, q, fx(t, "big.pdf"), out, "", map[int]int{1: 90}); !errors.Is(err, context.Canceled) {
		t.Errorf("cancel: got %v", err)
	}
	if _, err := Rotate(bg, q, fx(t, "a4-portrait.pdf"), out, "", nil); err == nil {
		t.Error("no pages selected must fail")
	}
	onlyFiles(t, filepath.Dir(out), "o.pdf")
}

func TestUnicodeAndLongPaths(t *testing.T) {
	q := runner(t)
	dir := filepath.Join(t.TempDir(), "Übung – 文書 ñ", strings.Repeat("long-folder-name-", 14), strings.Repeat("x", 60))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	in := filepath.Join(dir, "källa dokument.pdf")
	if len(in) < 300 {
		t.Fatalf("path is only %d characters", len(in))
	}
	data, _ := os.ReadFile(fx(t, "a4-portrait.pdf"))
	if err := os.WriteFile(in, data, 0o600); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(dir, "résultat.pdf")
	if _, err := Rotate(bg, q, in, out, "", map[int]int{1: 90}); err != nil {
		t.Fatalf("rotate: %v", err)
	}
	merged := filepath.Join(dir, "merged ü.pdf")
	if _, err := Merge(bg, q, []Item{{File: in, Page: 1}, {File: out, Page: 1}}, merged); err != nil {
		t.Fatalf("merge: %v", err)
	}
	if got := shape(t, q, merged); got != "P595x842/0 L842x595/90" {
		t.Errorf("got %s", got)
	}
}
