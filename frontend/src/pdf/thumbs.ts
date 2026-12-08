// pdf.js thumbnails, fully local: worker + CMaps + standard fonts + wasm decoders are
// served by the Wails asset server. pdf.js 6.5 contains no eval/new Function at all,
// so the CSP has no 'unsafe-eval'. Pages are drawn to a canvas only: no text layer and
// no annotation layer, so nothing from inside a PDF ever becomes HTML or a link.
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const COMMON = {
  cMapUrl: "/pdfjs/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/pdfjs/standard_fonts/",
  wasmUrl: "/pdfjs/wasm/",
  iccUrl: "/pdfjs/iccs/",
  enableXfa: false,
  verbosity: 0,
};

/** Range chunk: Wails buffers every response in Go memory, so keep single responses small. */
const CHUNK = 256 * 1024;
/** Thumbnail width in device pixels (cells are about 130 CSS px wide). */
const WIDTH = 264;

/**
 * Reads byte ranges of /pdf/<id> on demand. Unlike pdf.js' built-in url loading this
 * never issues an un-ranged GET (which Wails would answer by buffering the whole file).
 */
class FileRangeTransport extends pdfjs.PDFDataRangeTransport {
  #url: string;
  #ac = new AbortController();
  constructor(url: string, length: number) {
    super(length, null);
    this.#url = url;
  }
  override requestDataRange(begin: number, end: number): void {
    fetch(this.#url, { headers: { Range: `bytes=${begin}-${end - 1}` }, signal: this.#ac.signal })
      .then((r) => {
        if (r.status !== 206) throw new Error(`range request failed: ${r.status}`);
        return r.arrayBuffer();
      })
      .then((buf) => this.onDataRange(begin, new Uint8Array(buf)))
      .catch((e) => {
        if (e?.name !== "AbortError") console.error(e);
      });
  }
  override abort(): void {
    this.#ac.abort();
  }
}

interface Source {
  size: number;
  password: string;
  task?: pdfjs.PDFDocumentLoadingTask;
  urls: Map<number, string>; // page -> blob URL
}

interface Job {
  id: string;
  page: number;
  wanted: () => boolean;
  resolve: (url: string | null) => void;
}

const sources = new Map<string, Source>();
const queue: Job[] = [];
let busy = false;

/** Makes file `id` available for thumbnails. */
export function register(id: string, size: number, password: string): void {
  sources.set(id, { size, password, urls: new Map() });
}

/** Frees the document and every thumbnail of file `id`. */
export function release(id: string): void {
  const s = sources.get(id);
  if (!s) return;
  sources.delete(id);
  for (const u of s.urls.values()) URL.revokeObjectURL(u);
  void s.task?.destroy();
}

/**
 * Resolves with the blob URL of a page thumbnail, or null when it was no longer wanted
 * (scrolled away, file removed) or could not be drawn. One page is rendered at a time,
 * most recently requested first.
 */
export function thumb(id: string, page: number, wanted: () => boolean): Promise<string | null> {
  const hit = sources.get(id)?.urls.get(page);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    queue.push({ id, page, wanted, resolve });
    void pump();
  });
}

async function pump(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    for (let job = queue.pop(); job; job = queue.pop()) {
      const src = sources.get(job.id);
      if (!src || !job.wanted()) {
        job.resolve(null);
        continue;
      }
      try {
        const url = src.urls.get(job.page) ?? (await render(src, job.id, job.page));
        if (sources.get(job.id) === src) {
          src.urls.set(job.page, url);
          job.resolve(url);
        } else {
          URL.revokeObjectURL(url); // released while rendering
          job.resolve(null);
        }
      } catch (e) {
        console.error("thumbnail", job.id, job.page, e);
        job.resolve(null);
      }
    }
  } finally {
    busy = false;
  }
}

/** Draws one page; `scale` gets the unscaled page size in points. The caller releases the canvas. */
async function draw(src: Source, id: string, pageNo: number, scale: (w: number, h: number) => number): Promise<HTMLCanvasElement> {
  src.task ??= pdfjs.getDocument({
    ...COMMON,
    range: new FileRangeTransport(`/pdf/${id}`, src.size),
    rangeChunkSize: CHUNK,
    disableAutoFetch: true,
    disableStream: true,
    password: src.password,
  });
  const doc = await src.task.promise;
  const page = await doc.getPage(pageNo);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: scale(base.width, base.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, intent: "display", annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
    return canvas;
  } finally {
    page.cleanup();
  }
}

async function render(src: Source, id: string, pageNo: number): Promise<string> {
  const canvas = await draw(src, id, pageNo, (w, h) => WIDTH / Math.max(w, h));
  const blob = await new Promise<Blob>((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error("toBlob failed"))), "image/jpeg", 0.8),
  );
  canvas.width = canvas.height = 0; // release the bitmap now; only the small JPEG is kept
  return URL.createObjectURL(blob);
}

/** Raw pixels of a page at `dpi`; used by the end-to-end tests to compare image quality. */
export async function pixels(id: string, pageNo: number, dpi: number): Promise<ImageData> {
  const src = sources.get(id);
  if (!src) throw new Error(`unknown file ${id}`);
  const canvas = await draw(src, id, pageNo, () => dpi / 72);
  const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 0;
  return data;
}
