// Brings an install made with the "Deploy to Cloudflare" button up to date with the latest Hanbang.
// Run by .github/workflows/update.yml in your copy of the repo: node update.mjs <latest-hanbang-folder> <your-repo-folder>
// Every file is replaced with the latest version, except what belongs to your install:
// the Worker name and database in wrangler.jsonc, and local files such as .dev.vars.
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";

const [src, dst] = process.argv.slice(2);
if (!src || !dst) { console.error("usage: node update.mjs <latest> <repo>"); process.exit(2); }
const SKIP = new Set([".git", "node_modules", ".wrangler", ".dev.vars", "wrangler.jsonc", "stats"]);

let changed = 0;
function copyTree(rel) {
  for (const name of readdirSync(join(src, rel))) {
    if (SKIP.has(name) && rel === "") continue;
    if (name === ".git" || name === "node_modules") continue;
    const r = join(rel, name), from = join(src, r), to = join(dst, r);
    if (statSync(from).isDirectory()) { copyTree(r); continue; }
    const data = readFileSync(from);
    if (existsSync(to) && Buffer.compare(readFileSync(to), data) === 0) continue;
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, data);
    changed++;
  }
}
copyTree("");

// wrangler.jsonc: take the latest, then put back this install's Worker name and database.
const latest = readFileSync(join(src, "wrangler.jsonc"), "utf8");
const mine = existsSync(join(dst, "wrangler.jsonc")) ? readFileSync(join(dst, "wrangler.jsonc"), "utf8") : latest;
const pick = (text, re) => { const m = text.match(re); return m ? m[1] : null; };
const name = pick(mine, /"name"\s*:\s*"([^"]+)"/);
const dbName = pick(mine, /"database_name"\s*:\s*"([^"]+)"/);
const dbId = pick(mine, /"database_id"\s*:\s*"([^"]+)"/);
let merged = latest;
if (name) merged = merged.replace(/"name"\s*:\s*"[^"]+"/, `"name": "${name}"`);
if (dbName) merged = merged.replace(/"database_name"\s*:\s*"[^"]+"/, `"database_name": "${dbName}"`);
if (dbId) merged = /"database_id"/.test(merged)
  ? merged.replace(/"database_id"\s*:\s*"[^"]+"/, `"database_id": "${dbId}"`)
  : merged.replace(/("database_name"\s*:\s*"[^"]+")/, `$1, "database_id": "${dbId}"`);
if (merged !== mine) { writeFileSync(join(dst, "wrangler.jsonc"), merged); changed++; }

const v = JSON.parse(readFileSync(join(src, "package.json"), "utf8")).version;
console.log(changed ? `Updated ${changed} file(s) to Hanbang ${v}.` : `Already on the latest Hanbang (${v}).`);
