package compress

import (
	"os/exec"
	"syscall"
	"unsafe"
)

// hideWindow stops a console window flashing when the GUI app spawns qpdf.
func hideWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
}

var procMemInfo = syscall.NewLazyDLL("psapi.dll").NewProc("GetProcessMemoryInfo")

// PeakMB returns the peak working set of a process in MB.
func PeakMB(h syscall.Handle) float64 {
	var c struct { // PROCESS_MEMORY_COUNTERS
		cb, pageFaults                                         uint32
		peakWS, ws, qpp, qp, qpnp, qnp, pagefile, peakPagefile uintptr
	}
	c.cb = uint32(unsafe.Sizeof(c))
	procMemInfo.Call(uintptr(h), uintptr(unsafe.Pointer(&c)), uintptr(c.cb))
	return float64(c.peakWS) / (1 << 20)
}

// trackPeak is for measurement only. The returned func reports the child's peak working set after Wait.
func trackPeak(cmd *exec.Cmd) func() float64 {
	h, err := syscall.OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, uint32(cmd.Process.Pid))
	if err != nil {
		return func() float64 { return 0 }
	}
	return func() float64 { defer syscall.CloseHandle(h); return PeakMB(h) }
}
