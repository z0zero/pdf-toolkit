// prints engine versions
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const man = (p) => ({ instantiateWasm: (imports, cb) => { WebAssembly.instantiate(readFileSync(p), imports).then((r) => cb(r.instance, r.module)); return {}; } });
const run = async (label, factory, wasm, args, manual) => { const out = []; try { const m = await factory({ wasmBinary: readFileSync(wasm), locateFile: () => wasm, noInitialRun: true, print: (s) => out.push(s), printErr: (s) => out.push(s), ...(manual ? man(wasm) : {}) }); try { m.callMain(args); } catch (e) {} } catch (e) { out.push('ERR ' + e); } console.log(label, '=>', out.join(' / ').slice(0, 1500)); };
await run('gs-okathira', (await import('@okathira/ghostpdl-wasm')).default, require.resolve('@okathira/ghostpdl-wasm/gs.wasm'), ['--version']);
await run('gs-jspawn', require('@jspawn/ghostscript-wasm/gs.js'), require.resolve('@jspawn/ghostscript-wasm/gs.wasm'), ['--version'], true);
await run('qpdf-nes', (await import('@neslinesli93/qpdf-wasm')).default, require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm'), ['--version']);
await run('qpdf-jspawn', require('@jspawn/qpdf-wasm/qpdf.js'), require.resolve('@jspawn/qpdf-wasm/qpdf.wasm'), ['--version'], true);
await run('qpdf-nes help', (await import('@neslinesli93/qpdf-wasm')).default, require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm'), ['--help=--optimize-images']);
