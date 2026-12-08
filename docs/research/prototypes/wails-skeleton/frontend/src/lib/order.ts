// Pure page-order model for "Merge with page-level reorder". No DOM, no Wails:
// unit-tested with Vitest.

export interface PageRef {
  fileId: string;
  page: number; // 1-based page number in the source file
}

/** Initial order: all pages of all files, in file order. */
export function initialOrder(files: { id: string; pages: number }[]): PageRef[] {
  return files.flatMap((f) => Array.from({ length: f.pages }, (_, i) => ({ fileId: f.id, page: i + 1 })));
}

/** Move the item at `from` so that it ends up at index `to`. Returns a new array. */
export function move<T>(items: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length) throw new RangeError("index out of range");
  const out = items.slice();
  const [it] = out.splice(from, 1);
  out.splice(to, 0, it);
  return out;
}

/**
 * Collapse an order into qpdf `--pages` groups: consecutive pages of the same file
 * become one range ("3-7", descending "7-3" too), so 2000 pages in natural order
 * are one argument, not 2000.
 */
export function toQpdfGroups(order: readonly PageRef[]): { fileId: string; range: string }[] {
  const groups: { fileId: string; range: string }[] = [];
  let i = 0;
  while (i < order.length) {
    const fileId = order[i].fileId;
    const parts: string[] = [];
    while (i < order.length && order[i].fileId === fileId) {
      const a = order[i].page;
      let b = a;
      let step = 0;
      while (i + 1 < order.length && order[i + 1].fileId === fileId) {
        const d = order[i + 1].page - b;
        if ((d !== 1 && d !== -1) || (step !== 0 && d !== step)) break;
        step = d;
        b = order[++i].page;
      }
      parts.push(a === b ? `${a}` : `${a}-${b}`);
      i++;
    }
    groups.push({ fileId, range: parts.join(",") });
  }
  return groups;
}
