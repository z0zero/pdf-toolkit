// Shared end-to-end plumbing: start the REAL app (dev build) with a throw-away WebView2 profile,
// attach Playwright over CDP (no browser download), and read PDFs back with pdf.js for checks.
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const repo = resolve(here, "..", "..");
export const fixtures = resolve(process.env.PDFTK_FIXTURES ?? join(repo, "testdata", "fixtures"));
export const fx = (...p) => join(fixtures, ...p);
const defaultExe = join(repo, "build", "bin", "pdftoolkit-dev.exe");
const qpdf = process.env.PDFTK_QPDF ?? join(repo, "qpdf", "qpdf.exe");

/** Runs `qpdf --check`; returns "" when the file is clean, else qpdf's complaint. */
export function check(path) {
  try {
    execFileSync(qpdf, ["--check", path], { stdio: "pipe" });
    return "";
  } catch (e) {
    return String(e.stderr || e.stdout || e.message);
  }
}

// PDFTK_NETLOG=<dir>: every app instance writes a Chromium net-log there (tools/netlog-summary.mjs).
let netlogSeq = 0;
function netlog() {
  const dir = process.env.PDFTK_NETLOG;
  if (!dir) return "";
  mkdirSync(dir, { recursive: true });
  return ` --log-net-log="${join(dir, `run-${process.pid}-${++netlogSeq}.json`)}"`;
}

/** Answers a native Open / Save dialog of the app (see filedialog.ps1). Returns the script's output. */
export function fileDialog(pid, title, text) {
  return execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(here, "filedialog.ps1"),
    "-ProcessId", String(pid), "-Title", title, "-Text", text], { encoding: "utf8" }).trim();
}

/**
 * Starts the app. `out` replaces the save / folder dialogs (PDFTK_DEV_OUT).
 * Needs the dev build: the production exe has no test hooks (scripts/smoke-package.ps1 tests it).
 * Returns { page, out, pid, close }.
 */
export async function launch({ exe = process.env.PDFTK_EXE ?? defaultExe, files = [], env = {} } = {}) {
  const port = 9333 + Math.floor(Math.random() * 500);
  const root = join(here, ".profile");
  mkdirSync(root, { recursive: true });
  const profile = mkdtempSync(join(root, "p-"));
  const out = mkdtempSync(join(root, "out-"));
  const app = spawn(exe, [], {
    env: {
      ...process.env,
      PDFTK_WEBVIEW2_ARGS: `--remote-debugging-port=${port}${netlog()}`,
      PDFTK_USERDATA: profile,
      PDFTK_DEV_OUT: out,
      PDFTK_DEV_REPORT: join(profile, "report.json"),
      ...(files.length ? { PDFTK_DEV_FILES: files.join(";") } : {}),
      ...env,
    },
    stdio: "ignore",
  });
  let browser;
  const close = async () => {
    await browser?.close().catch(() => {});
    try {
      execFileSync("taskkill", ["/F", "/T", "/PID", String(app.pid)], { stdio: "ignore" });
    } catch {}
    for (const dir of [profile, out]) {
      for (let i = 0; i < 40; i++) {
        try {
          rmSync(dir, { recursive: true, force: true });
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 250)); // WebView2 children still exiting
        }
      }
    }
  };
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
    let page;
    for (let i = 0; !(page = browser.contexts()[0]?.pages()[0]); i++) {
      if (i > 100) throw new Error("the app window did not appear");
      await new Promise((r) => setTimeout(r, 100));
    }
    await page.waitForSelector("body[data-ready]");
    return { page, out, pid: app.pid, close };
  } catch (e) {
    await close();
    throw e;
  }
}

/** Adds files the way the Open dialog or a drop would (real paths go to Go). */
export const addPaths = (page, paths) => page.evaluate((p) => window.__pdftk.addPaths(p), paths);

/** Per-page "WxH/rotation" as displayed, text, and per-page link targets ("url" or "dest") of a PDF on disk. */
export async function readPdf(path, password) {
  const task = getDocument({ data: new Uint8Array(readFileSync(path)), password, verbosity: 0, useSystemFonts: false });
  const doc = await task.promise;
  const pages = [];
  const links = [];
  let text = "";
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n);
    const v = p.getViewport({ scale: 1 });
    pages.push(`${Math.round(v.width)}x${Math.round(v.height)}/${p.rotate}`);
    text += (await p.getTextContent()).items.map((i) => i.str).join(" ") + "\n";
    links.push((await p.getAnnotations()).filter((x) => x.subtype === "Link").map((x) => x.url ?? "dest"));
  }
  await task.destroy();
  return { pages, text, links };
}

export function test(name, fn) {
  tests.push({ name, fn });
}
const tests = [];

/** Runs the registered tests in order against one app instance per call to `launch`. */
export async function runAll(filter) {
  let failed = 0;
  const todo = tests.filter((t) => !filter || t.name.includes(filter));
  for (const t of todo) {
    const t0 = Date.now();
    try {
      await t.fn();
      console.log(`ok   ${t.name} (${Date.now() - t0} ms)`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${t.name}\n     ${String(e?.stack ?? e).split("\n").slice(0, 6).join("\n     ")}`);
    }
  }
  console.log(failed ? `\n${failed} of ${todo.length} failed` : `\nall ${todo.length} passed`);
  process.exitCode = failed ? 1 : 0;
}
