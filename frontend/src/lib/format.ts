// Pure helpers: no DOM, no Wails. Unit-tested with Vitest.

/** "1.4 MB", "257 KB", "12 B" */
export function bytes(n: number): string {
  if (n >= 1048576) return `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** Whole percent saved going from `before` to `after` bytes. */
export function saved(before: number, after: number): string {
  return before > 0 ? `${Math.round((1 - after / before) * 100)}%` : "0%";
}

/** "report.pdf" + "-merged" -> "report-merged.pdf" */
export function outputName(name: string, suffix: string): string {
  return `${name.replace(/\.pdf$/i, "")}${suffix}.pdf`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Clockwise turn normalised to 0, 90, 180 or 270. */
export function norm(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Orientation of a page of the given visual size after an extra clockwise turn. */
export function orientation(width: number, height: number, turn = 0): "P" | "L" | "S" {
  if (norm(turn) % 180 !== 0) [width, height] = [height, width];
  if (width > height + 0.5) return "L";
  if (height > width + 0.5) return "P";
  return "S";
}
