//go:build windows

package edge

// PDFTK overlay patch. Fixed WebView2 (Chromium) switches for every build.
// Local-only app: no background networking (component updater, variations, etc.).
const pdftkFixedArgs = "--disable-background-networking --disable-component-update --disable-domain-reliability --no-pings --no-proxy-server"
