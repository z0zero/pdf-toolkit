// Merge: pages of several PDFs in one grid; reorder, rotate or remove pages, then save.
import { Merge, PickSavePath } from "../../wailsjs/go/main/App";
import { outputName, plural } from "../lib/format";
import { move } from "../lib/order";
import { PageGrid, type Cell } from "../ui/pagegrid";
import * as ui from "../ui/shell";
import type { Tool } from "./tool";

interface Page {
  fileId: string;
  page: number;
  turn: number;
}

export function createMerge(scrollRoot: HTMLElement, changed: () => void): Tool {
  let files: ui.FileInfo[] = [];
  let pages: Page[] = [];
  const root = ui.h("div");
  const chips = ui.h("div", { className: "chips", aria: { role: "list", label: "Files" } });
  const grid = new PageGrid({
    mode: "reorder",
    scrollRoot,
    onMove: (from, to) => {
      pages = move(pages, from, to);
      render();
      ui.announce(`Moved to position ${to + 1} of ${pages.length}`);
    },
    onRemove: (i) => {
      pages = pages.filter((_, j) => j !== i);
      prune();
      render();
    },
    onRotate: (i) => {
      pages[i] = { ...pages[i], turn: pages[i].turn + 90 };
      render();
    },
  });
  const toolbar = ui.h("div", { className: "toolbar" },
    ui.button("Add PDFs…", () => void ui.openDialog().then(add)),
    ui.h("span", { className: "hint" }, "Drag pages to reorder, or focus a page and press Alt + ← / →. R rotates, Delete removes."),
    ui.h("span", { className: "spacer" }),
    ui.button("Clear all", () => {
      ui.dropFiles(files.map((f) => f.id));
      files = [];
      pages = [];
      render();
    }),
  );
  const empty = ui.dropZone("Drop PDF files here to merge them", "Choose files…", () => void ui.openDialog().then(add));

  function add(infos: ui.FileInfo[]): void {
    for (const f of infos) {
      files.push(f);
      pages.push(...f.pages.map((p) => ({ fileId: f.id, page: p.n, turn: 0 })));
    }
    render();
  }

  /** Forget files that have no page left in the grid. */
  function prune(): void {
    const used = new Set(pages.map((p) => p.fileId));
    ui.dropFiles(files.filter((f) => !used.has(f.id)).map((f) => f.id));
    files = files.filter((f) => used.has(f.id));
  }

  function render(): void {
    const byId = new Map(files.map((f) => [f.id, f]));
    chips.replaceChildren(...files.map((f) => {
      const dot = ui.h("span", { className: "dot" });
      dot.style.background = ui.fileColor(f.id);
      const n = pages.filter((p) => p.fileId === f.id).length;
      return ui.h("span", { className: "chip", aria: { role: "listitem" } }, dot,
        ui.h("span", {}, `${f.name} · ${plural(n, "page")}`),
        ui.iconButton("✕", `Remove ${f.name}`, () => {
          pages = pages.filter((p) => p.fileId !== f.id);
          prune();
          render();
        }));
    }));
    grid.set(pages.map((p): Cell => {
      const f = byId.get(p.fileId)!;
      const g = f.pages[p.page - 1];
      return {
        key: `${p.fileId}:${p.page}`, fileId: p.fileId, page: p.page, width: g.width, height: g.height, turn: p.turn,
        label: String(p.page), name: `Page ${p.page} of ${f.name}`, color: ui.fileColor(p.fileId),
      };
    }));
    // Swap only between the empty and the loaded view: re-inserting the grid would drop keyboard focus.
    const view = files.length ? [toolbar, chips, grid.root] : [empty];
    if (root.firstChild !== view[0]) root.replaceChildren(...view);
    changed();
  }

  async function save(): Promise<void> {
    const out = await PickSavePath(outputName(files[0].name, "-merged"));
    if (!out) return;
    await ui.run("Merging…", async () => {
      const res = await Merge(pages.map((p) => ({ id: p.fileId, page: p.page, rotate: p.turn })), out);
      ui.report(res, `Saved ${plural(pages.length, "page")}`);
    });
  }

  render();
  return {
    root,
    add,
    footer: () => ({
      status: files.length ? `${plural(pages.length, "page")} from ${plural(files.length, "file")}` : "",
      primary: { label: "Merge and save…", enabled: pages.length > 0, run: save },
    }),
  };
}
