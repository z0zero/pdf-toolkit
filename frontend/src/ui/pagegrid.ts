// A grid of page thumbnails used by Merge (reorder / rotate / remove) and Rotate (select).
// Thumbnails render lazily when a cell comes near the viewport.
// Mouse: drag to reorder (pointer events, not HTML5 drag-and-drop, which the host uses for
// file drops). Keyboard: arrows move focus, Alt+arrows move the page, Delete removes,
// R rotates, Space/Enter selects.
import { norm } from "../lib/format";
import * as thumbs from "../pdf/thumbs";
import { h, iconButton } from "./shell";

export interface Cell {
  key: string; // unique and stable for the life of the cell
  fileId: string;
  page: number; // 1-based page in the file
  width: number; // visual page size in points
  height: number;
  turn: number; // extra clockwise turn chosen by the user
  label: string; // short text under the thumbnail
  name: string; // accessible name, e.g. "Page 3 of report.pdf"
  color?: string; // file colour dot
  selected?: boolean;
}

export interface GridOptions {
  mode: "reorder" | "select";
  scrollRoot: HTMLElement;
  onMove?: (from: number, to: number) => void;
  onRemove?: (index: number) => void;
  onRotate?: (index: number) => void;
  onToggle?: (index: number, range: boolean) => void;
}

const DRAG_THRESHOLD = 6;

export class PageGrid {
  readonly root: HTMLElement;
  #cells: Cell[] = [];
  #els = new Map<string, HTMLElement>();
  #io: IntersectionObserver;
  #focus = 0;
  #drag: { from: number; startX: number; startY: number; active: boolean; target: number } | null = null;

  constructor(private opts: GridOptions) {
    const select = opts.mode === "select";
    this.root = h("div", {
      className: `grid ${opts.mode}`,
      aria: select ? { role: "listbox", multiselectable: "true", label: "Pages" } : { role: "list", label: "Pages in output order" },
    });
    this.#io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const el = e.target as HTMLElement;
        el.dataset.near = e.isIntersecting ? "1" : "";
        if (e.isIntersecting) this.#load(el);
      }
    }, { root: opts.scrollRoot, rootMargin: "400px 0px" });
    this.root.addEventListener("keydown", (e) => this.#key(e));
    this.root.addEventListener("focusin", (e) => {
      const el = this.#cellAt(e.target);
      if (el) this.#focus = this.#index(el); // keep the roving tab stop where focus really is
    });
    this.root.addEventListener("click", (e) => this.#click(e));
    if (opts.mode === "reorder") {
      this.root.addEventListener("pointerdown", (e) => this.#down(e));
      this.root.addEventListener("pointermove", (e) => this.#moveDrag(e));
      this.root.addEventListener("pointerup", (e) => this.#up(e));
      this.root.addEventListener("pointercancel", () => this.#endDrag());
    }
  }

  /** Renders the cells. Existing elements (and their thumbnails) are reused by key. */
  set(cells: Cell[]): void {
    const hadFocus = this.root.contains(document.activeElement) && document.activeElement?.classList.contains("pg");
    this.#cells = cells;
    const keep = new Set(cells.map((c) => c.key));
    for (const [key, el] of this.#els) {
      if (!keep.has(key)) {
        this.#io.unobserve(el);
        this.#els.delete(key);
      }
    }
    this.#focus = Math.min(this.#focus, Math.max(0, cells.length - 1));
    const els = cells.map((c, i) => this.#update(c, i));
    this.root.replaceChildren(...els);
    if (hadFocus) els[this.#focus]?.focus();
  }

  focus(index: number): void {
    this.#focus = Math.max(0, Math.min(index, this.#cells.length - 1));
    for (const [i, c] of this.#cells.entries()) this.#els.get(c.key)!.tabIndex = i === this.#focus ? 0 : -1;
    const el = this.#els.get(this.#cells[this.#focus]?.key);
    el?.focus();
    el?.scrollIntoView({ block: "nearest" });
  }

  destroy(): void {
    this.#io.disconnect();
    this.root.remove();
  }

  #update(c: Cell, index: number): HTMLElement {
    let el = this.#els.get(c.key);
    if (!el) {
      el = this.#create(c);
      this.#els.set(c.key, el);
      this.#io.observe(el);
    }
    const select = this.opts.mode === "select";
    el.dataset.index = String(index);
    el.tabIndex = index === this.#focus ? 0 : -1;
    const turned = norm(c.turn) ? `, turned ${norm(c.turn)}°` : "";
    el.setAttribute("aria-label", `${c.name}${turned}${select ? "" : `, position ${index + 1} of ${this.#cells.length}`}`);
    if (select) el.setAttribute("aria-selected", String(!!c.selected));
    (el.querySelector(".sheet")!.firstElementChild as HTMLElement).style.rotate = `${norm(c.turn)}deg`;
    el.querySelector(".label span:last-child")!.textContent = c.label;
    return el;
  }

  #create(c: Cell): HTMLElement {
    const ph = h("span", { className: `ph ${c.width > c.height ? "wide" : "tall"}` });
    ph.style.aspectRatio = `${c.width} / ${c.height}`;
    const label = h("span", { className: "label" });
    if (c.color) {
      const dot = h("span", { className: "dot" });
      dot.style.background = c.color;
      label.append(dot);
    }
    label.append(h("span", {}, c.label));
    const meta = h("div", { className: "meta" }, label);
    if (this.opts.mode === "reorder") {
      meta.append(h("span", { className: "acts" },
        iconButton("⟳", "Rotate page", () => this.opts.onRotate?.(this.#index(el))),
        iconButton("✕", "Remove page", () => this.opts.onRemove?.(this.#index(el))),
      ));
    }
    const el: HTMLElement = h("div", {
      className: "pg",
      aria: { role: this.opts.mode === "select" ? "option" : "listitem" },
      data: { file: c.fileId, page: String(c.page) },
    }, h("div", { className: "sheet" }, ph), meta);
    for (const b of el.querySelectorAll("button")) b.tabIndex = -1; // reachable by keys on the cell
    return el;
  }

  #index(el: HTMLElement): number {
    return Number(el.dataset.index);
  }

  #load(el: HTMLElement): void {
    if (el.dataset.thumb) return;
    el.dataset.thumb = "loading";
    void thumbs.thumb(el.dataset.file!, Number(el.dataset.page), () => el.isConnected && el.dataset.near === "1").then((url) => {
      const old = el.querySelector(".sheet")!.firstElementChild as HTMLElement;
      if (!url) {
        if (el.isConnected && el.dataset.near === "1") {
          old.classList.add("failed"); // could not be drawn: keep the placeholder
          el.dataset.thumb = "failed";
        } else {
          delete el.dataset.thumb; // skipped while off-screen: try again when it returns
        }
        return;
      }
      const img = h("img", { src: url, alt: "", draggable: false });
      img.style.rotate = old.style.rotate;
      old.replaceWith(img);
      el.dataset.thumb = "done";
    });
  }

  // ---- mouse -------------------------------------------------------------------

  #cellAt(target: EventTarget | null): HTMLElement | null {
    return target instanceof Element ? target.closest<HTMLElement>(".pg") : null;
  }

  #click(e: MouseEvent): void {
    const el = this.#cellAt(e.target);
    if (!el || (e.target as Element).closest("button")) return;
    this.#focus = this.#index(el);
    if (this.opts.mode === "select") this.opts.onToggle?.(this.#focus, e.shiftKey);
    this.focus(this.#focus);
  }

  #down(e: PointerEvent): void {
    const el = this.#cellAt(e.target);
    if (!el || e.button !== 0 || (e.target as Element).closest("button")) return;
    this.#drag = { from: this.#index(el), startX: e.clientX, startY: e.clientY, active: false, target: -1 };
  }

  #moveDrag(e: PointerEvent): void {
    const d = this.#drag;
    if (!d) return;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD) return;
      d.active = true;
      this.root.setPointerCapture(e.pointerId);
      this.#els.get(this.#cells[d.from].key)!.classList.add("dragging");
    }
    this.#mark(-1);
    const over = this.#cellAt(document.elementFromPoint(e.clientX, e.clientY));
    if (over) {
      const r = over.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      d.target = this.#index(over) + (after ? 1 : 0);
      this.#mark(this.#index(over), after);
    }
    // scroll when the pointer is near the top or bottom edge
    const box = this.opts.scrollRoot.getBoundingClientRect();
    if (e.clientY < box.top + 40) this.opts.scrollRoot.scrollBy(0, -20);
    else if (e.clientY > box.bottom - 40) this.opts.scrollRoot.scrollBy(0, 20);
  }

  #up(e: PointerEvent): void {
    const d = this.#drag;
    if (d?.active && d.target >= 0) {
      // target is an insertion point (0..n); convert to the final index of the moved item
      const to = d.target > d.from ? d.target - 1 : d.target;
      if (to !== d.from) this.opts.onMove?.(d.from, to);
      e.preventDefault();
    }
    this.#endDrag();
  }

  #endDrag(): void {
    this.#mark(-1);
    for (const el of this.root.querySelectorAll(".dragging")) el.classList.remove("dragging");
    this.#drag = null;
  }

  #mark(index: number, after = false): void {
    for (const el of this.root.querySelectorAll(".before, .after")) el.classList.remove("before", "after");
    if (index >= 0) this.#els.get(this.#cells[index].key)!.classList.add(after ? "after" : "before");
  }

  // ---- keyboard ----------------------------------------------------------------

  #key(e: KeyboardEvent): void {
    const el = this.#cellAt(e.target);
    if (!el || (e.target as Element).closest("button")) return;
    const i = this.#index(el);
    const last = this.#cells.length - 1;
    const reorder = this.opts.mode === "reorder";
    let handled = true;
    if (e.altKey && reorder && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      const to = i + (e.key === "ArrowLeft" ? -1 : 1);
      if (to >= 0 && to <= last) {
        this.#focus = to;
        this.opts.onMove?.(i, to);
        this.focus(to);
      }
    } else if (e.key === "ArrowLeft") this.focus(i - 1);
    else if (e.key === "ArrowRight") this.focus(i + 1);
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") this.focus(i + (e.key === "ArrowUp" ? -1 : 1) * this.#columns());
    else if (e.key === "Home") this.focus(0);
    else if (e.key === "End") this.focus(last);
    else if (e.key === "Delete" && reorder) {
      this.opts.onRemove?.(i);
      this.focus(Math.min(i, this.#cells.length - 1));
    } else if ((e.key === "r" || e.key === "R") && reorder && !e.ctrlKey) this.opts.onRotate?.(i);
    else if ((e.key === " " || e.key === "Enter") && !reorder) this.opts.onToggle?.(i, e.shiftKey);
    else handled = false;
    if (handled) e.preventDefault();
  }

  #columns(): number {
    const first = this.root.firstElementChild as HTMLElement | null;
    if (!first) return 1;
    let n = 0;
    for (const el of this.root.children as HTMLCollectionOf<HTMLElement>) {
      if (el.offsetTop !== first.offsetTop) break;
      n++;
    }
    return Math.max(1, n);
  }
}
