// Tell IndexNow engines (Bing and partners; not Google) which pages changed.
// The key is public by design: it must be served at https://hidyapp.com/<key>.txt
// Usage: node scripts/indexnow.mjs          -> URLs from .seo-run.json (today's run)
//        node scripts/indexnow.mjs --all    -> every URL in public/sitemap.xml
import fs from "node:fs";

const KEY = "f9383587eddb8a953178e247f0162a3a";
const HOST = "hidyapp.com";
let urls;
if (process.argv.includes("--all")) {
  urls = [...fs.readFileSync("public/sitemap.xml", "utf8").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
} else {
  const run = JSON.parse(fs.readFileSync(".seo-run.json", "utf8"));
  urls = [run.url, ...(run.links_from || [])].filter(Boolean).map((u) => new URL(u, `https://${HOST}`).href);
}
urls = [...new Set(urls)].filter((u) => new URL(u).host === HOST);
if (!urls.length) { console.log("IndexNow: nothing to submit"); process.exit(0); }
const r = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: urls }),
  signal: AbortSignal.timeout(30000),
});
console.log(`IndexNow: ${urls.length} URL -> HTTP ${r.status}`);
if (r.status !== 200 && r.status !== 202) process.exit(1);
