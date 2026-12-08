// pdf.js thumbnails, fully local: worker + CMaps + standard fonts + wasm decoders are
// served by the Wails asset server. pdf.js 6.5 contains no eval/new Function at all
// (the old `isEvalSupported` option no longer exists), so the CSP has no 'unsafe-eval'.
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type OpenMode = "transport" | "range" | "fetch" | "base64";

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

export interface OpenArgs {
  id: string;
  size: number;
  mode?: OpenMode;
  /** benchmark only: returns the whole file as base64 */
  readBase64?: (id: string) => Promise<string>;
}

export async function openPdf({ id, size, mode = "transport", readBase64 }: OpenArgs): Promise<pdfjs.PDFDocumentProxy> {
  const url = `/pdf/${id}`;
  switch (mode) {
    case "transport":
      return pdfjs.getDocument({
        ...COMMON,
        range: new FileRangeTransport(url, size),
        rangeChunkSize: CHUNK,
        disableAutoFetch: true,
        disableStream: true,
      }).promise;
    case "range": // pdf.js built-in: first request is an un-ranged GET
      return pdfjs.getDocument({ ...COMMON, url, rangeChunkSize: CHUNK, disableAutoFetch: true, disableStream: true })
        .promise;
    case "fetch": {
      const data = await (await fetch(url)).arrayBuffer();
      return pdfjs.getDocument({ ...COMMON, data }).promise;
    }
    case "base64": {
      const b64 = await readBase64!(id);
      const bin = atob(b64);
      const data = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
      return pdfjs.getDocument({ ...COMMON, data }).promise;
    }
  }
}

/** Renders one page to a JPEG blob URL of `widthPx` device pixels. */
export async function renderThumb(doc: pdfjs.PDFDocumentProxy, pageNo: number, widthPx: number): Promise<string> {
  const page = await doc.getPage(pageNo);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: widthPx / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, intent: "display", annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
    const blob = await new Promise<Blob>((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error("toBlob failed"))), "image/jpeg", 0.8),
    );
    canvas.width = canvas.height = 0; // release the bitmap now; only the small JPEG is kept
    return URL.createObjectURL(blob);
  } finally {
    page.cleanup();
  }
}

/**
 * Lazy thumbnail grid: one placeholder per page, rendered when it comes near the
 * viewport (IntersectionObserver), strictly one render at a time, nearest-first.
 */
export class ThumbGrid {
  rendered = 0;
  onRendered?: (count: number) => void;
  #queue: HTMLElement[] = [];
  #busy = false;
  #io: IntersectionObserver;
  #urls: string[] = [];

  constructor(
    private root: HTMLElement,
    private doc: pdfjs.PDFDocumentProxy,
    private widthPx = 228,
    scrollRoot: HTMLElement | null = null,
  ) {
    this.#io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const el = e.target as HTMLElement;
          if (e.isIntersecting && !el.dataset.state) {
            el.dataset.state = "queued";
            this.#queue.push(el);
          } else if (!e.isIntersecting && el.dataset.state === "queued") {
            delete el.dataset.state; // scrolled past before its turn: drop it
            this.#queue = this.#queue.filter((q) => q !== el);
          }
        }
        void this.#pump();
      },
      { root: scrollRoot, rootMargin: "300px 0px" },
    );
  }

  mount(pages: number): void {
    const frag = document.createDocumentFragment();
    for (let p = 1; p <= pages; p++) {
      const el = document.createElement("div");
      el.className = "thumb";
      el.dataset.page = String(p);
      const ph = document.createElement("span");
      ph.className = "ph";
      el.append(ph, String(p));
      frag.append(el);
    }
    this.root.replaceChildren(frag);
    for (const el of this.root.children) this.#io.observe(el);
  }

  /** Benchmark helper: queue every page regardless of visibility. */
  renderAll(): void {
    for (const el of this.root.children as HTMLCollectionOf<HTMLElement>) {
      if (!el.dataset.state) {
        el.dataset.state = "queued";
        this.#queue.push(el);
      }
    }
    void this.#pump();
  }

  async #pump(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      for (let el = this.#queue.shift(); el; el = this.#queue.shift()) {
        el.dataset.state = "rendering";
        try {
          const url = await renderThumb(this.doc, Number(el.dataset.page), this.widthPx);
          this.#urls.push(url);
          const img = new Image();
          img.src = url;
          img.alt = `page ${el.dataset.page}`;
          el.firstElementChild!.replaceWith(img);
          el.dataset.state = "done";
          this.#io.unobserve(el);
          this.rendered++;
          this.onRendered?.(this.rendered);
        } catch (e) {
          el.dataset.state = "error";
          console.error("thumb", el.dataset.page, e);
        }
      }
    } finally {
      this.#busy = false;
    }
  }

  destroy(): void {
    this.#io.disconnect();
    this.#queue = [];
    for (const u of this.#urls) URL.revokeObjectURL(u);
    this.root.replaceChildren();
    void this.doc.loadingTask.destroy();
  }
}
