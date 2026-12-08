package compress

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

// jsonObj is one entry of qpdf JSON v2: either {"value": ...} or {"stream": {"datafile", "dict"}}.
type jsonObj struct {
	Value  any         `json:"value,omitempty"`
	Stream *jsonStream `json:"stream,omitempty"`
}

type jsonStream struct {
	Datafile string         `json:"datafile"`
	Dict     map[string]any `json:"dict"`
}

// document is the parsed qpdf JSON. Keys are "obj:N G R" and "trailer".
// In qpdf JSON a name is "/Name", a reference is "N G R", a string is "u:..." or "b:...".
type document struct {
	objects map[string]jsonObj
}

var refRe = regexp.MustCompile(`^\d+ \d+ R$`)

// key returns the object key if v is an indirect reference such as "12 0 R".
func key(v any) (string, bool) {
	s, ok := v.(string)
	if ok && refRe.MatchString(s) {
		return "obj:" + s, true
	}
	return "", false
}

// resolve follows references to a direct value. A stream resolves to its dictionary.
func (d *document) resolve(v any) any {
	for range 16 {
		k, ok := key(v)
		if !ok {
			return v
		}
		o := d.objects[k]
		if o.Stream != nil {
			return o.Stream.Dict
		}
		v = o.Value
	}
	return nil
}

func (d *document) dict(v any) map[string]any { m, _ := d.resolve(v).(map[string]any); return m }
func (d *document) num(v any) float64         { f, _ := d.resolve(v).(float64); return f }

// array returns v as a list; a single non-array value becomes a one-element list.
func (d *document) array(v any) []any {
	switch a := d.resolve(v).(type) {
	case []any:
		return a
	case nil:
		return nil
	default:
		return []any{v} // keep v itself: it may be a reference to a stream
	}
}

// maskTargets lists the images used as /SMask or /Mask of another image.
func (d *document) maskTargets() map[string]bool {
	m := map[string]bool{}
	for _, o := range d.objects {
		if o.Stream == nil {
			continue
		}
		for _, n := range []string{"/SMask", "/Mask"} {
			if k, ok := key(o.Stream.Dict[n]); ok {
				m[k] = true
			}
		}
	}
	return m
}

type qpdf struct {
	exe, password string
	st            *Stats
}

// run executes qpdf. Exit code 3 (succeeded with warnings) counts as success.
func (q *qpdf) run(ctx context.Context, args ...string) error {
	if q.password != "" {
		args = append([]string{"--password=" + q.password}, args...)
	}
	cmd := exec.CommandContext(ctx, q.exe, args...)
	hideWindow(cmd)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return err
	}
	peak := trackPeak(cmd)
	err := cmd.Wait()
	q.st.QpdfPeakMB = max(q.st.QpdfPeakMB, peak())
	var ee *exec.ExitError
	if errors.As(err, &ee) && ee.ExitCode() == 3 {
		return nil
	}
	if err != nil {
		return fmt.Errorf("qpdf: %w: %s", err, firstLine(stderr.String()))
	}
	return nil
}

// dump writes the whole file as JSON v2, with raw (still encoded) stream data as files in dir.
func (q *qpdf) dump(ctx context.Context, in, dir string) (*document, error) {
	jf := filepath.Join(dir, "doc.json")
	err := q.run(ctx, in, "--json-output", "--json-stream-data=file", "--decode-level=none",
		"--json-stream-prefix="+filepath.ToSlash(filepath.Join(dir, "s")), jf)
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(jf)
	if err != nil {
		return nil, err
	}
	var top struct {
		Qpdf []json.RawMessage `json:"qpdf"`
	}
	if err := json.Unmarshal(raw, &top); err != nil || len(top.Qpdf) != 2 {
		return nil, fmt.Errorf("unexpected qpdf JSON: %v", err)
	}
	doc := &document{}
	return doc, json.Unmarshal(top.Qpdf[1], &doc.objects)
}

// writeUpdate writes a qpdf JSON v2 file that holds only the replaced objects.
func writeUpdate(path string, objs map[string]jsonObj) error {
	b, err := json.Marshal(map[string]any{"qpdf": []any{map[string]any{"jsonversion": 2}, objs}})
	if err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o600)
}

func firstLine(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexAny(s, "\r\n"); i >= 0 {
		return s[:i]
	}
	return s
}
