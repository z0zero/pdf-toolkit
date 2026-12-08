// Proves the NATIVE multi-select open dialog end to end without a human:
// CDP clicks "Choose files...", then plain Win32 messages from PowerShell (WM_SETTEXT + IDOK; no focus/keyboard needed)
// fills the dialog's file-name box with two quoted paths and invokes "Open".
//
//   node e2e/dialog.mjs   (dev build: wails build -tags pdftk_dev -o pdftoolkit-dev.exe)
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { fx, launch } from "./harness.mjs";

const files = ["a4-portrait.pdf", "landscape.pdf"].map((f) => fx("pages", f));
const app = await launch();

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

try {
  const { page } = app;
  await page.click("#panel .drop button"); // returns at once; the Go binding blocks on the modal dialog
  console.log(execFileSync("powershell", ["-NoProfile", "-Command", ps], { encoding: "utf8" }).trim());
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 4, null, { timeout: 15000 });
  assert.deepEqual(await page.locator("#panel .chip").allTextContents(), ["a4-portrait.pdf · 3 pages✕", "landscape.pdf · 1 page✕"]);
  console.log("ok  native multi-select dialog delivered both files to the grid");
} finally {
  await app.close();
}
