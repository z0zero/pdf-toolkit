//go:build windows && pdftk_dev

package edge

import "os"

// Dev/e2e builds only (-tags pdftk_dev):
//
//	PDFTK_WEBVIEW2_ARGS     appended, e.g. --remote-debugging-port=9333
//	PDFTK_WEBVIEW2_NOFIXED  if set, the fixed production switches are left out (A/B measurements)
func pdftkExtraArgs() string {
	a := pdftkFixedArgs
	if os.Getenv("PDFTK_WEBVIEW2_NOFIXED") != "" {
		a = ""
	}
	return a + " " + os.Getenv("PDFTK_WEBVIEW2_ARGS")
}
