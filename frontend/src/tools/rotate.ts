// Rotate: one PDF; select pages, turn them left / right / 180°, save a copy.
import { PickSavePath, Rotate } from "../../wailsjs/go/main/App";
import { norm, orientation, outputName, plural } from "../lib/format";
import { PageGrid, type Cell } from "../ui/pagegrid";
import * as ui from "../ui/shell";
import type { Tool } from "./tool";

export function createRotate(scrollRoot: HTMLElement, changed: () => void): Tool {
  let file: ui.FileInfo | null = null;
  let turns: number[] = []; // per page, clockwise degrees
  let selected = new Set<number>(); // page indexes
  let anchor = 0;
  const root = ui.h("div");
  const grid = new PageGrid({
    mode: "select",
    scrollRoot,
    onToggle: (i, range) => {
      if (range) {
        for (let j = Math.min(anchor, i); j <= Math.max(anchor, i); j++) selected.add(j);
      } else {
        if (!selected.delete(i)) selected.add(i);
        anchor = i;
      }
      render();
    },
  });

  const pick = (label: string, test: (i: number) => boolean) =>
    ui.button(label, () => {
      selected = new Set(turns.map((_, i) => i).filter(test));
      render();
    }, "");
  const orient = (i: number) => orientation(file!.pages[i].width, file!.pages[i].height, turns[i]);
  const turn = (label: string, deg: number) => {
    const b = ui.button(label, () => {
      for (const i of selected) turns[i] = norm(turns[i] + deg);
      render();
    }, "");
    b.dataset.turn = String(deg);
    return b;
  };
  const turnButtons = [turn("⟲ Left", -90), turn("⟳ Right", 90), turn("180°", 180)];
  const name = ui.h("span", { className: "hint" });
  const toolbar = ui.h("div", { className: "toolbar" },
    ui.button("Open PDF…", () => void ui.openDialog().then(add)),
    name,
    ui.h("span", { className: "spacer" }),
    ui.h("span", { className: "hint" }, "Select"),
    ui.h("div", { className: "seg", aria: { role: "group", label: "Select pages" } },
      pick("All", () => true), pick("Portrait", (i) => orient(i) === "P"),
      pick("Landscape", (i) => orient(i) === "L"), pick("None", () => false)),
    ui.h("div", { className: "seg", aria: { role: "group", label: "Rotate selected pages" } }, ...turnButtons),
  );
  const hint = ui.h("p", { className: "hint" },
    "Click pages to select them (Shift-click for a range), then rotate. Nothing is written until you save.");
  const empty = ui.dropZone("Drop a PDF here to rotate its pages", "Choose a file…", () => void ui.openDialog().then(add));

  function add(infos: ui.FileInfo[]): void {
    if (!infos.length) return;
    if (infos.length > 1) ui.notice("info", `Rotate works on one file at a time: opened ${infos[0].name}.`);
    ui.dropFiles([...(file ? [file.id] : []), ...infos.slice(1).map((f) => f.id)]);
    file = infos[0];
    turns = file.pages.map(() => 0);
    selected = new Set();
    anchor = 0;
    render();
  }

  function render(): void {
    if (file) {
      const f = file;
      name.textContent = `${f.name} · ${plural(f.pages.length, "page")}`;
      for (const b of turnButtons) b.disabled = selected.size === 0;
      grid.set(f.pages.map((p, i): Cell => ({
        key: `${f.id}:${p.n}`, fileId: f.id, page: p.n, width: p.width, height: p.height, turn: turns[i],
        label: String(p.n), name: `Page ${p.n}`, selected: selected.has(i),
      })));
    }
    // Swap only between the empty and the loaded view: re-inserting the grid would drop keyboard focus.
    const view = file ? [toolbar, grid.root, hint] : [empty];
    if (root.firstChild !== view[0]) root.replaceChildren(...view);
    changed();
  }

  async function save(): Promise<void> {
    const f = file!;
    const out = await PickSavePath(outputName(f.name, "-rotated"));
    if (!out) return;
    await ui.run("Rotating…", async () => {
      const pages = turns.flatMap((deg, i) => (deg ? [{ id: f.id, page: i + 1, rotate: deg }] : []));
      const res = await Rotate(f.id, pages, out);
      ui.report(res, `Saved with ${plural(pages.length, "page")} rotated`);
    });
  }

  render();
  return {
    root,
    add,
    footer: () => {
      const n = turns.filter((t) => t !== 0).length;
      return {
        status: file ? `${selected.size} of ${plural(turns.length, "page")} selected · ${n} rotated` : "",
        primary: { label: "Save as…", enabled: n > 0, run: save },
      };
    },
  };
}
