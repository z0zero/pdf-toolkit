// Proves the NATIVE multi-select open dialog end to end without a human: CDP clicks
// "Choose files...", then e2e/filedialog.ps1 fills the dialog's file-name box with two quoted
// paths and presses "Open".
//
//   node e2e/dialog.mjs   (dev build: wails build -tags pdftk_dev -o pdftoolkit-dev.exe)
import assert from "node:assert/strict";
import { fileDialog, fx, launch } from "./harness.mjs";

const files = ["a4-portrait.pdf", "landscape.pdf"].map((f) => fx("pages", f));
const app = await launch();
try {
  const { page } = app;
  await page.click("#panel .drop button"); // returns at once; the Go binding blocks on the modal dialog
  console.log(fileDialog(app.pid, "Select PDF files", files.map((f) => `"${f}"`).join(" ")));
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 4, null, { timeout: 15000 });
  assert.deepEqual(await page.locator("#panel .chip").allTextContents(), ["a4-portrait.pdf · 3 pages✕", "landscape.pdf · 1 page✕"]);
  console.log("ok  native multi-select dialog delivered both files to the grid");
} finally {
  await app.close();
}
