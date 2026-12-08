// End-to-end smoke test against the REAL app (Go + WebView2), driven with Playwright over CDP.
// No browser download: playwright-core only attaches to the app's own WebView2.
//
//   node e2e/smoke.mjs [<dev-build.exe> [<fixture-dir>]]   (defaults: ../build/bin/pdftoolkit-dev.exe, ../testdata/fixtures)
//
// Requires the dev build (wails build -tags pdftk_dev): only it honours PDFTK_WEBVIEW2_ARGS / PDFTK_DEV_*.
// qpdf: PDFTK_QPDF, else <repo root>/qpdf/qpdf.exe (scripts/fetch-qpdf.ps1).
// Files are injected with PDFTK_DEV_FILES (the native dialog cannot be driven by CDP);
// a real OS-level drop is simulated with CDP Input.dispatchDragEvent.
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright-core";

const exe = resolve(process.argv[2] ?? "../build/bin/pdftoolkit-dev.exe");
const fx = resolve(process.argv[3] ?? process.env.PDFTK_FIXTURES ?? "../testdata/fixtures");
const port = 9333 + Math.floor(Math.random() * 500);
// throw-away WebView2 profile inside the project (git-ignored), removed again in `finally`
const profileRoot = join(dirname(fileURLToPath(import.meta.url)), ".profile");
mkdirSync(profileRoot, { recursive: true });
const profile = mkdtempSync(join(profileRoot, "p-"));
const big = join(fx, "pages", "big.pdf");
const small = join(fx, "pages", "a4-portrait.pdf");

const app = spawn(exe, [], {
  env: {
    ...process.env,
    PDFTK_WEBVIEW2_ARGS: `--remote-debugging-port=${port}`,
    PDFTK_USERDATA: profile,
    PDFTK_DEV_FILES: big,
  },
  stdio: "ignore",
});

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
  await page.waitForSelector("#files li");

  // 1. injected file went through Go (qpdf --show-npages) and is listed with its page count
  assert.match(await page.textContent("#files li"), /big\.pdf - 200 pages/);
  console.log("ok  file listed:", await page.textContent("#files li"));

  // 2. click a tab and read text
  assert.equal(await page.textContent("#title"), "Merge PDF");
  await page.click('[data-tab="compress"]');
  assert.equal(await page.textContent("#title"), "Compress PDF");
  console.log("ok  tab click -> title:", await page.textContent("#title"));

  // 3. lazy thumbnails rendered by pdf.js inside WebView2
  await page.waitForFunction(() => document.querySelectorAll("#grid img").length >= 12, null, { timeout: 30000 });
  const total = await page.locator("#grid .thumb").count();
  const done = await page.locator("#grid img").count();
  assert.equal(total, 200);
  assert.ok(done < 200, "thumbnails must be lazy");
  console.log(`ok  thumbnails: ${done} rendered of ${total} placeholders (lazy)`);

  // 4. OS-level file drop -> Wails OnFileDrop -> real path in Go
  const cdp = await page.context().newCDPSession(page);
  const box = await page.locator("#drop").boundingBox();
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  const data = { items: [], files: [small], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"]) {
    await cdp.send("Input.dispatchDragEvent", { type, x, y, data });
  }
  try {
    await page.waitForFunction(() => document.querySelectorAll("#files li").length >= 2, null, { timeout: 8000 });
    const li = page.locator("#files li").nth(1);
    const path = await li.getAttribute("data-path");
    assert.equal(resolve(path), small);
    console.log("ok  drop delivered real path:", path, "|", await li.textContent());
  } catch (e) {
    console.log("FAIL drop via CDP Input.dispatchDragEvent:", e.message.split("\n")[0]);
    process.exitCode = 1;
  }
  // 5. hardening probe: can script leave the app origin? (a local server stands in for "remote")
  const srv = createServer((_q, r) => r.end("<title>FOREIGN</title>foreign page")).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const foreign = `http://127.0.0.1:${srv.address().port}/`;
  // dropping a URL (e.g. a link dragged from a browser) must not navigate the app
  const urlDrop = { items: [{ mimeType: "text/uri-list", data: foreign }, { mimeType: "text/plain", data: foreign }], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, x, y, data: urlDrop });
  await page.waitForTimeout(1000);
  assert.ok(page.url().startsWith("http://wails.localhost/"), "URL drop navigated the app: " + page.url());
  console.log("ok  dropping a URL does not navigate:", page.url());
  const fetched = await page.evaluate((u) => fetch(u, { mode: "no-cors" }).then(() => "allowed", () => "blocked"), foreign);
  console.log("info fetch() to a foreign origin:", fetched, "(CSP connect-src 'self')");
  const pagesBefore = browser.contexts()[0].pages().length;
  await page.evaluate((u) => void window.open(u), foreign);
  await page.waitForTimeout(1500);
  console.log("info window.open(foreign): extra pages =", browser.contexts()[0].pages().length - pagesBefore);
  await page.evaluate((u) => void (location.href = u), foreign).catch(() => {});
  await page.waitForTimeout(1500);
  console.log("info location.href = foreign ->", page.url(), "| title:", await page.title().catch(() => "?"));
  srv.close();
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
