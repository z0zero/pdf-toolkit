// Shared UI plumbing: element helper, notices, footer (status / progress / cancel / primary
// action), file intake with the password prompt.
import { AddPaths, Cancel, Forget, OpenPDFs, Reveal, Unlock } from "../../wailsjs/go/main/App";
import { main as models } from "../../wailsjs/go/models";
import * as thumbs from "../pdf/thumbs";

export type FileInfo = models.FileInfo;
export type Result = models.Result;

export const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

type Child = Node | string | null | undefined | false;

/** Creates an element. Text is always inserted as text nodes, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { aria?: Record<string, string>; data?: Record<string, string> } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { aria, data, ...rest } = props;
  Object.assign(el, rest);
  for (const [k, v] of Object.entries(aria ?? {})) el.setAttribute(k === "role" ? k : `aria-${k}`, v);
  for (const [k, v] of Object.entries(data ?? {})) el.dataset[k] = v;
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

export function button(label: string, onClick: () => void, className = "btn"): HTMLButtonElement {
  return h("button", { type: "button", className, onclick: onClick }, label);
}

export function iconButton(symbol: string, label: string, onClick: (e: MouseEvent) => void): HTMLButtonElement {
  return h("button", { type: "button", className: "icon", title: label, onclick: onClick, aria: { label } }, symbol);
}

// ---- notices -------------------------------------------------------------------

/** Shows a dismissible message above the tool. `action` adds a link-style button. */
export function notice(kind: "info" | "warn" | "error", text: string, action?: { label: string; run: () => void }): void {
  const box = $("#notices");
  const el = h("div", { className: `notice ${kind}` }, h("span", {}, text));
  if (action) el.append(button(action.label, action.run, "btn link"));
  el.append(iconButton("✕", "Dismiss", () => el.remove()));
  box.append(el);
  while (box.children.length > 4) box.firstElementChild!.remove();
}

export function clearNotices(): void {
  $("#notices").replaceChildren();
}

/** Reports a finished operation. Returns true when a file was written. */
export function report(res: Result, what: string): boolean {
  if (res.mode === "canceled") {
    notice("info", "Canceled. Nothing was written.");
    return false;
  }
  const name = res.path.split(/[\\/]/).pop()!;
  notice("info", `${what}: ${name}`, { label: "Show in folder", run: () => void Reveal(res.path) });
  for (const w of res.warnings ?? []) notice("warn", w);
  return true;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---- footer --------------------------------------------------------------------

export interface Primary {
  label: string;
  enabled: boolean;
  run: () => void | Promise<void>;
}

let busy = false;
let current: { status: string; primary: Primary } = { status: "", primary: { label: "", enabled: false, run: () => {} } };

/** Called by the active tool whenever its state changes. */
export function setFooter(status: string, primary: Primary): void {
  current = { status, primary };
  if (!busy) $("#status").textContent = status;
  const b = $<HTMLButtonElement>("#primary");
  b.textContent = primary.label;
  b.disabled = busy || !primary.enabled;
}

export const isBusy = () => busy;

/** Announces something to screen readers through the status line. */
export function announce(text: string): void {
  $("#status").textContent = text;
}

/**
 * Runs a long operation: shows progress and Cancel, blocks other actions, and turns a thrown
 * error into an error notice. `work` gets a function to update the progress line.
 */
export async function run(label: string, work: (progress: (text: string, done?: number, total?: number) => void) => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  document.body.classList.add("busy");
  const bar = $<HTMLProgressElement>("#progress");
  const cancel = $<HTMLButtonElement>("#cancel");
  const setProgress = (text: string, done?: number, total?: number) => {
    $("#status").textContent = text;
    if (total) {
      bar.max = total;
      bar.value = done ?? 0;
    } else {
      bar.removeAttribute("value"); // indeterminate
    }
  };
  setProgress(label);
  bar.hidden = cancel.hidden = false;
  cancel.disabled = false;
  $<HTMLButtonElement>("#primary").disabled = true;
  try {
    await work(setProgress);
  } catch (e) {
    notice("error", errorText(e));
  } finally {
    busy = false;
    document.body.classList.remove("busy");
    bar.hidden = cancel.hidden = true;
    setFooter(current.status, current.primary);
  }
}

let cancelRequested = false;
export const wasCanceled = () => cancelRequested;
export const resetCancel = () => (cancelRequested = false);

export function initFooter(): void {
  $("#primary").addEventListener("click", () => void current.primary.run());
  $("#cancel").addEventListener("click", () => {
    cancelRequested = true;
    $<HTMLButtonElement>("#cancel").disabled = true;
    void Cancel();
  });
}

// ---- file intake ---------------------------------------------------------------

const COLORS = ["#0b6e69", "#b4572a", "#5b5fa8", "#8a6d00", "#a23b72", "#2f7d32", "#3d6fb4", "#6b5b4b"];
const colorOf = new Map<string, string>();
let colorSeq = 0;

export function fileColor(id: string): string {
  let c = colorOf.get(id);
  if (!c) colorOf.set(id, (c = COLORS[colorSeq++ % COLORS.length]));
  return c;
}

/** Forgets files on the Go side and frees their thumbnails. */
export function dropFiles(ids: string[]): void {
  for (const id of ids) {
    thumbs.release(id);
    colorOf.delete(id);
  }
  if (ids.length) void Forget(ids);
}

function askPassword(name: string, wrong: boolean): Promise<string | null> {
  const dlg = $<HTMLDialogElement>("#pw");
  const input = $<HTMLInputElement>("#pw-input");
  $("#pw-file").textContent = name;
  $("#pw-error").textContent = wrong ? "That password did not work. Try again." : "";
  input.value = "";
  dlg.returnValue = "cancel"; // Esc closes without a button: treat as skip
  // Not a submit button: Enter in the password box must mean Unlock, not Skip.
  $("#pw-skip").onclick = () => dlg.close("cancel");
  dlg.showModal();
  input.focus();
  return new Promise((resolve) => {
    dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok" ? input.value : null), { once: true });
  });
}

/** Turns raw FileInfos into usable files: reports errors, asks for passwords, registers thumbnails. */
export async function intake(infos: FileInfo[]): Promise<FileInfo[]> {
  const ok: FileInfo[] = [];
  for (let f of infos) {
    let password = "";
    for (let wrong = false; f.needsPassword; wrong = true) {
      const pw = await askPassword(f.name, wrong);
      if (pw === null) {
        void Forget([f.id]);
        f = { ...f, needsPassword: false, error: "Skipped: password not entered." } as FileInfo;
        break;
      }
      password = pw;
      f = await Unlock(f.id, pw);
    }
    if (f.error) {
      notice("error", `${f.name}: ${f.error}`);
      continue;
    }
    thumbs.register(f.id, f.size, password);
    ok.push(f);
  }
  return ok;
}

export async function openDialog(): Promise<FileInfo[]> {
  try {
    return await intake(await OpenPDFs());
  } catch (e) {
    notice("error", errorText(e));
    return [];
  }
}

export async function addPaths(paths: string[]): Promise<FileInfo[]> {
  try {
    return await intake(await AddPaths(paths));
  } catch (e) {
    notice("error", errorText(e));
    return [];
  }
}

/** The empty state shown by every tool before a file is added. */
export function dropZone(text: string, buttonLabel: string, onOpen: () => void): HTMLElement {
  return h("div", { className: "drop" }, h("strong", {}, text), button(buttonLabel, onOpen));
}
