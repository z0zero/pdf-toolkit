// bench: spawns the app N times, measures spawn -> first visible top-level window
// (polling EnumWindows/IsWindowVisible every ~1 ms) and reads the app's own JSON report
// (PDFTK_DEV_REPORT) for the in-app marks. Prints one JSON line per run + a summary.
//
//	bench -exe <app.exe> -n 7 -out <report.json> [-fresh-userdata <dir>] [-timeout 120] KEY=VALUE...
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var (
	user32              = syscall.NewLazyDLL("user32.dll")
	procEnumWindows     = user32.NewProc("EnumWindows")
	procGetWindowThread = user32.NewProc("GetWindowThreadProcessId")
	procIsWindowVisible = user32.NewProc("IsWindowVisible")
)

var (
	wantPid  uint32
	foundWin bool
	enumCb   = syscall.NewCallback(func(hwnd, _ uintptr) uintptr {
		var p uint32
		procGetWindowThread.Call(hwnd, uintptr(unsafe.Pointer(&p)))
		if p == wantPid {
			if v, _, _ := procIsWindowVisible.Call(hwnd); v != 0 {
				foundWin = true
				return 0
			}
		}
		return 1
	})
)

func visibleWindowOf(pid uint32) bool {
	wantPid, foundWin = pid, false
	procEnumWindows.Call(enumCb, 0)
	return foundWin
}

func main() {
	exe := flag.String("exe", "", "app exe")
	n := flag.Int("n", 7, "runs")
	out := flag.String("out", "", "report file the app writes (PDFTK_DEV_REPORT)")
	fresh := flag.String("fresh-userdata", "", "if set: use a new empty WebView2 user data dir under this dir for every run")
	timeout := flag.Int("timeout", 120, "seconds per run")
	noreport := flag.Bool("noreport", false, "production exe: only measure spawn -> window visible, then close the app")
	flag.Parse()
	extraEnv := flag.Args()

	series := map[string][]float64{}
	add := func(k string, v float64) { series[k] = append(series[k], v) }

	for i := 0; i < *n; i++ {
		os.Remove(*out)
		cmd := exec.Command(*exe)
		cmd.Env = append(os.Environ(), "PDFTK_DEV_REPORT="+*out)
		cmd.Env = append(cmd.Env, extraEnv...)
		if *fresh != "" {
			cmd.Env = append(cmd.Env, "PDFTK_USERDATA="+filepath.Join(*fresh, fmt.Sprintf("u%d_%d", time.Now().UnixNano(), i)))
		}
		t0 := time.Now()
		if err := cmd.Start(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		pid := uint32(cmd.Process.Pid)
		var visibleMs float64
		var rec map[string]any
		deadline := t0.Add(time.Duration(*timeout) * time.Second)
		for time.Now().Before(deadline) {
			if visibleMs == 0 && visibleWindowOf(pid) {
				visibleMs = float64(time.Since(t0).Microseconds()) / 1000
			}
			if visibleMs != 0 && *noreport {
				time.Sleep(1500 * time.Millisecond)
				exec.Command("taskkill", "/F", "/T", "/PID", fmt.Sprint(pid)).Run()
				break
			}
			if visibleMs != 0 {
				if b, err := os.ReadFile(*out); err == nil && json.Unmarshal(b, &rec) == nil {
					break
				}
				time.Sleep(5 * time.Millisecond)
			} else {
				time.Sleep(time.Millisecond)
			}
		}
		done := make(chan struct{})
		go func() { cmd.Wait(); close(done) }()
		select {
		case <-done:
		case <-time.After(time.Duration(*timeout) * time.Second):
			exec.Command("taskkill", "/F", "/T", "/PID", fmt.Sprint(pid)).Run()
		}
		if *noreport {
			fmt.Printf("{\"run\":%d,\"windowVisibleMs\":%.1f}\n", i, visibleMs)
			add("windowVisibleMs", visibleMs)
			time.Sleep(1500 * time.Millisecond)
			continue
		}
		if rec == nil {
			fmt.Printf("{\"run\":%d,\"error\":\"no report\",\"windowVisibleMs\":%.1f}\n", i, visibleMs)
			continue
		}
		line := map[string]any{"run": i, "windowVisibleMs": visibleMs}
		add("windowVisibleMs", visibleMs)
		// offset between harness t0 and kernel process-creation time
		off := float64(int64(rec["processCreateUnixMicro"].(float64))-t0.UnixMicro()) / 1000
		line["createOffsetMs"] = off
		line["goMainMs"] = rec["goMainMs"].(float64) + off
		add("goMainMs", rec["goMainMs"].(float64)+off)
		for k, v := range rec["marksMsSinceProcessCreate"].(map[string]any) {
			line[k+"Ms"] = v.(float64) + off
			add(k+"Ms", v.(float64)+off)
		}
		if d, ok := rec["data"].(map[string]any); ok {
			for k, v := range d {
				if f, ok := v.(float64); ok {
					line["data."+k] = f
					add("data."+k, f)
				}
			}
			if gm, ok := d["goMem"].(map[string]any); ok {
				for k, v := range gm {
					add("goMem."+k, v.(float64))
				}
			}
			for _, k := range []string{"cspViolations", "foreignRequests"} {
				if a, ok := d[k].([]any); ok && len(a) > 0 {
					line[k] = a
				}
			}
		}
		b, _ := json.Marshal(line)
		fmt.Println(string(b))
		time.Sleep(700 * time.Millisecond) // let the WebView2 children exit
	}

	keys := make([]string, 0, len(series))
	for k := range series {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	fmt.Println("SUMMARY (n, median, min, max) " + strings.Join(extraEnv, " "))
	for _, k := range keys {
		v := append([]float64(nil), series[k]...)
		sort.Float64s(v)
		med := v[len(v)/2]
		if len(v)%2 == 0 {
			med = (v[len(v)/2-1] + v[len(v)/2]) / 2
		}
		fmt.Printf("  %-26s n=%d  median=%.1f  min=%.1f  max=%.1f\n", k, len(v), med, v[0], v[len(v)-1])
	}
}
