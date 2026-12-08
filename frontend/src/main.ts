import { AddPaths, OpenPDFs } from "../wailsjs/go/main/App";
import { Config, GoMem, ReadBase64, Report } from "../wailsjs/go/main/Dev";
import { main as models } from "../wailsjs/go/models";
import { OnFileDrop } from "../wailsjs/runtime/runtime";
import { type OpenMode, openPdf, ThumbGrid } from "./pdf/thumbs";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const TITLES: Record<string, string> = { merge: "Merge PDF", compress: "Compress PDF", orient: "PDF Orientation" };

const status = (s: string) => ($("#status").textContent = s);
let grid: ThumbGrid | undefined;
const cspViolations: string[] = [];
document.addEventListener("securitypolicyviolation", (e) =>
  cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`),
);

// --- tabs -------------------------------------------------------------------
for (const tab of document.querySelectorAll<HTMLButtonElement>("[role=tab]")) {
  tab.addEventListener("click", () => {
    for (const t of document.querySelectorAll("[role=tab]")) t.setAttribute("aria-selected", String(t === tab));
    $("#title").textContent = TITLES[tab.dataset.tab!];
  });
}

// --- file intake: dialog, drag-and-drop, dev injection ------------------------
async function addFiles(infos: models.FileInfo[], mode: OpenMode = "transport"): Promise<void> {
  const list = $("#files");
  for (const f of infos) {
    const li = document.createElement("li");
    li.dataset.path = f.path;
    if (f.error) {
      li.className = "err";
      li.textContent = `${f.name}: ${f.error}`;
    } else {
      li.textContent = `${f.name} - ${f.pages} pages - ${(f.size / 1048576).toFixed(1)} MB`;
    }
    list.append(li);
  }
  const first = infos.find((f) => !f.error);
  if (!first) return;
  // Spike: thumbnails for the first valid file only.
  grid?.destroy();
  const doc = await openPdf({ id: first.id, size: first.size, mode, readBase64: ReadBase64 });
  grid = new ThumbGrid($("#grid"), doc, 228, $("main"));
  grid.onRendered = (n) => status(`${n}/${first.pages} thumbnails`);
  grid.mount(first.pages);
}

$("#open").addEventListener("click", async () => {
  try {
    await addFiles(await OpenPDFs());
  } catch (e) {
    status(String(e));
  }
});

// Real absolute paths come from the host (WebView2 file objects -> Go), not from the DOM.
OnFileDrop((_x, _y, paths) => {
  status(`dropped ${paths.length} file(s)`);
  void AddPaths(paths).then((infos) => addFiles(infos));
}, false);

// --- dev / e2e / bench hooks (inert without PDFTK_DEV_* env) --------------------
async function bench(mode: string, info: models.FileInfo): Promise<void> {
  const all = mode.endsWith("+all");
  const openMode = mode.replace("+all", "") as OpenMode;
  const t0 = performance.now();
  const marks: Record<string, number> = {};
  const done = new Promise<void>((resolve) => {
    const iv = setInterval(() => {
      const n = grid?.rendered ?? 0;
      if (n >= 1 && !marks.firstThumbMs) marks.firstThumbMs = performance.now() - t0;
      if (n >= Math.min(24, info.pages) && !marks.thumbs24Ms) {
        marks.thumbs24Ms = performance.now() - t0;
        if (all) grid!.renderAll();
      }
      if (marks.thumbs24Ms && (!all || n >= info.pages)) {
        if (all) marks.allThumbsMs = performance.now() - t0;
        clearInterval(iv);
        resolve();
      }
    }, 4);
  });
  await addFiles([info], openMode);
  marks.docOpenMs = performance.now() - t0;
  await done;
  const mem = (performance as any).memory;
  const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  await Report("bench", {
    mode,
    file: info.name,
    sizeMB: +(info.size / 1048576).toFixed(1),
    pages: info.pages,
    ...marks,
    rendered: grid!.rendered,
    jsHeapMB: mem ? +(mem.usedJSHeapSize / 1048576).toFixed(1) : null,
    goMem: await GoMem(),
    cspViolations,
    resourceCount: res.length,
    foreignRequests: res.map((r) => r.name).filter((n) => !n.startsWith(location.origin) && !n.startsWith("blob:")),
    origin: location.origin,
    ua: navigator.userAgent,
  });
}

async function start(): Promise<void> {
  // UI ready = first frame after this module ran and layout/paint happened.
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  status("ready");
  const cfg = await Config();
  if (!cfg.enabled) return;
  if (!cfg.bench) await Report("ui-ready", { perfNowMs: performance.now(), cspViolations });
  if (cfg.files.length) {
    const infos = await AddPaths(cfg.files);
    if (cfg.bench) await bench(cfg.bench, infos[0]);
    else await addFiles(infos);
  }
}
void start();
