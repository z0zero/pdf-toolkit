import { spawnSync } from 'node:child_process';
import { statSync, writeFileSync } from 'node:fs';
const S = process.argv[2];
const Q = `${S}/qpdf-native/qpdf-12.4.3-msvc64/bin/qpdf.exe`;
const fx = n => `${S}/spike-compress/fixtures/${n}.pdf`;
const om = n => `${S}/spike-orient-merge/fx/${n}.pdf`;
const med = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
function run(args, n = 5) {
  const t = []; let last;
  for (let i = 0; i < n; i++) { const s = performance.now(); last = spawnSync(Q, args, { encoding: 'utf8' }); t.push(performance.now() - s); }
  return { ms: Math.round(med(t)), min: Math.round(Math.min(...t)), max: Math.round(Math.max(...t)), code: last.status, err: (last.stderr || '').trim().split('\n').slice(0, 2).join(' | ') };
}
const rows = [];
rows.push({ op: 'spawn --version', ...run(['--version'], 15) });
for (const f of ['text', 'photos', 'photos300', 'png', 'scan', 'mixed', 'optimized', 'edge']) {
  const inS = statSync(fx(f)).size;
  const variants = {
    structural: ['--object-streams=generate', '--recompress-flate', '--compression-level=9'],
    'img-q85': ['--object-streams=generate', '--recompress-flate', '--optimize-images', '--jpeg-quality=85'],
    'img-q75': ['--object-streams=generate', '--recompress-flate', '--optimize-images', '--jpeg-quality=75'],
    'img-q60': ['--object-streams=generate', '--recompress-flate', '--optimize-images', '--jpeg-quality=60'],
  };
  for (const [v, a] of Object.entries(variants)) {
    const out = `out/${f}.${v}.pdf`;
    const r = run([fx(f), ...a, out], 3);
    let o = 0; try { o = statSync(out).size } catch {}
    const chk = spawnSync(Q, ['--check', out], { encoding: 'utf8' });
    rows.push({ op: `compress ${f} ${v}`, inMB: +(inS / 1e6).toFixed(2), ratio: +(o / inS).toFixed(3), ...r, check: chk.status });
  }
}
// merge + rotate
rows.push({ op: 'merge big+text2000+annots+outlines', ...run(['--empty', '--pages', om('big'), om('text2000'), om('annots'), om('outlines'), '--', 'out/merged.pdf'], 5), outMB: 0 });
rows.at(-1).outMB = +(statSync('out/merged.pdf').size / 1e6).toFixed(2);
rows.push({ op: 'rotate +90 all (big)', ...run([om('big'), '--rotate=+90', 'out/rot.pdf'], 5) });
rows.push({ op: 'page count (scan 12MB)', ...run(['--show-npages', fx('scan')], 7) });
rows.push({ op: 'encrypted user-pw, no password', ...run([om('enc-user-qpdf-aes256'), 'out/enc.pdf'], 1) });
writeFileSync('results.json', JSON.stringify(rows, null, 1));
console.table(rows);
