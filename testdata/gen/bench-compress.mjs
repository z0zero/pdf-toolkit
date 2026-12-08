// node bench.mjs <configs: name:dpi:q,...> [fixtures,comma] [runs]  -> results-<tag>.json + markdown table on stdout
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
const S = resolve(HERE, '..');
const Q = `${S}/qpdf-native/qpdf-12.4.3-msvc64/bin/qpdf.exe`;
const EXE = `${HERE}/pdfcompress.exe`;
const FX = `${S}/spike-compress/fixtures`;
const configs = (process.argv[2] ?? 'rec:150:75').split(',').map((c) => { const [name, dpi, q] = c.split(':'); return { name, dpi, q }; });
const fixtures = (process.argv[3] && process.argv[3] !== '-' ? process.argv[3] : 'text,photos,photos300,png,scan,mixed,optimized,edge,realphoto,scanreal').split(',');
const runs = +(process.argv[4] ?? 5);
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
mkdirSync(`${HERE}/out`, { recursive: true });
const rows = [];
for (const f of fixtures) for (const c of configs) {
  const inp = existsSync(f) ? f : `${FX}/${f}.pdf`; const name = f.replace(/.*[\\/]/, '').replace(/\.pdf$/, '');
  const out = `${HERE}/out/${name}.${c.name}.pdf`;
  const wall = [], go = [], qp = []; let last;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    const r = spawnSync(EXE, ['-qpdf', Q, '-dpi', c.dpi, '-quality', c.q, inp, out], { encoding: 'utf8' });
    wall.push(performance.now() - t);
    try { last = JSON.parse(r.stdout); } catch { last = { error: r.stderr || r.stdout, stats: {} }; }
    go.push(last.goPeakMB ?? 0); qp.push(last.stats?.QpdfPeakMB ?? 0);
  }
  const st = last.stats;
  const chk = spawnSync(Q, ['--check', out], { encoding: 'utf8' }).status;
  let v = {};
  if (!process.env.NOVERIFY) { const r = spawnSync('node', ['verify.mjs', inp, out], { cwd: `${S}/spike-compress`, encoding: 'utf8', maxBuffer: 1 << 26 }); try { v = JSON.parse(r.stdout); } catch { v = { err: (r.stderr || '').slice(0, 200) }; } }
  const row = { fixture: name, cfg: `${c.name} ${c.dpi}/${c.q}`, inKB: Math.round(st.InSize / 1024), outKB: Math.round(st.OutSize / 1024), ratio: +(st.OutSize / st.InSize).toFixed(3),
    wallMs: Math.round(med(wall)), minMs: Math.round(Math.min(...wall)), maxMs: Math.round(Math.max(...wall)), dumpMs: st.DumpMs, imgMs: st.ImageMs, writeMs: st.WriteMs, checkMs: st.CheckMs,
    goPeakMB: Math.round(Math.max(...go)), qpdfPeakMB: Math.round(Math.max(...qp)), mode: st.Mode, images: `${st.Recompressed}/${st.Images} (ds ${st.Downsampled}, placed ${st.Placed})`,
    skipped: Object.entries(st.Skipped ?? {}).map(([k, n]) => `${k}x${n}`).join(' '), check: chk,
    parse: v.parse ? `${v.parse.pdfjs ? 'Y' : 'N'}/${v.parse.mupdf ? 'Y' : 'N'}/${v.parse.pdflib ? 'Y' : 'N'}` : '-', text: v.parse ? `${v.textSamePdfjs ? 'Y' : 'N'}/${v.textSameMupdf ? 'Y' : 'N'}` : '-', geom: v.parse ? (v.pageGeomSame ? 'Y' : 'N') : '-',
    psnr96: v.psnr96min ?? '-', psnr200: v.psnr200min ?? '-', error: last.error };
  rows.push(row); console.error(JSON.stringify(row));
}
const tag = process.env.TAG ?? 'run';
writeFileSync(`${HERE}/results-${tag}.json`, JSON.stringify(rows, null, 1));
const cols = ['fixture', 'cfg', 'inKB', 'outKB', 'ratio', 'wallMs', 'imgMs', 'goPeakMB', 'qpdfPeakMB', 'mode', 'images', 'skipped', 'check', 'parse', 'text', 'geom', 'psnr96', 'psnr200'];
console.log(`| ${cols.join(' | ')} |\n|${cols.map(() => '---').join('|')}|`);
for (const r of rows) console.log(`| ${cols.map((c) => r[c] ?? '').join(' | ')} |`);
