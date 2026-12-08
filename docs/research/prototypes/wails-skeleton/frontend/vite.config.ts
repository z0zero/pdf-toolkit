import { defineConfig, type Plugin } from "vitest/config";

// Content-Security-Policy is injected only into the production index.html
// (the Vite dev server needs inline styles + a websocket for HMR).
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'", // wasm: pdf.js JPX/JBIG2/ICC decoders
  "worker-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "font-src 'self' data: blob:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "object-src 'none'",
].join("; ");

const cspPlugin = (): Plugin => ({
  name: "inject-csp",
  apply: "build",
  transformIndexHtml: (html) =>
    html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}"/>`),
});

export default defineConfig({
  plugins: [cspPlugin()],
  build: { target: "chrome120", sourcemap: false, chunkSizeWarningLimit: 2000 },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
