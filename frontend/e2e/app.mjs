// End-to-end tests against the REAL app (Go + WebView2 + qpdf), driven over CDP.
//
//   node e2e/app.mjs [name-filter]        needs the dev build: wails build -tags pdftk_dev -o pdftoolkit-dev.exe
//
// Native dialogs cannot be driven over CDP: files enter through window.__pdftk.addPaths (same
// code path as a drop) and outputs go to PDFTK_DEV_OUT. e2e/dialog.mjs covers the native dialog.
// Set PDFTK_SHOTS=<dir> to keep screenshots of each screen.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addPaths, fx, launch, readPdf, runAll, test } from "./harness.mjs";

const shots = process.env.PDFTK_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shot = (page, name) => (shots ? page.screenshot({ path: join(shots, `${name}.png`) }) : null);
const tags = (text) => [...text.matchAll(/UPRIGHT (\S+)/g)].map((m) => m[1]);
const cells = (page) => page.locator("#panel .pg");
const order = (page) => cells(page).evaluateAll((els) => els.map((e) => `${e.dataset.page}`).join(","));
const notices = (page) => page.locator("#notices .notice").allTextContents();
const idle = (page) => page.waitForFunction(() => !document.body.classList.contains("busy"));
const noCsp = async (page) => assert.deepEqual(await page.evaluate(() => window.__pdftk.cspViolations), []);

async function withApp(fn, opts) {
  const app = await launch(opts);
  try {
    await fn(app.page, app.out, app);
    await noCsp(app.page);
  } finally {
    await app.close();
  }
}

test("shell: tabs, empty states, keyboard tab switching", () => withApp(async (page) => {
  assert.equal(await page.title(), "PDF Toolkit");
  assert.equal(await notices(page).then((n) => n.length), 0, "no startup problem (qpdf found)");
  assert.match(await page.textContent("#panel .drop"), /Drop PDF files here to merge/);
  assert.equal(await page.isDisabled("#primary"), true);
  await shot(page, "01-merge-empty");
  await page.focus("#tab-merge");
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.getAttribute("#tab-compress", "aria-selected"), "true");
  assert.match(await page.textContent("#panel .drop"), /make them smaller/);
  await page.keyboard.press("ArrowRight");
  assert.match(await page.textContent("#panel .drop"), /rotate its pages/);
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.getAttribute("#tab-merge", "aria-selected"), "true");
}));

test("merge: add, keyboard reorder, rotate, remove, save", () => withApp(async (page, out) => {
  await addPaths(page, [fx("pages", "a4-portrait.pdf"), fx("pages", "landscape.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg img").length === 4);
  assert.equal(await page.textContent("#status"), "4 pages from 2 files");
  assert.equal(await page.locator("#panel .chip").count(), 2);
  await shot(page, "02-merge-loaded");

  // move the landscape page (last) to the front with the keyboard
  await cells(page).nth(3).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Alt+ArrowLeft");
  assert.equal(await order(page), "1,1,2,3");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.index), "0", "focus follows the moved page");
  assert.match(await page.textContent("#status"), /Moved to position 1 of 4/);
  // rotate a4p-1 (now 2nd) by 90, remove a4p-2
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("r");
  assert.match(await cells(page).nth(1).getAttribute("aria-label"), /turned 90°/);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  assert.equal(await order(page), "1,1,3");
  await shot(page, "03-merge-edited");

  await page.click("#primary");
  await page.waitForSelector("#notices .notice.info");
  await idle(page);
  assert.match((await notices(page))[0], /Saved 3 pages: a4-portrait-merged\.pdf/);
  const pdf = await readPdf(join(out, "a4-portrait-merged.pdf"));
  assert.deepEqual(tags(pdf.text), ["land-1", "a4p-1", "a4p-3"]);
  assert.deepEqual(pdf.pages, ["842x595/0", "842x595/90", "595x842/0"]);
}));

test("merge: mouse drag reorder, remove file chip, clear all", () => withApp(async (page) => {
  await addPaths(page, [fx("pages", "a4-portrait.pdf"), fx("pages", "landscape.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 4);
  const a = await cells(page).nth(0).boundingBox();
  const c = await cells(page).nth(2).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width * 0.6, c.y + c.height / 2, { steps: 8 });
  await page.mouse.move(c.x + c.width * 0.8, c.y + c.height / 2, { steps: 3 });
  await page.mouse.up();
  assert.equal(await order(page), "2,3,1,1", "page 1 dropped after page 3");
  // the action buttons on a cell work with the mouse too
  await cells(page).nth(0).hover();
  await cells(page).nth(0).locator('button[aria-label="Remove page"]').click();
  assert.equal(await order(page), "3,1,1");
  await page.click('.chip button[aria-label="Remove landscape.pdf"]');
  assert.equal(await page.textContent("#status"), "2 pages from 1 file");
  await page.click("text=Clear all");
  assert.match(await page.textContent("#panel .drop"), /Drop PDF files here/);
  assert.equal(await page.isDisabled("#primary"), true);
}));

test("merge: 200 pages are lazy, OS file drop adds to the grid", () => withApp(async (page) => {
  await addPaths(page, [fx("pages", "big.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg img").length >= 8, null, { timeout: 30000 });
  assert.equal(await cells(page).count(), 200);
  assert.ok((await page.locator("#panel .pg img").count()) < 200, "thumbnails must be lazy");
  const cdp = await page.context().newCDPSession(page);
  const box = await page.locator("#main").boundingBox();
  const at = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  const data = { items: [], files: [fx("pages", "landscape.pdf")], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, ...at, data });
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 201);
  assert.equal(await page.textContent("#status"), "201 pages from 2 files");
}));

test("rotate: select portrait pages, turn right, save", () => withApp(async (page, out) => {
  await page.click("#tab-rotate");
  await addPaths(page, [fx("pages", "mixed.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg img").length === 7);
  const before = await readPdf(fx("pages", "mixed.pdf"));
  assert.equal(await page.isDisabled("#primary"), true);
  assert.equal(await page.isDisabled('button[data-turn="90"]'), true, "nothing selected yet");
  await page.click(".seg >> text=Portrait");
  const portrait = before.pages.map((p, i) => [p, i]).filter(([p]) => {
    const [, w, h] = p.match(/(\d+)x(\d+)/);
    return +h > +w;
  }).map(([, i]) => i);
  const selected = await cells(page).evaluateAll((els) => els.flatMap((e, i) => (e.getAttribute("aria-selected") === "true" ? [i] : [])));
  assert.deepEqual(selected, portrait);
  await page.click('button[data-turn="90"]');
  await shot(page, "04-rotate");
  assert.equal(await page.textContent("#status"), `${portrait.length} of 7 pages selected · ${portrait.length} rotated`);
  await page.click("#primary");
  await page.waitForSelector("#notices .notice.info");
  await idle(page);
  const after = await readPdf(join(out, "mixed-rotated.pdf"));
  assert.deepEqual(tags(after.text), tags(before.text), "text and order unchanged");
  for (const [i, p] of before.pages.entries()) {
    const [, w, h, r] = p.match(/(\d+)x(\d+)\/(\d+)/);
    const want = portrait.includes(i) ? `${h}x${w}/${(+r + 90) % 360}` : p;
    assert.equal(after.pages[i], want, `page ${i + 1}`);
  }
  // keyboard selection: Space toggles, Shift+Space extends
  await page.click(".seg >> text=None");
  await cells(page).nth(1).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+Space");
  assert.match(await page.textContent("#status"), /^3 of 7 pages selected/);
}));

test("compress: single file, then a batch with an already-small file", () => withApp(async (page, out) => {
  await page.click("#tab-compress");
  await addPaths(page, [fx("compress", "photos.pdf")]);
  await page.waitForSelector("#panel tbody tr");
  assert.equal(await page.isChecked('input[value="balanced"]'), true, "Balanced is the default");
  assert.equal(await page.textContent("#primary"), "Compress…");
  await page.click("#primary");
  await page.waitForSelector('#panel tr[data-state="done"]', { timeout: 60000 });
  await idle(page);
  await shot(page, "05-compress-done");
  const one = join(out, "photos-compressed.pdf");
  const inSize = statSync(fx("compress", "photos.pdf")).size;
  assert.ok(statSync(one).size < inSize * 0.6, `expected a clear gain, got ${statSync(one).size} of ${inSize}`);
  assert.match(await page.textContent("#panel tr .saved"), /^\d+% smaller$/);
  assert.equal((await readPdf(one)).text, (await readPdf(fx("compress", "photos.pdf"))).text);

  // a batch: the file just written has nothing left to gain, so no file is written for it
  await addPaths(page, [one, fx("compress", "mixed.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel tbody tr").length === 3);
  assert.equal(await page.textContent("#primary"), "Compress 2 files…");
  const settled = () => page.waitForFunction(() => document.querySelectorAll('#panel tr[data-state="idle"], #panel tr[data-state="working"]').length === 0, null, { timeout: 120000 });
  await page.click("#primary");
  await settled();
  await idle(page);
  await shot(page, "06-compress-batch");
  const states = () => page.locator("#panel tbody tr").evaluateAll((els) => els.map((e) => e.dataset.state));
  assert.deepEqual(await states(), ["done", "unchanged", "done"], await page.locator("#panel tbody").innerText());
  assert.deepEqual(readdirSync(out).sort(), ["mixed-compressed.pdf", "photos-compressed.pdf"]);
  assert.equal(await page.isDisabled("#primary"), true, "nothing left to do");

  // changing the level makes every file eligible again; existing outputs are never overwritten
  await page.check('input[value="strong"]');
  assert.equal(await page.textContent("#primary"), "Compress 3 files…");
  await page.click("#primary");
  await settled();
  await idle(page);
  const files = readdirSync(out);
  assert.ok(files.includes("photos-compressed (2).pdf") && files.includes("mixed-compressed (2).pdf"), files.join(", "));
  assert.ok(statSync(join(out, "photos-compressed (2).pdf")).size < statSync(one).size, "Strong is smaller than Balanced");
  assert.ok((await notices(page)).some((n) => /Compressed \d files/.test(n)));
}));

test("compress: cancel keeps the original and writes nothing", () => withApp(async (page, out) => {
  await page.click("#tab-compress");
  await addPaths(page, [fx("compress", "scan50.pdf")]);
  await page.waitForSelector("#panel tbody tr");
  await page.click("#primary");
  await page.waitForSelector('#panel tr[data-state="working"]');
  await page.waitForTimeout(400);
  await shot(page, "07-compress-working");
  await page.click("#cancel");
  await idle(page);
  assert.ok((await notices(page)).some((n) => /Canceled/.test(n)), JSON.stringify(await notices(page)));
  assert.deepEqual(readdirSync(out), [], "no output and no temp file left behind");
  assert.equal(await page.locator("#panel tbody tr").getAttribute("data-state"), "idle");
  assert.equal(await page.isEnabled("#primary"), true, "can be started again");
}));

test("password: wrong, right, skip", () => withApp(async (page, out) => {
  const enc = fx("pages", "enc-user-qpdf-aes256.pdf");
  const adding = addPaths(page, [enc]);
  await page.waitForSelector("#pw[open]");
  assert.equal(await page.textContent("#pw-file"), "enc-user-qpdf-aes256.pdf");
  await page.fill("#pw-input", "nope");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => /did not work/.test(document.querySelector("#pw-error").textContent));
  await shot(page, "08-password");
  await page.fill("#pw-input", "user-pw");
  await page.click("#pw >> text=Unlock");
  await adding;
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg img").length === 3, null, { timeout: 15000 });
  await page.click("#primary");
  await page.waitForSelector("#notices .notice.info");
  await idle(page);
  const pdf = await readPdf(join(out, "enc-user-qpdf-aes256-merged.pdf")); // opens without a password
  assert.deepEqual(tags(pdf.text), ["a4p-1", "a4p-2", "a4p-3"]);

  const again = addPaths(page, [enc]);
  await page.waitForSelector("#pw[open]");
  await page.keyboard.press("Escape");
  await again;
  assert.ok((await notices(page)).some((n) => /Skipped: password not entered/.test(n)));
  assert.equal(await cells(page).count(), 3);
}));

test("errors: not a PDF, missing file, damaged PDF", () => withApp(async (page, out) => {
  const txt = join(out, "notes.txt");
  const bad = join(out, "broken.pdf");
  writeFileSync(txt, "hello");
  writeFileSync(bad, "%PDF-1.7\nthis is not really a pdf\n");
  await addPaths(page, [txt, join(out, "gone.pdf"), bad, fx("pages", "landscape.pdf")]);
  await page.waitForFunction(() => document.querySelectorAll("#panel .pg").length === 1);
  const n = await notices(page);
  await shot(page, "09-errors");
  assert.equal(n.length, 3, JSON.stringify(n));
  assert.ok(n.some((t) => t.startsWith("notes.txt:")), n.join(" | "));
  assert.ok(n.some((t) => t.startsWith("gone.pdf:")), n.join(" | "));
  assert.ok(n.some((t) => t.startsWith("broken.pdf:")), n.join(" | "));
  for (const t of n) assert.ok(!/qpdf|exit status|WARNING|[A-Z]:\\/.test(t), `message should be plain: ${t}`);
  assert.equal(existsSync(txt), true);
}));

const filter = process.argv[2];
await runAll(filter);
