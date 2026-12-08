// Shared codec helpers (Node). mozjpeg WASM (@jsquash/jpeg) is the same binary a browser would load.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

if (!globalThis.ImageData) {
  globalThis.ImageData = class ImageData {
    constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
  };
}

let encMod, decMod;
export async function initJpeg() {
  if (encMod) return;
  const enc = await import('@jsquash/jpeg/encode.js');
  const dec = await import('@jsquash/jpeg/decode.js');
  const encWasm = await WebAssembly.compile(readFileSync(require.resolve('@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm')));
  const decWasm = await WebAssembly.compile(readFileSync(require.resolve('@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm')));
  await enc.init(encWasm);
  await dec.init(decWasm);
  encMod = enc.default; decMod = dec.default;
}
/** rgba: Uint8ClampedArray RGBA. gray=true -> 1-component JPEG. */
export async function encodeJpeg(rgba, width, height, quality, gray = false, extra = {}) {
  await initJpeg();
  const buf = await encMod({ data: rgba, width, height }, { quality, color_space: gray ? 1 : 3, ...extra });
  return new Uint8Array(buf);
}
export async function decodeJpeg(bytes) {
  await initJpeg();
  const r = await decMod(bytes);
  return { data: r.data, width: r.width, height: r.height };
}

/** Area-average (box) downsample of RGBA. Good quality for reduction; trivially portable to browser/worker. */
export function boxDownsample(src, sw, sh, dw, dh) {
  const dst = new Uint8ClampedArray(dw * dh * 4);
  const xr = sw / dw, yr = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * yr), y1 = Math.max(y0 + 1, Math.min(sh, Math.floor((y + 1) * yr)));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * xr), x1 = Math.max(x0 + 1, Math.min(sw, Math.floor((x + 1) * xr)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * sw + x0) * 4;
        for (let xx = x0; xx < x1; xx++, i += 4) { r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; n++; }
      }
      const o = (y * dw + x) * 4;
      dst[o] = r / n; dst[o + 1] = g / n; dst[o + 2] = b / n; dst[o + 3] = a / n;
    }
  }
  return dst;
}

/** Parse JPEG SOF to get {width,height,components,progressive, adobe} without decoding. */
export function jpegInfo(b) {
  let i = 2, adobe = false;
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  while (i + 4 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xd0 && m <= 0xd9) { i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (m === 0xee) adobe = true;
    if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) {
      return { precision: b[i + 4], height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], components: b[i + 9], progressive: m === 0xc2, adobe };
    }
    i += 2 + len;
  }
  return null;
}
