// Summarises Chromium net-logs (--log-net-log): per file, the non-app URLs requested and
// every host name the network service tried to resolve/connect to.
//   node netlog-summary.mjs <dir>
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.argv[2];
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const s = readFileSync(join(dir, f), "utf8");
  const urls = new Map();
  for (const m of s.matchAll(/"url":"([^"]+)"/g)) {
    if (m[1].startsWith("http://wails.localhost/") || m[1].startsWith("blob:") || m[1].startsWith("data:")) continue;
    const u = m[1].replace(/\?.*/, "?...");
    urls.set(u, (urls.get(u) ?? 0) + 1);
  }
  const hosts = new Set();
  for (const m of s.matchAll(/"host":"([^"]+)"/g)) hosts.add(m[1].replace(/^https?:\/\//, "").replace(/:\d+$/, ""));
  hosts.delete("wails.localhost");
  const app = (s.match(/"url":"http:\/\/wails\.localhost\//g) ?? []).length;
  console.log(`${f.padEnd(24)} appRequests=${String(app).padEnd(3)} foreignUrls=${urls.size} hostsResolved=[${[...hosts].join(", ")}]`);
  for (const [u, n] of urls) console.log(`    ${n}x ${u}`);
}
