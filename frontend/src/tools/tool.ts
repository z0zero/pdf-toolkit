import type { FileInfo, Primary } from "../ui/shell";

/** One of the three views. The shell shows `root` and asks `footer()` after every change. */
export interface Tool {
  root: HTMLElement;
  /** Files opened by a drop or injected by tests. */
  add(files: FileInfo[]): void;
  footer(): { status: string; primary: Primary };
}
