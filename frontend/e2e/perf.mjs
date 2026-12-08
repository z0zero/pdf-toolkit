// Performance targets of docs/PLAN.md section 2 that are measured through the real UI.
// Run on an idle machine:   node e2e/perf.mjs
// (Start-up time and idle memory are measured by tools/bench and tools/observe.ps1.)
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { join } from "node:path";
import { addPaths, fx, launch } from "./harness.mjs";

const results = [];
const record = (name, ms, limit) => {
  results.push({ name, ms: Math.round(ms), limit });
  console.log(`${ms <= limit ? "ok  " : "FAIL"} ${name}: ${Math.round(ms)} ms (target <= ${limit} ms)`);
};
const mb = (p) => (statSync(p).size / 1048576).toFixed(1);

async function measure(fn) {
  const app = await launch();
  try {
    return await fn(app.page, app.out);
  } finally {
    await app.close();
  }
}

/** Time from pressing the primary button until the operation has finished, as the user sees it. */
async function timed(page, done) {
  const t0 = Date.now();
  await page.click("#primary");
  await page.waitForFunction(done, null, { timeout: 180000, polling: 20 });
  return Date.now() - t0;
}

const big = fx("pages", "big.pdf");
const scan = fx("compress", "scan50.pdf");

for (let run = 1; run <= 3; run++) {
  await measure(async (page) => {
    await page.click("#tab-rotate");
    const t0 = Date.now();
    await addPaths(page, [big]);
    await page.waitForFunction(() => document.querySelector("#panel .pg img"), null, { polling: 10 });
    record(`first thumbnail, ${mb(big)} MB / 200 pages (run ${run})`, Date.now() - t0, 1000);
    await page.click(".seg >> text=All");
    await page.click('button[data-turn="90"]');
    record(`rotate 200 pages and save (run ${run})`, await timed(page, () => document.querySelector("#notices .notice.info")), 2000);
  });
  await measure(async (page, out) => {
    await page.click("#tab-compress");
    await addPaths(page, [scan]);
    await page.waitForSelector("#panel tbody tr");
    const ms = await timed(page, () => document.querySelector('#panel tr[data-state="done"]'));
    record(`compress ${mb(scan)} MB scan, Balanced -> ${mb(join(out, "scan50-compressed.pdf"))} MB (run ${run})`, ms, 15000);
  });
}
assert.ok(results.every((r) => r.ms <= r.limit), "a performance target was missed");
