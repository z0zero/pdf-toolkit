// Compress: one or more PDFs, three levels; each file is written as a new file.
import { Compress, OutputIn, PickFolder, PickSavePath, Reveal } from "../../wailsjs/go/main/App";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import { bytes, outputName, plural, saved } from "../lib/format";
import * as ui from "../ui/shell";
import type { Tool } from "./tool";

interface Row {
  file: ui.FileInfo;
  state: "idle" | "working" | "done" | "unchanged" | "error";
  result?: ui.Result;
  error?: string;
  progress?: [number, number];
}

const LEVELS = [
  { id: "light", name: "Light", hint: "Print quality · 200 dpi" },
  { id: "balanced", name: "Balanced", hint: "Recommended · 150 dpi" },
  { id: "strong", name: "Strong", hint: "Smallest, for e-mail · 110 dpi" },
];

export function createCompress(changed: () => void): Tool {
  let rows: Row[] = [];
  let level = "balanced";
  const root = ui.h("div");
  const tbody = ui.h("tbody");
  const table = ui.h("table", {},
    ui.h("thead", {}, ui.h("tr", {},
      ui.h("th", { scope: "col" }, "File"), ui.h("th", { scope: "col", className: "num" }, "Pages"),
      ui.h("th", { scope: "col", className: "num" }, "Original"), ui.h("th", { scope: "col", className: "num" }, "Compressed"),
      ui.h("th", { scope: "col" }, "Result"), ui.h("th", { scope: "col" }, ui.h("span", { className: "sr-only" }, "Actions")))),
    tbody);
  const levels = ui.h("fieldset", { className: "levels" }, ui.h("legend", {}, "Compression level"),
    ...LEVELS.map((l) => ui.h("label", { className: "level" },
      ui.h("input", {
        type: "radio", name: "level", value: l.id, checked: l.id === level,
        onchange: () => {
          level = l.id;
          for (const r of rows) Object.assign(r, { state: "idle", result: undefined, error: undefined });
          render();
        },
      }),
      ui.h("b", {}, l.name), ui.h("span", { className: "hint" }, l.hint))));
  const toolbar = ui.h("div", { className: "toolbar" },
    ui.button("Add PDFs…", () => void ui.openDialog().then(add)),
    ui.h("span", { className: "hint" }, "Each file is saved as a new file. Originals are never changed. Text stays sharp; only images are reduced."),
  );
  const empty = ui.dropZone("Drop PDF files here to make them smaller", "Choose files…", () => void ui.openDialog().then(add));

  EventsOn("progress", (p: { id: string; done: number; total: number }) => {
    const row = rows.find((r) => r.file.id === p.id);
    if (!row || row.state !== "working") return;
    row.progress = [p.done, p.total];
    const bar = tbody.querySelector<HTMLProgressElement>(`tr[data-id="${p.id}"] progress`);
    if (bar) {
      bar.max = p.total;
      bar.value = p.done;
    }
  });

  function add(infos: ui.FileInfo[]): void {
    rows.push(...infos.map((file): Row => ({ file, state: "idle" })));
    render();
  }

  function resultCells(r: Row): [Node | string, Node | string, Node | string] {
    switch (r.state) {
      case "working":
        return [ui.h("progress", { max: r.progress?.[1] ?? 1, value: r.progress?.[0] ?? 0, aria: { label: `Compressing ${r.file.name}` } }), "Compressing…", ""];
      case "done":
        return [bytes(r.result!.outSize), ui.h("span", { className: "saved" }, `${saved(r.result!.inSize, r.result!.outSize)} smaller`),
          ui.button("Show in folder", () => void Reveal(r.result!.path))];
      case "unchanged":
        return ["—", ui.h("span", { className: "note" }, "Already small"), ui.h("span", { className: "hint" }, "No file written")];
      case "error":
        return ["—", ui.h("span", { className: "bad" }, r.error ?? "Failed"), ""];
      default:
        return ["", "", ""];
    }
  }

  function render(): void {
    tbody.replaceChildren(...rows.map((r) => {
      const [size, result, action] = resultCells(r);
      const acts = ui.h("td", { className: "num" }, action);
      if (r.state !== "working") {
        acts.append(ui.iconButton("✕", `Remove ${r.file.name}`, () => {
          ui.dropFiles([r.file.id]);
          rows = rows.filter((x) => x !== r);
          render();
        }));
      }
      return ui.h("tr", { data: { id: r.file.id, state: r.state } },
        ui.h("td", { className: "name" }, r.file.name), ui.h("td", { className: "num" }, String(r.file.pages.length)),
        ui.h("td", { className: "num" }, bytes(r.file.size)), ui.h("td", { className: "num" }, size), ui.h("td", {}, result), acts);
    }));
    const view = rows.length ? [toolbar, levels, table] : [empty];
    if (root.firstChild !== view[0]) root.replaceChildren(...view);
    changed();
  }

  async function start(): Promise<void> {
    const todo = rows.filter((r) => r.state === "idle" || r.state === "error");
    let folder = "";
    let single = "";
    if (todo.length === 1) single = await PickSavePath(outputName(todo[0].file.name, "-compressed"));
    else folder = await PickFolder();
    if (!single && !folder) return;
    ui.resetCancel();
    levels.disabled = true; // one level for the whole run
    await ui.run("Compressing…", async (progress) => {
      for (const [i, r] of todo.entries()) {
        if (ui.wasCanceled()) break;
        // one file: its own row shows the progress, so the footer bar stays indeterminate
        progress(`Compressing ${i + 1} of ${todo.length}: ${r.file.name}`, i, todo.length > 1 ? todo.length : undefined);
        Object.assign(r, { state: "working", progress: undefined, error: undefined });
        render();
        try {
          const out = single || (await OutputIn(folder, r.file.id, "-compressed"));
          const res = await Compress(r.file.id, level, out);
          r.result = res;
          r.state = res.mode === "written" ? "done" : res.mode === "unchanged" ? "unchanged" : "idle";
          for (const w of res.warnings ?? []) ui.notice("warn", `${r.file.name}: ${w}`);
        } catch (e) {
          r.state = "error";
          r.error = ui.errorText(e);
        }
        render();
      }
    });
    levels.disabled = false;
    const done = todo.filter((r) => r.state === "done");
    if (ui.wasCanceled()) ui.notice("info", "Canceled. Files already finished were kept.");
    else if (done.length > 1) {
      const before = done.reduce((s, r) => s + r.result!.inSize, 0);
      const after = done.reduce((s, r) => s + r.result!.outSize, 0);
      ui.notice("info", `Compressed ${plural(done.length, "file")}: ${bytes(before)} → ${bytes(after)}.`);
    }
  }

  render();
  return {
    root,
    add,
    footer: () => {
      const todo = rows.filter((r) => r.state === "idle" || r.state === "error").length;
      const done = rows.length - todo;
      return {
        status: rows.length ? `${plural(rows.length, "file")}${done ? ` · ${done} processed` : ""}` : "",
        primary: { label: todo > 1 ? `Compress ${todo} files…` : "Compress…", enabled: todo > 0, run: start },
      };
    },
  };
}
