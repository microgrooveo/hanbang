// Hanbang install stats (run by the distributor). Each Hanbang install may send one anonymous ping a day:
// a random install id, a country code and the version. No names, messages, keys or IP addresses are stored.
// GET /  → password page (STATS_KEY) with installs per country, active in the last 7 days, versions.
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS installs (id TEXT PRIMARY KEY, country TEXT NOT NULL, version TEXT NOT NULL, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, apps TEXT NOT NULL DEFAULT '')",
];
let ready = false;
async function init(env) { if (!ready) { await env.DB.batch(SCHEMA.map((q) => env.DB.prepare(q))); ready = true; } }
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "access-control-allow-origin": "*" } });

export default {
  async fetch(req, env) {
    await init(env);
    const url = new URL(req.url);
    if (url.pathname === "/ping" && req.method === "POST") {
      const b = await req.json().catch(() => ({}));
      const id = String(b.id || ""), v = String(b.v || "").slice(0, 12);
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(id) || !/^\d+\.\d+\.\d+$/.test(v)) return json({ ok: false }, 400);
      const c = /^[A-Z]{2}$/.test(String(b.c || "")) ? b.c : (req.cf && req.cf.country) || "XX";
      const apps = Array.isArray(b.apps) ? b.apps.filter((x) => ["tg", "dc", "ln", "wb", "sk"].includes(x)).join(",") : "";
      await env.DB.prepare("INSERT INTO installs (id, country, version, first_seen, last_seen, apps) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET country = excluded.country, version = excluded.version, last_seen = excluded.last_seen, apps = excluded.apps")
        .bind(id, c, v, now(), now(), apps).run();
      return json({ ok: true });
    }
    if (url.pathname === "/" && req.method === "GET") return page(env, url);
    return new Response("not found", { status: 404 });
  },
};

async function page(env, url) {
  const k = url.searchParams.get("k") || "";
  if (!env.STATS_KEY || k !== env.STATS_KEY) return html(`<form style="max-width:320px;margin:80px auto;font:16px system-ui"><h2>Hanbang stats</h2><input name="k" type="password" placeholder="password" style="width:100%;padding:10px;font-size:16px" autofocus><button style="margin-top:10px;padding:10px 16px">Open</button></form>`);
  const q = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results || [];
  const t = now();
  const [tot] = await q("SELECT COUNT(*) n, SUM(last_seen > ?) a7, SUM(first_seen > ?) new7 FROM installs", t - 7 * DAY, t - 7 * DAY);
  const byC = await q("SELECT country, COUNT(*) n, SUM(last_seen > ?) a7 FROM installs GROUP BY country ORDER BY n DESC", t - 7 * DAY);
  const byV = await q("SELECT version, COUNT(*) n FROM installs WHERE last_seen > ? GROUP BY version ORDER BY version DESC", t - 7 * DAY);
  const apps = await q("SELECT apps FROM installs WHERE last_seen > ?", t - 7 * DAY);
  const ac = { tg: 0, dc: 0, ln: 0, wb: 0 };
  for (const r of apps) for (const x of String(r.apps).split(",")) if (x in ac) ac[x]++;
  const name = (c) => { try { return new Intl.DisplayNames(["ko"], { type: "region" }).of(c) || c; } catch { return c; } };
  const flag = (c) => /^[A-Z]{2}$/.test(c) && c !== "XX" ? String.fromCodePoint(...[...c].map((x) => 0x1f1e6 + x.charCodeAt(0) - 65)) : "🏳️";
  const row = (cells) => `<tr>${cells.map((x, i) => `<td style="padding:6px 10px;${i ? "text-align:right" : ""}">${x}</td>`).join("")}</tr>`;
  return html(`<div style="max-width:640px;margin:30px auto;padding:0 16px;font:15px/1.5 system-ui">
<h2>한방 설치 현황</h2>
<div style="display:flex;gap:10px;flex-wrap:wrap">${[["전체 설치", tot.n || 0], ["최근 7일 사용", tot.a7 || 0], ["최근 7일 신규", tot.new7 || 0]].map(([l, n]) => `<div style="flex:1;min-width:150px;background:#f3f0ff;border-radius:12px;padding:12px"><div style="color:#666;font-size:13px">${l}</div><div style="font-size:28px;font-weight:700">${n}</div></div>`).join("")}</div>
<h3>나라별</h3><table style="width:100%;border-collapse:collapse"><tr style="color:#666;font-size:13px"><td style="padding:6px 10px">나라</td><td style="padding:6px 10px;text-align:right">전체</td><td style="padding:6px 10px;text-align:right">최근 7일</td></tr>${byC.map((r) => row([`${flag(r.country)} ${name(r.country)}`, r.n, r.a7 || 0])).join("") || row(["아직 없어요", "", ""])}</table>
<h3>최근 7일: 버전 · 채팅 앱</h3><p>${byV.map((r) => `v${r.version} ${r.n}곳`).join(" · ") || "—"}</p><p>텔레그램 ${ac.tg} · 디스코드 ${ac.dc} · 라인 ${ac.ln} · 웹 채팅방 ${ac.wb}</p>
<p style="color:#999;font-size:12px">익명 정보만 받아요: 무작위 설치 ID, 나라, 버전, 연결한 채팅 앱 종류. 하루 한 번 보고하는 설치만 집계돼요.</p></div>`);
}
const html = (b) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hanbang stats</title>${b}`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" } });
