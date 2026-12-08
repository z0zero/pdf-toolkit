package compress

import (
	"bytes"
	"compress/zlib"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"pdftoolkit/internal/pdfops"
	"pdftoolkit/internal/qpdf"
	"pdftoolkit/internal/testenv"
)

var bg = context.Background()

func runner(t *testing.T) qpdf.Runner { return qpdf.Runner{Bin: testenv.Qpdf(t)} }

func hash(t *testing.T, path string) [32]byte {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return sha256.Sum256(b)
}

func shape(t *testing.T, q qpdf.Runner, path string) string {
	t.Helper()
	pages, err := pdfops.Inspect(bg, q, path, "")
	if err != nil {
		t.Fatalf("inspect %s: %v", path, err)
	}
	return fmt.Sprint(pages)
}

// images returns the "WxH" of every image XObject in a file, sorted.
func images(t *testing.T, q qpdf.Runner, path string) []string {
	t.Helper()
	res, err := q.Run(bg, "--json=2", "--json-key=qpdf", "--json-stream-data=none", path)
	if err != nil {
		t.Fatal(err)
	}
	var top struct {
		Qpdf []json.RawMessage `json:"qpdf"`
	}
	var objs map[string]jsonObj
	if err := json.Unmarshal(res.Stdout, &top); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(top.Qpdf[1], &objs); err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, o := range objs {
		if o.Stream != nil && o.Stream.Dict["/Subtype"] == "/Image" {
			out = append(out, fmt.Sprintf("%vx%v", o.Stream.Dict["/Width"], o.Stream.Dict["/Height"]))
		}
	}
	sort.Strings(out)
	return out
}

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

func tempLeftovers(t *testing.T) int {
	t.Helper()
	m, _ := filepath.Glob(filepath.Join(os.TempDir(), "pdftk-*"))
	return len(m)
}

// Every fixture at every level: valid, same pages, same number of images, never larger.
func TestAllFixturesAllLevels(t *testing.T) {
	q := runner(t)
	names := []string{"text", "photos", "photos300", "png", "scan", "mixed", "optimized", "edge",
		"realphoto", "scanreal", "cases", "a_reuse", "b_rotcrop", "c_variants", "d_screenshot"}
	// upper bounds on out/in for the balanced level, from docs/research/04-validate-compress.md with head-room
	maxBalanced := map[string]float64{"text": 0.75, "photos": 0.10, "photos300": 0.60, "png": 0.35, "scan": 0.45,
		"mixed": 0.25, "realphoto": 0.25, "scanreal": 0.45}
	leftBefore := tempLeftovers(t)
	for _, name := range names {
		in := testenv.Fixture(t, "compress", name+".pdf")
		before := hash(t, in)
		wantShape, wantImages := shape(t, q, in), len(images(t, q, in))
		for _, lv := range []string{"light", "balanced", "strong"} {
			t.Run(name+"/"+lv, func(t *testing.T) {
				dir := t.TempDir()
				out := filepath.Join(dir, "out.pdf")
				st, err := Run(bg, q, in, out, Levels[lv], Options{})
				if err != nil {
					t.Fatal(err)
				}
				ratio := float64(st.OutSize) / float64(st.InSize)
				t.Logf("%s %.3f images %d re-encoded %d skipped %v", st.Mode, ratio, st.Images, st.Recompressed, st.Skipped)
				switch st.Mode {
				case "unchanged":
					onlyFiles(t, dir)
					if st.OutSize != st.InSize {
						t.Errorf("unchanged but OutSize %d != InSize %d", st.OutSize, st.InSize)
					}
				case "compressed":
					fi, err := os.Stat(out)
					if err != nil {
						t.Fatal(err)
					}
					if fi.Size() != st.OutSize || fi.Size() >= st.InSize {
						t.Errorf("out %d bytes (stats %d), in %d", fi.Size(), st.OutSize, st.InSize)
					}
					if _, err := q.Run(bg, "--check", out); err != nil {
						t.Errorf("--check: %v", err)
					}
					if got := shape(t, q, out); got != wantShape {
						t.Errorf("page geometry changed:\n got %s\nwant %s", got, wantShape)
					}
					if got := len(images(t, q, out)); got != wantImages {
						t.Errorf("image objects: got %d, want %d (shared images must stay shared)", got, wantImages)
					}
					onlyFiles(t, dir, "out.pdf")
				default:
					t.Errorf("unexpected mode %q", st.Mode)
				}
				if lim, ok := maxBalanced[name]; ok && lv == "balanced" && (st.Mode != "compressed" || ratio > lim) {
					t.Errorf("balanced: %s ratio %.3f, want compressed and <= %.2f", st.Mode, ratio, lim)
				}
				if name == "text" && st.Recompressed != 0 {
					t.Error("a text-only file must not have images re-encoded")
				}
			})
		}
		if hash(t, in) != before {
			t.Errorf("%s: input was modified", name)
		}
	}
	if n := tempLeftovers(t); n > leftBefore {
		t.Errorf("%d temp folders/files left behind", n-leftBefore)
	}
}

// Review bug B1: an image drawn small on the page but larger from an annotation appearance
// must keep enough pixels for the larger use.
func TestReusedImageKeepsLargerResolution(t *testing.T) {
	q := runner(t)
	in := testenv.Fixture(t, "compress", "a_reuse.pdf")
	out := filepath.Join(t.TempDir(), "out.pdf")
	if _, err := Run(bg, q, in, out, Levels["strong"], Options{}); err != nil {
		t.Fatal(err)
	}
	for _, dim := range images(t, q, out) {
		var w, h int
		fmt.Sscanf(dim, "%dx%d", &w, &h)
		if w < 400 || h < 400 {
			t.Errorf("image reduced to %s: it is drawn full-page from an appearance stream or pattern", dim)
		}
	}
}

func TestEncryptedInput(t *testing.T) {
	q := runner(t)
	in := testenv.Fixture(t, "pages", "enc-user-qpdf-aes256.pdf")
	dir := t.TempDir()
	out := filepath.Join(dir, "out.pdf")
	for _, pw := range []string{"", "wrong"} {
		if _, err := Run(bg, q, in, out, Levels["balanced"], Options{Password: pw}); !errors.Is(err, qpdf.ErrPassword) {
			t.Errorf("password %q: want ErrPassword, got %v", pw, err)
		}
	}
	onlyFiles(t, dir)
	st, err := Run(bg, q, in, out, Levels["balanced"], Options{Password: "user-pw"})
	if err != nil {
		t.Fatal(err)
	}
	if st.Mode == "compressed" {
		res, err := q.Run(bg, "--show-encryption", out)
		if err != nil || !strings.Contains(string(res.Stdout), "not encrypted") {
			t.Errorf("output must be unencrypted: %q %v", res.Stdout, err)
		}
	}
}

// Review bug B2: the output path naming the input in another spelling must be refused
// before anything is written.
func TestOutputMustDifferFromInput(t *testing.T) {
	q := runner(t)
	src := testenv.Fixture(t, "compress", "photos300.pdf")
	dir := t.TempDir()
	in := filepath.Join(dir, "doc.pdf")
	data, _ := os.ReadFile(src)
	os.WriteFile(in, data, 0o600)
	before := hash(t, in)
	t.Chdir(dir)
	for _, out := range []string{in, filepath.Join(dir, "DOC.PDF"), "doc.pdf", `.\Doc.pdf`} {
		if _, err := Run(bg, q, in, out, Levels["balanced"], Options{}); !errors.Is(err, ErrSameFile) {
			t.Errorf("out %q: want ErrSameFile, got %v", out, err)
		}
	}
	if hash(t, in) != before {
		t.Error("input was modified")
	}
	onlyFiles(t, dir, "doc.pdf")
}

// Review bug B4: a failed or cancelled run must not touch an existing output file.
func TestFailureAndCancelLeaveOutputAlone(t *testing.T) {
	q := runner(t)
	dir := t.TempDir()
	out := filepath.Join(dir, "out.pdf")
	os.WriteFile(out, []byte("previous result"), 0o600)
	bad := filepath.Join(t.TempDir(), "bad.pdf")
	for _, data := range [][]byte{{}, []byte("not a pdf\n")} {
		os.WriteFile(bad, data, 0o600)
		if _, err := Run(bg, q, bad, out, Levels["balanced"], Options{}); err == nil {
			t.Error("want an error for a non-PDF input")
		}
	}
	ctx, cancel := context.WithCancel(bg)
	calls := 0
	_, err := Run(ctx, q, testenv.Fixture(t, "compress", "scan.pdf"), out, Levels["balanced"], Options{
		Workers:  1,
		Progress: func(done, total int) { calls++; cancel() },
	})
	if !errors.Is(err, context.Canceled) || calls == 0 {
		t.Errorf("cancel: err %v after %d progress calls", err, calls)
	}
	if b, _ := os.ReadFile(out); string(b) != "previous result" {
		t.Error("the existing output was touched")
	}
	onlyFiles(t, dir, "out.pdf")
}

func TestProgressReachesTotal(t *testing.T) {
	q := runner(t)
	last, total := 0, 0
	_, err := Run(bg, q, testenv.Fixture(t, "compress", "photos.pdf"), filepath.Join(t.TempDir(), "o.pdf"), Levels["strong"],
		Options{Workers: 1, Progress: func(d, n int) { last, total = d, n }})
	if err != nil || total == 0 || last != total {
		t.Errorf("progress ended at %d/%d, err %v", last, total, err)
	}
}

// ---- pure functions ----

func TestUnfilterPNG(t *testing.T) {
	// 3 pixels per row, 1 byte per pixel, rows use filter types 0..4
	rows := [][]byte{
		{0, 10, 20, 30}, // None
		{1, 5, 5, 5},    // Sub: 5, 10, 15
		{2, 1, 1, 1},    // Up: 6, 11, 16
		{3, 10, 10, 10}, // Average: 10+(0+6)/2=13, 10+(13+11)/2=22, 10+(22+16)/2=29
		{4, 1, 1, 1},    // Paeth
	}
	got := unfilterPNG(bytes.Join(rows, nil), 3, 1, len(rows))
	want := []byte{10, 20, 30, 5, 10, 15, 6, 11, 16, 13, 22, 29, 14, 23, 30}
	if !bytes.Equal(got, want) {
		t.Errorf("got %v\nwant %v", got, want)
	}
}

func TestScalePlane(t *testing.T) {
	src := []byte{
		0, 100, 200, 200,
		100, 200, 200, 200,
		50, 50, 0, 0,
		50, 50, 0, 100,
	}
	if got, want := scalePlane(src, 4, 4, 4, 2, 2), []byte{100, 200, 50, 25}; !bytes.Equal(got, want) {
		t.Errorf("2x box average: got %v want %v", got, want)
	}
	flat := bytes.Repeat([]byte{77}, 7*5)
	for _, b := range scalePlane(flat, 7, 5, 7, 3, 2) {
		if b != 77 {
			t.Fatalf("a flat plane must stay flat, got %d", b)
		}
	}
}

func TestWalkContent(t *testing.T) {
	src := []byte("q 2 0 0 3 10 20 cm /Im#20A Do Q % comment /Skip Do\n(a string with \\) Do (nested) inside) Tj\n" +
		"BI /W 2 /H 2 ID \x00\x01 Do \x02 EI\n/Fm1 Do [1 2] TJ <</K /V>> BDC")
	var ops []string
	walkContent(src, func(op string, args []any) {
		s := op
		if op == "Do" && len(args) > 0 {
			s += fmt.Sprint(args[len(args)-1])
		}
		if op == "cm" {
			s += fmt.Sprint(args)
		}
		ops = append(ops, s)
	})
	got := strings.Join(ops, " ")
	for _, want := range []string{"cm[2 0 0 3 10 20]", "Do/Im A", "Do/Fm1"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in %q", want, got)
		}
	}
	if n := strings.Count(got, "Do"); n != 2 {
		t.Errorf("want exactly 2 Do operators (strings, comments and inline images skipped), got %d in %q", n, got)
	}
	if got := unescapeName("/Im#20A#2Fb"); got != "/Im A/b" {
		t.Errorf("unescapeName: %q", got)
	}
}

func TestPlacementDPI(t *testing.T) {
	near := func(a, b float64) bool { return math.Abs(a-b) < 0.1 }
	if d := (placement{w: 72, h: 72}).dpi(300, 300); !near(d, 300) {
		t.Errorf("1 inch square: %v", d)
	}
	if d := (placement{w: 144, h: 72}).dpi(300, 300); !near(d, 150) {
		t.Errorf("stretched image is judged by its coarser axis: %v", d)
	}
	if d := (placement{w: 595, h: 842, guess: true}).dpi(1754, 1240); !near(d, 150) {
		t.Errorf("full-page guess, landscape image on a portrait page: %v", d)
	}
	small := placement{w: 36, h: 36, alt: &placement{w: 595, h: 842, guess: true}}
	if d := small.dpi(1600, 1600); d > 200 {
		t.Errorf("the conservative bound must win: %v", d)
	}
}

func TestInflateToleratesDamagedTail(t *testing.T) {
	var b bytes.Buffer
	w := zlib.NewWriter(&b)
	w.Write(bytes.Repeat([]byte("abc"), 100))
	w.Close()
	cut := b.Bytes()[:b.Len()-4] // checksum gone
	if out, err := inflate(cut, 300); err != nil || len(out) != 300 {
		t.Errorf("want 300 bytes, got %d, %v", len(out), err)
	}
	if _, err := inflate(cut, 0); err == nil {
		t.Error("without an expected length a damaged stream is an error")
	}
}
