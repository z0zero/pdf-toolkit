# Answers a native file dialog (Open or Save) of process -ProcessId without a human: waits for the
# dialog titled -Title, puts -Text into its file-name box (WM_SETTEXT) and presses the default
# button (WM_COMMAND IDOK). Plain window messages: no focus or keyboard input is needed.
param(
  [Parameter(Mandatory)] [int]$ProcessId,
  [Parameter(Mandatory)] [string]$Title,
  [Parameter(Mandatory)] [string]$Text
)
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
    // Open dialog: Edit inside ComboBoxEx32; Save dialog: Edit inside a plain ComboBox.
    EnumChildWindows(dlg, (h, l) => { if (Cls(h) == "Edit") { string g = Cls(GetParent(GetParent(h))); string p = Cls(GetParent(h));
      if (g == "ComboBoxEx32" || p == "ComboBox") { r = h; return false; } } return true; }, IntPtr.Zero);
    return r;
  }
}
"@
$dlg = [IntPtr]::Zero; $edit = [IntPtr]::Zero
for ($i = 0; $i -lt 100 -and $edit -eq [IntPtr]::Zero; $i++) {
  $dlg = [W]::Dialog($ProcessId, $Title)
  if ($dlg -ne [IntPtr]::Zero) { $edit = [W]::FileNameEdit($dlg) }
  if ($edit -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 200 }
}
if ($edit -eq [IntPtr]::Zero) { "no dialog titled '$Title' (hwnd=$dlg)"; exit 2 }
Start-Sleep -Milliseconds 500
[void][W]::SendMessage($edit, 0x000C, [IntPtr]::Zero, $Text)      # WM_SETTEXT
[void][W]::PostMessage($dlg, 0x0111, [IntPtr]1, [IntPtr]::Zero)   # WM_COMMAND IDOK
"native dialog '$Title' answered (hwnd=$dlg)"
