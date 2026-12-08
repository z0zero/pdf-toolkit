package main

import (
	"context"
	"embed"
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

//go:embed all:frontend/dist
var assets embed.FS

// userDataDir is the WebView2 profile (caches, prefs). Kept in %LOCALAPPDATA%: not in
// the roaming profile (Wails default is %APPDATA%\pdftoolkit.exe) and not in the app folder.
func userDataDir() string {
	if p := devEnv("PDFTK_USERDATA"); p != "" { // dev builds only
		return p
	}
	base, err := os.UserCacheDir() // %LOCALAPPDATA%
	if err != nil {
		base = os.TempDir()
	}
	// Dev builds use their own profile: a second instance with DIFFERENT browser arguments on the
	// same profile fails to create its WebView2 and exits (measured, see report).
	return filepath.Join(base, "PDFToolkit"+profileSuffix, "WebView2")
}

func main() {
	app := NewApp()
	dev := &Dev{app: app}

	err := wails.Run(&options.App{
		Title:     "PDF Toolkit",
		Width:     1280,
		Height:    900,
		MinWidth:  800,
		MinHeight: 600,
		AssetServer: &assetserver.Options{
			Assets:  assets,
			Handler: app, // GET /pdf/<id>
		},
		BackgroundColour: &options.RGBA{R: 24, G: 26, B: 31, A: 1},
		OnStartup: func(ctx context.Context) {
			devMark("go-startup")
			dev.ctx = ctx
			app.startup(ctx)
		},
		OnDomReady: func(ctx context.Context) { devMark("dom-ready") },
		DragAndDrop: &options.DragAndDrop{
			EnableFileDrop:     true,
			DisableWebViewDrop: false, // must stay false: true also blocks Wails' own file drop (see report)
		},
		EnableDefaultContextMenu: false,
		Windows: &windows.Options{
			WebviewUserDataPath:  userDataDir(),
			IsZoomControlEnabled: false,
			DisablePinchZoom:     true,
		},
		Bind: []interface{}{app, dev},
	})
	if err != nil {
		println("Error:", err.Error())
		os.Exit(1)
	}
}
