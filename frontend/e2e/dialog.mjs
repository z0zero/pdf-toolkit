// Proves the NATIVE multi-select open dialog end to end without a human:
// CDP clicks "Add PDFs...", then plain Win32 messages from PowerShell (WM_SETTEXT + IDOK; no focus/keyboard needed)
// fills the dialog's file-name box with two quoted paths and invokes "Open".
//
//   node e2e/dialog.mjs <dev-build.exe> [<fixture-dir>]   (dev build: wails build -tags pdftk_dev)
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const exe = resolve(process.argv[2]);
const fx = resolve(process.argv[3] ?? process.env.PDFTK_FIXTURES ?? "../testdata/fixtures");
const port = 9333 + Math.floor(Math.random() * 500);
// throw-away WebView2 profile inside the project (git-ignored), removed again in `finally`
const profileRoot = join(dirname(fileURLToPath(import.meta.url)), ".profile");
mkdirSync(profileRoot, { recursive: true });
const profile = mkdtempSync(join(profileRoot, "p-"));
const files = ["a4-portrait.pdf", "landscape.pdf"].map((f) => join(fx, "pages", f));

const app = spawn(exe, [], {
  env: {
    ...process.env,
    PDFTK_WEBVIEW2_ARGS: `--remote-debugging-port=${port}`,
    PDFTK_USERDATA: profile,
  },
  stdio: "ignore",
});

const ps = `
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  public static IntPtr Dialog(uint pid, string title) {
    IntPtr r = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); var s = new StringBuilder(256); GetWindowText(h, s, 256);
      if (p == pid && s.ToString() == title && Cls(h) == "#32770") { r = h; return false; } return true; }, IntPtr.Zero);
    return r;
  }
  public static IntPtr FileNameEdit(IntPtr dlg) {
    IntPtr r = IntPtr.Zero;
    EnumChildWindows(dlg, (h, l) => { if (Cls(h) == "Edit" && Cls(GetParent(GetParent(h))) == "ComboBoxEx32") { r = h; return false; } return true; }, IntPtr.Zero);
    return r;
  }
}
"@
$dlg = [IntPtr]::Zero; $edit = [IntPtr]::Zero
for ($i = 0; $i -lt 100 -and $edit -eq [IntPtr]::Zero; $i++) {
  $dlg = [W]::Dialog(${app.pid}, 'Select PDF files')
  if ($dlg -ne [IntPtr]::Zero) { $edit = [W]::FileNameEdit($dlg) }
  if ($edit -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 200 }
}
if ($edit -eq [IntPtr]::Zero) { "NO DIALOG/EDIT dlg=$dlg"; exit 2 }
"native dialog found: hwnd=$dlg (class #32770, title 'Select PDF files')"
Start-Sleep -Milliseconds 500
[void][W]::SendMessage($edit, 0x000C, [IntPtr]::Zero, '${files.map((f) => `"${f}"`).join(" ")}')  # WM_SETTEXT
[void][W]::PostMessage($dlg, 0x0111, [IntPtr]1, [IntPtr]::Zero)                                   # WM_COMMAND IDOK
'file names set, Open pressed'
`;

let browser;
try {
  for (let i = 0; ; i++) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      break;
    } catch (e) {
      if (i > 150) throw e;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  const page = browser.contexts()[0].pages()[0];
  await page.waitForFunction(() => document.querySelector("#status")?.textContent === "ready");
  await page.click("#open"); // returns at once; the Go binding blocks on the modal dialog
  console.log(execFileSync("powershell", ["-NoProfile", "-Command", ps], { encoding: "utf8" }).trim());
  await page.waitForFunction(() => document.querySelectorAll("#files li").length >= 2, null, { timeout: 15000 });
  const got = await page.locator("#files li").evaluateAll((els) => els.map((e) => e.dataset.path));
  assert.deepEqual(got.map((p) => resolve(p)).sort(), files.slice().sort());
  console.log("ok  native multi-select dialog returned real paths:", got);
} finally {
  await browser?.close().catch(() => {});
  try {
    execFileSync("taskkill", ["/F", "/T", "/PID", String(app.pid)], { stdio: "ignore" });
  } catch {}
  for (let i = 0; i < 40; i++) {
    try {
      rmSync(profile, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 250)); // WebView2 children still exiting
    }
  }
}
