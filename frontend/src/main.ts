import { Health } from "../wailsjs/go/main/App";
import { Config, GoMem, Report } from "../wailsjs/go/main/Dev";
import { OnFileDrop } from "../wailsjs/runtime/runtime";
import { createCompress } from "./tools/compress";
import { createMerge } from "./tools/merge";
import { createRotate } from "./tools/rotate";
import * as thumbs from "./pdf/thumbs";
import type { Tool } from "./tools/tool";
import * as ui from "./ui/shell";

const cspViolations: string[] = [];
document.addEventListener("securitypolicyviolation", (e) =>
  cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`),
);

const main = ui.$("#main");
const panel = ui.$("#panel");
let active = "merge";
// A tool calls `changed` after every state change (also while it is being created, when
// `tools` is still empty); only the visible one drives the footer.
const tools: Record<string, Tool> = {};
const refresh = () => {
  const f = tools[active]?.footer();
  if (f) ui.setFooter(f.status, f.primary);
};
tools.merge = createMerge(main, () => active === "merge" && refresh());
tools.compress = createCompress(() => active === "compress" && refresh());
tools.rotate = createRotate(main, () => active === "rotate" && refresh());

// ---- tabs (arrow keys move between tabs, as in the ARIA tabs pattern) ------------
const tabs = [...document.querySelectorAll<HTMLButtonElement>("[role=tab]")];
function show(name: string): void {
  active = name;
  for (const t of tabs) {
    const on = t.dataset.tool === name;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
  }
  panel.setAttribute("aria-labelledby", `tab-${name}`);
  panel.replaceChildren(tools[name].root);
  main.scrollTop = 0;
  refresh();
}
for (const [i, tab] of tabs.entries()) {
  tab.addEventListener("click", () => show(tab.dataset.tool!));
  tab.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = tabs[(i + step + tabs.length) % tabs.length];
    next.focus();
    show(next.dataset.tool!);
  });
}

// ---- file drops: real absolute paths come from the host, not from the DOM --------
async function addPaths(paths: string[]): Promise<void> {
  if (!paths.length || ui.isBusy()) return;
  const tool = tools[active]; // the tool that was visible when the files arrived
  tool.add(await ui.addPaths(paths));
}
OnFileDrop((_x, _y, paths) => void addPaths(paths), true);

// ---- dev / e2e / bench hooks (inert without PDFTK_DEV_* env) --------------------
async function bench(mode: string): Promise<void> {
  const all = mode.endsWith("+all");
  const t0 = performance.now();
  const marks: Record<string, number> = {};
  const count = () => panel.querySelectorAll(".sheet img").length;
  const total = () => panel.querySelectorAll(".pg").length;
  await new Promise<void>((resolve) => {
    const iv = setInterval(() => {
      const n = count();
      if (n >= 1 && !marks.firstThumbMs) marks.firstThumbMs = performance.now() - t0;
      if (total() > 0 && n >= Math.min(all ? total() : 12, total())) {
        marks.thumbsMs = performance.now() - t0;
        clearInterval(iv);
        resolve();
      }
    }, 4);
  });
  const mem = (performance as any).memory;
  const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  await Report("bench", {
    mode, ...marks, rendered: count(), pages: total(),
    jsHeapMB: mem ? +(mem.usedJSHeapSize / 1048576).toFixed(1) : null,
    goMem: await GoMem(), cspViolations, resourceCount: res.length,
    foreignRequests: res.map((r) => r.name).filter((n) => !n.startsWith(location.origin) && !n.startsWith("blob:")),
  });
}

/** e2e: PSNR in dB between the same page of two opened files, rendered at `dpi` (99 = identical). */
async function psnr(idA: string, idB: string, page: number, dpi: number): Promise<number> {
  const [a, b] = [await thumbs.pixels(idA, page, dpi), await thumbs.pixels(idB, page, dpi)];
  if (a.width !== b.width || a.height !== b.height) return -1;
  let se = 0;
  for (let i = 0; i < a.data.length; i++) se += (a.data[i] - b.data[i]) ** 2;
  return se === 0 ? 99 : 10 * Math.log10(65025 / (se / a.data.length));
}

async function start(): Promise<void> {
  ui.initFooter();
  show("merge");
  const [problem, cfg] = await Promise.all([Health(), Config()]);
  if (problem) ui.notice("error", problem);
  if (cfg.enabled) (window as any).__pdftk = { addPaths, cspViolations, psnr }; // e2e: stands in for the native Open dialog
  // UI ready = first frame after this module ran and layout/paint happened.
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  document.body.dataset.ready = "1";
  if (!cfg.enabled) return;
  if (!cfg.bench) await Report("ui-ready", { perfNowMs: performance.now(), cspViolations });
  if (cfg.files.length) {
    const added = addPaths(cfg.files);
    if (cfg.bench) await bench(cfg.bench);
    await added;
  }
}
void start();
