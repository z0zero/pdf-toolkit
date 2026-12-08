// Acceptance checks from docs/PLAN.md section 5 that need the real app: output correctness for
// each tool, safety, robustness and accessibility. Same harness and rules as app.mjs.
//
//   node e2e/acceptance.mjs [name-filter]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { addPaths, check, fixtures, fx, launch, readPdf, runAll, test } from "./harness.mjs";

const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const tags = (text) => [...text.matchAll(/UPRIGHT (\S+)/g)].map((m) => m[1]);
const cells = (page) => page.locator("#panel .pg");
const notices = (page) => page.locator("#notices .notice").allTextContents();
const idle = (page) => page.waitForFunction(() => !document.body.classList.contains("busy"));
const sha = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const turned = (p, deg) => {
  const [, w, h, r] = p.match(/(\d+)x(\d+)\/(\d+)/);
  return deg % 180 ? `${h}x${w}/${(+r + deg) % 360}` : `${w}x${h}/${(+r + deg) % 360}`;
};

async function withApp(fn, opts) {
  const app = await launch(opts);
  try {
    await fn(app.page, app.out, app);
    assert.deepEqual(await app.page.evaluate(() => window.__pdftk.cspViolations), []);
  } finally {
    await app.close();
  }
}

/** Clicks the primary button and waits for the "saved" notice. */
async function save(page) {
  const before = await page.locator("#notices .notice.info").count();
  await page.click("#primary");
  await page.waitForFunction((n) => document.querySelectorAll("#notices .notice.info").length > n, before, { timeout: 120000 });
  await idle(page);
}

/** Moves the cell at index `from` to index `to` with the keyboard. */
async function moveCell(page, from, to) {
  await cells(page).nth(from).focus();
  for (let i = from; i !== to; i += to > from ? 1 : -1) await page.keyboard.press(to > from ? "Alt+ArrowRight" : "Alt+ArrowLeft");
}

// Every fixture must be byte-identical after the whole run (criterion 4).
const fixtureFiles = ["pages", "compress"].flatMap((d) => readdirSync(join(fixtures, d)).map((f) => join(fixtures, d, f)));
const before = new Map(fixtureFiles.map((f) => [f, sha(f)]));

test("1 merge: three files interleaved, one page removed, one rotated; links survive", () => withApp(async (page, out) => {
  // grid: a4p-1 a4p-2 a4p-3 land-1 annots-1 annots-2 annots-3
  await addPaths(page, [fx("pages", "a4-portrait.pdf"), fx("pages", "landscape.pdf"), fx("pages", "annots.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 7);
  const annots = await readPdf(fx("pages", "annots.pdf"));
  await moveCell(page, 4, 0); // annots-1 first
  await moveCell(page, 4, 1); // land-1 second
  // now: annots-1 land-1 a4p-1 a4p-2 a4p-3 annots-2 annots-3
  await moveCell(page, 5, 3); // annots-2 between a4p-1 and a4p-2
  await cells(page).nth(4).focus(); // a4p-2
  await page.keyboard.press("Delete");
  await cells(page).nth(1).focus(); // land-1
  await page.keyboard.press("r");
  await page.keyboard.press("r");
  await page.keyboard.press("r"); // 270
  assert.equal(await page.textContent("#status"), "6 pages from 3 files");
  await save(page);
  const path = join(out, "a4-portrait-merged.pdf");
  const pdf = await readPdf(path);
  assert.equal(check(path), "");
  assert.deepEqual(pdf.pages, [annots.pages[0], "595x842/270", "595x842/0", annots.pages[1], "595x842/0", annots.pages[2]]);
  const a = tags(annots.text);
  const got = tags(pdf.text);
  assert.deepEqual(got.filter((t) => !a.includes(t)), ["land-1", "a4p-1", "a4p-3"]);
  assert.deepEqual([got[0], got.at(-1)], [a[0], a.at(-1)], "annots pages at both ends");
  assert.deepEqual(pdf.links[0], annots.links[0], "URL and internal links kept on the page that has them");
}));

test("2 compress: every level keeps text and geometry and stays above the quality floor", async () => {
  // PSNR floors in dB for page 1 rendered at 96 dpi; measured values are printed (photos 43-50,
  // mixed 53-57). The synthetic scan is film-grain noise at 300 dpi: its PSNR is dominated by how
  // the resampling grids line up (27 / 39 / 28 dB for light / balanced / strong, the same
  // non-monotonic figures as in docs/research/04-validate-compress.md), so it only gets a floor
  // that catches real damage such as a mosaic (about 23 dB in the review).
  const floors = { light: 40, balanced: 38, strong: 36 };
  const scanFloor = 25;
  const names = ["photos", "scan", "mixed", "text", "optimized"];
  for (const level of Object.keys(floors)) {
    await withApp(async (page, out) => {
      await page.click("#tab-compress");
      await addPaths(page, names.map((n) => fx("compress", `${n}.pdf`)));
      await page.waitForFunction((n) => document.querySelectorAll("#panel tbody tr").length === n, names.length);
      await page.check(`input[value="${level}"]`);
      await page.click("#primary");
      await page.waitForFunction(() => document.querySelectorAll('#panel tr[data-state="idle"], #panel tr[data-state="working"]').length === 0, null, { timeout: 180000 });
      await idle(page);
      const states = await page.locator("#panel tbody tr").evaluateAll((els) => els.map((e) => [e.dataset.id, e.dataset.state]));
      const line = [];
      for (const [i, name] of names.entries()) {
        const src = fx("compress", `${name}.pdf`);
        const dst = join(out, `${name}-compressed.pdf`);
        const [id, state] = states[i];
        if (state === "unchanged") {
          assert.ok(!["photos", "scan", "mixed"].includes(name), `${name} must get smaller at ${level}`);
          assert.deepEqual(readdirSync(out).filter((f) => f.startsWith(name)), [], "no file for an unchanged input");
          line.push(`${name} unchanged`);
          continue;
        }
        assert.equal(state, "done", `${name} at ${level}`);
        assert.ok(statSync(dst).size < statSync(src).size, `${name}: output must be smaller`);
        assert.equal(check(dst), "", `${name}: qpdf --check`);
        const [a, b] = [await readPdf(src), await readPdf(dst)];
        assert.equal(b.text, a.text, `${name}: text`);
        assert.deepEqual(b.pages, a.pages, `${name}: geometry`);
        // open the output next to the original and compare the rendered first page
        await addPaths(page, [dst]);
        const outId = await page.locator("#panel tbody tr").last().getAttribute("data-id");
        const db = await page.evaluate(([x, y]) => window.__pdftk.psnr(x, y, 1, 96), [id, outId]);
        line.push(`${name} ${(statSync(dst).size / statSync(src).size * 100).toFixed(0)}% ${db.toFixed(1)} dB`);
        const floor = name === "scan" ? scanFloor : floors[level];
        assert.ok(db >= floor, `${name} at ${level}: PSNR ${db.toFixed(1)} dB is below ${floor}`);
      }
      console.log(`     ${level.padEnd(8)} ${line.join(" | ")}`);
    });
  }
});

test("3 rotate: each selection mode turns exactly the intended pages; four turns is the original", () => withApp(async (page, out) => {
  await page.click("#tab-rotate");
  const src = await readPdf(fx("pages", "mixed.pdf"));
  const landscape = src.pages.map((p, i) => [p.match(/(\d+)x(\d+)/), i]).filter(([m]) => +m[1] > +m[2]).map(([, i]) => i);
  const status = () => page.textContent("#status");
  const pick = (name) => page.click(`.seg >> text=${name}`);
  const turn = (deg) => page.click(`button[data-turn="${deg}"]`);
  await addPaths(page, [fx("pages", "mixed.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 7);

  // four right turns of everything: nothing to save
  await pick("All");
  for (let i = 0; i < 4; i++) await turn(90);
  assert.equal(await status(), "7 of 7 pages selected · 0 rotated");
  assert.equal(await page.isDisabled("#primary"), true);

  // landscape pages left, then one hand-picked page 180
  await pick("Landscape");
  await turn(-90);
  await pick("None");
  const single = src.pages.findIndex((_, i) => !landscape.includes(i));
  await cells(page).nth(single).click();
  await turn(180);
  assert.equal(await status(), `1 of 7 pages selected · ${landscape.length + 1} rotated`);
  await save(page);
  const path = join(out, "mixed-rotated.pdf");
  const pdf = await readPdf(path);
  assert.equal(check(path), "");
  assert.deepEqual(tags(pdf.text), tags(src.text));
  assert.deepEqual(pdf.pages, src.pages.map((p, i) => (landscape.includes(i) ? turned(p, 270) : i === single ? turned(p, 180) : p)));

  // links are intact after rotating a file that has them
  await addPaths(page, [fx("pages", "annots.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 3);
  await pick("All");
  await turn(90);
  await save(page);
  const annots = await readPdf(fx("pages", "annots.pdf"));
  const rotated = await readPdf(join(out, "annots-rotated.pdf"));
  assert.deepEqual(rotated.links, annots.links);
  assert.deepEqual(rotated.pages, annots.pages.map((p) => turned(p, 90)));
}));

test("4 safety: saving over an input is refused and nothing changes", () => withApp(async (page, out) => {
  // The save dialog is replaced by <out>/<suggested name>; make that name one of the inputs.
  const a = join(out, "doc.pdf");
  const b = join(out, "doc-merged.pdf");
  copyFileSync(fx("pages", "a4-portrait.pdf"), a);
  copyFileSync(fx("pages", "landscape.pdf"), b);
  const hashes = [sha(a), sha(b)];
  await addPaths(page, [a, b]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 4);
  await page.click("#primary");
  await page.waitForSelector("#notices .notice.error");
  await idle(page);
  assert.match((await notices(page))[0], /Choose a different file name: the original is never overwritten/);
  assert.deepEqual([sha(a), sha(b)], hashes);
  assert.deepEqual(readdirSync(out).sort(), ["doc-merged.pdf", "doc.pdf"], "no temp file left");
}));

test("5 robustness: empty, truncated, non-ASCII and long paths, 2000 pages, read-only folder", () => withApp(async (page, out) => {
  const empty = join(out, "empty.pdf");
  const cut = join(out, "truncated.pdf");
  writeFileSync(empty, "");
  const whole = readFileSync(fx("compress", "photos.pdf"));
  writeFileSync(cut, whole.subarray(0, whole.length >> 1));
  await addPaths(page, [empty, cut]);
  await page.waitForFunction(() => document.querySelectorAll("#notices .notice").length >= 1);
  const first = await notices(page);
  assert.ok(first.some((t) => t.startsWith("empty.pdf:")), first.join(" | "));
  // qpdf can often repair a truncated file; either outcome is fine as long as it is reported or usable
  const recovered = await cells(page).count();
  assert.ok(recovered > 0 || first.some((t) => t.startsWith("truncated.pdf:")), first.join(" | "));
  if (recovered) await page.click("text=Clear all");

  // non-ASCII names in a path longer than MAX_PATH
  let deep = join(out, "Übersicht – 日本語 документы");
  while (deep.length < 270) deep = join(deep, "ein-ziemlich-langer-ordnername-0123456789");
  mkdirSync(deep, { recursive: true });
  const odd = join(deep, "Résumé № 1 – 請求書.pdf");
  copyFileSync(fx("pages", "mixed.pdf"), odd);
  await page.click("#tab-rotate");
  await addPaths(page, [odd]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg img").length === 7, null, { timeout: 15000 });
  await page.click(".seg >> text=All");
  await page.click('button[data-turn="180"]');
  await save(page);
  const rotated = await readPdf(join(out, "Résumé № 1 – 請求書-rotated.pdf"));
  assert.equal(rotated.pages.length, 7);

  // 2000 pages: the grid stays lazy and responsive, merge completes
  await page.click("#tab-merge");
  const t0 = Date.now();
  await addPaths(page, [fx("pages", "text2000.pdf"), fx("pages", "landscape.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 2001, null, { timeout: 60000 });
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg img").length > 0, null, { timeout: 30000 });
  console.log(`     2001 pages in the grid after ${Date.now() - t0} ms`);
  assert.ok((await page.locator("#panel .pg img").count()) < 200, "thumbnails must be lazy");
  await cells(page).nth(0).focus();
  await page.keyboard.press("End");
  await page.keyboard.press("Alt+ArrowLeft"); // landscape page before the last text page
  await save(page);
  const merged = join(out, "text2000-merged.pdf");
  assert.equal(check(merged), "");
  const m = await readPdf(merged);
  assert.equal(m.pages.length, 2001);
  assert.equal(m.pages[1999], "842x595/0");
}));

test("5 robustness: an output folder that cannot be written gives a clear message", async () => {
  const ro = join(fixtures, "..", "out", `readonly-${process.pid}`);
  mkdirSync(ro, { recursive: true });
  const icacls = (...a) => execFileSync("icacls", [ro, ...a], { stdio: "ignore" });
  icacls("/deny", "*S-1-1-0:(OI)(CI)(W)"); // Everyone: no write
  try {
    await withApp(async (page) => {
      await addPaths(page, [fx("pages", "landscape.pdf")]);
      await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 1);
      await page.click("#primary");
      await page.waitForSelector("#notices .notice.error");
      await idle(page);
      assert.match((await notices(page))[0], /could not be written there/);
      assert.equal(await page.isEnabled("#primary"), true, "the app stays usable");
    }, { env: { PDFTK_DEV_OUT: ro } });
  } finally {
    icacls("/remove:d", "*S-1-1-0");
  }
  assert.deepEqual(readdirSync(ro), [], "nothing was written");
  rmSync(ro, { recursive: true });
});

test("8 accessibility: axe finds no serious or critical issue; everything is reachable by keyboard", () => withApp(async (page) => {
  await page.evaluate(axeSource);
  const scan = async (what) => {
    const res = await page.evaluate(() => window.axe.run(document, { resultTypes: ["violations"] }));
    const bad = res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    const minor = res.violations.filter((v) => !bad.includes(v)).map((v) => v.id);
    console.log(`     axe ${what}: ${res.violations.length} violation(s)${minor.length ? ` (minor: ${minor.join(", ")})` : ""}`);
    assert.deepEqual(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), [], what);
  };
  /** Tab through the whole window once, starting at the selected tab, and list what receives focus. */
  const tabStops = async () => {
    await page.focus('[role="tab"][aria-selected="true"]');
    const seen = [await page.evaluate(() => document.activeElement.id)];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const name = await page.evaluate(() => {
        const e = document.activeElement;
        return !e || e === document.body ? "" : e.id || e.getAttribute("aria-label") || e.textContent.trim() || e.getAttribute("value") || e.tagName;
      });
      if (!name || seen.includes(name)) break;
      seen.push(name);
    }
    return seen;
  };

  await scan("merge, empty");
  assert.deepEqual(await tabStops(), ["tab-merge", "Choose files…"]);
  await addPaths(page, [fx("pages", "a4-portrait.pdf"), fx("pages", "landscape.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg img").length === 4);
  await scan("merge, loaded");
  const merge = await tabStops();
  for (const want of ["Add PDFs…", "Clear all", "Remove a4-portrait.pdf", "primary"]) assert.ok(merge.includes(want), `${want} in ${merge.join(" > ")}`);
  assert.ok(merge.some((n) => n.startsWith("Page 1 of a4-portrait.pdf")), "the page grid is one tab stop");

  await page.click("#tab-compress");
  await addPaths(page, [fx("compress", "mixed.pdf")]);
  await page.waitForSelector("#panel tbody tr");
  await scan("compress, loaded");
  const compress = await tabStops();
  for (const want of ["Add PDFs…", "balanced", "Remove mixed.pdf", "primary"]) assert.ok(compress.includes(want), `${want} in ${compress.join(" > ")}`);
  await page.click("#primary");
  await page.waitForSelector('#panel tr[data-state="done"]', { timeout: 60000 });
  await idle(page);
  await scan("compress, done");

  await page.click("#tab-rotate");
  await addPaths(page, [fx("pages", "mixed.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg img").length === 7);
  await page.click(".seg >> text=Portrait");
  await scan("rotate, selection");
  const rotate = await tabStops();
  for (const want of ["Open PDF…", "All", "Portrait", "Landscape", "None", "⟲ Left", "⟳ Right", "180°"]) assert.ok(rotate.includes(want), `${want} in ${rotate.join(" > ")}`);
  assert.ok(rotate.some((n) => n.startsWith("Page 1")), "the page grid is one tab stop");

  // the password dialog traps focus and is scanned too
  await page.click("#tab-merge");
  const adding = addPaths(page, [fx("pages", "enc-user-qpdf-aes256.pdf")]);
  await page.waitForSelector("#pw[open]");
  await scan("password dialog");
  assert.equal(await page.evaluate(() => document.activeElement.id), "pw-input");
  await page.keyboard.press("Escape");
  await adding;
}));

test("4 safety: every fixture is byte-identical after all operations", () => {
  for (const [f, h] of before) assert.equal(sha(f), h, `${f} was modified`);
});

await runAll(process.argv[2]);
