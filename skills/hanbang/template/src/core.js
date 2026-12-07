// Shared helpers used by the worker, the platforms (Telegram, Discord, LINE) and the setup page.
export const VERSION = "0.11.0"; // keep in step with package.json
import { L } from "./i18n.js";

export const ENC = new TextEncoder();
export const APPROVAL_TTL = 24 * 3600;
// Commands shown in Telegram's "/" menu (set at install and when Telegram is activated on the setup page).
export const TG_COMMANDS = [
  { command: "help", description: "How to use" },
  { command: "bind", description: "Connect this group (owner)" },
  { command: "settings", description: "Pick AIs, add API keys (owner)" },
  { command: "agent", description: "External AI link (owner)" },
  { command: "log", description: "Activity log (owner)" },
  { command: "data", description: "Use my Notion/Drive on|off (owner)" },
  { command: "feedback", description: "Tell us what to improve" },
  { command: "lang", description: "en | ja | ko" },
];
export async function tgCall(token, method, payload) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload || {}), signal: AbortSignal.timeout(15000),
    });
    return await r.json();
  } catch (e) { return { ok: false, description: String(e.message || e) }; }
}

// Database tables, created on first use, so a one-click (Deploy button) install needs no migration step.
// Generated from ../schema.sql; the mock test checks that the two match.
export const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS settings ( k TEXT PRIMARY KEY, v TEXT NOT NULL )",
  "CREATE TABLE IF NOT EXISTS chats ( chat_id TEXT PRIMARY KEY, title TEXT, bound_at INTEGER NOT NULL, lang TEXT NOT NULL DEFAULT 'en', data_on INTEGER NOT NULL DEFAULT 0 )",
  "CREATE TABLE IF NOT EXISTS messages ( id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL, source TEXT NOT NULL, tg_msg_id INTEGER, ts INTEGER NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, id)",
  "CREATE TABLE IF NOT EXISTS agents ( key_hash TEXT PRIMARY KEY, name TEXT NOT NULL, chat_id TEXT NOT NULL, created_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'write' )",
  "CREATE TABLE IF NOT EXISTS approvals ( id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, agent TEXT NOT NULL, action TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', tg_msg_id INTEGER, decided_by TEXT, created_at INTEGER NOT NULL, decided_at INTEGER )",
  "CREATE INDEX IF NOT EXISTS idx_approvals_chat ON approvals(chat_id, id)",
  "CREATE TABLE IF NOT EXISTS audit ( id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT, ts INTEGER NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_audit_chat ON audit(chat_id, id)",
  "CREATE TABLE IF NOT EXISTS seen_updates ( update_id INTEGER PRIMARY KEY, ts INTEGER NOT NULL )",
  "CREATE TABLE IF NOT EXISTS secrets ( k TEXT PRIMARY KEY, iv TEXT NOT NULL, ct TEXT NOT NULL, hint TEXT, updated_at INTEGER NOT NULL )",
  "CREATE TABLE IF NOT EXISTS sessions ( token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'en', exp INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0 )",
  "CREATE TABLE IF NOT EXISTS usage ( day TEXT NOT NULL, provider TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, in_tok INTEGER NOT NULL DEFAULT 0, out_tok INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, provider) )",
  "CREATE TABLE IF NOT EXISTS seen_events ( id TEXT PRIMARY KEY, ts INTEGER NOT NULL )",
  "CREATE TABLE IF NOT EXISTS people ( token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, chat_id TEXT NOT NULL, name TEXT NOT NULL, exp INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0 )",
  "CREATE TABLE IF NOT EXISTS photos ( id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, mime TEXT NOT NULL, data TEXT NOT NULL, who TEXT, ts INTEGER NOT NULL )",
  "CREATE TABLE IF NOT EXISTS push_subs ( endpoint TEXT PRIMARY KEY, chat_id TEXT NOT NULL, who TEXT NOT NULL, ts INTEGER NOT NULL )",
  "CREATE TABLE IF NOT EXISTS passkeys ( id TEXT PRIMARY KEY, name TEXT NOT NULL, alg INTEGER NOT NULL, jwk TEXT NOT NULL, counter INTEGER NOT NULL DEFAULT 0, ts INTEGER NOT NULL, last_used INTEGER NOT NULL DEFAULT 0 )"
  ];
let schemaReady = false;
export async function ensureSchema(env, force = false) {
  if ((schemaReady && !force) || !env.DB) return;
  await env.DB.batch(SCHEMA.map((q) => env.DB.prepare(q)));
  schemaReady = true;
}

export function now() { return Math.floor(Date.now() / 1000); }
export function randomKey(bytes) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", ENC.encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export function safeEq(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export function chunk(t, n) {
  const out = [];
  let s = t;
  while (s.length > n) {
    let cut = s.lastIndexOf("\n", n);
    if (cut < n * 0.5) cut = n;
    out.push(s.slice(0, cut));
    s = s.slice(cut).replace(/^\n/, "");
  }
  if (s) out.push(s);
  return out;
}

// Chat ids: Telegram keeps its numeric id; Discord channels are "dc:<id>", LINE groups/rooms/users are "ln:<id>".
export function platformOf(chatId) { const c = String(chatId); return c.startsWith("sk:") ? "sk" : c.startsWith("dc:") ? "dc" : c.startsWith("ln:") ? "ln" : c.startsWith("wb:") ? "wb" : "tg"; }
// Owner and claim settings per platform (Telegram keeps its original names).
export const ownerKey = (pf) => (pf === "tg" ? "owner_id" : `owner_${pf}`);
export const claimKey = (pf) => (pf === "tg" ? "claim_hash" : `claim_${pf}_hash`);

export async function getSetting(env, k) {
  const r = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(k).first();
  return r ? r.v : null;
}
export async function setSetting(env, k, v) {
  await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind(k, v).run();
}
export async function audit(env, chatId, actor, action, detail) {
  await env.DB.prepare("INSERT INTO audit (chat_id, actor, action, detail, ts) VALUES (?, ?, ?, ?, ?)").bind(chatId, actor, action, detail || "", now()).run();
}
export async function saveMsg(env, chatId, who, t, source, tgId) {
  const r = await env.DB.prepare("INSERT INTO messages (chat_id, who, text, source, tg_msg_id, ts) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(chatId, who, String(t).slice(0, 8000), source, tgId, now()).run();
  if (String(chatId).startsWith("wb:") && source !== "sys") await notifyRoom(env, chatId, who).catch(() => {});
  return r.meta ? r.meta.last_row_id : null;
}

// ---------- Web push (VAPID) ----------
// No message text is sent through the push service: the push only wakes the phone, and the app's service
// worker then fetches what to show from this Worker with the person's own cookie.
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function vapid(env) {
  const saved = await getSetting(env, "vapid");
  if (saved) return JSON.parse(saved);
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const v = { pub: b64u(await crypto.subtle.exportKey("raw", kp.publicKey)), jwk: await crypto.subtle.exportKey("jwk", kp.privateKey) };
  await env.DB.prepare("INSERT OR IGNORE INTO settings (k, v) VALUES ('vapid', ?)").bind(JSON.stringify(v)).run();
  return JSON.parse(await getSetting(env, "vapid"));
}
export async function vapidPublicKey(env) { try { return (await vapid(env)).pub; } catch { return ""; } }
async function pushOne(env, endpoint, v) {
  const aud = new URL(endpoint).origin;
  const enc = (o) => b64u(ENC.encode(JSON.stringify(o)));
  const head = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud, exp: now() + 12 * 3600, sub: "https://github.com/microgrooveo/hanbang" })}`;
  const key = await crypto.subtle.importKey("jwk", v.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, ENC.encode(head));
  const r = await fetch(endpoint, { method: "POST", headers: { authorization: `vapid t=${head}.${b64u(sig)}, k=${v.pub}`, ttl: "86400", urgency: "high", "content-length": "0" }, signal: AbortSignal.timeout(5000) });
  if (r.status === 404 || r.status === 410) await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(endpoint).run();
  return r.status;
}
// New message in a web room: wake everyone subscribed to it, except the author and people who have it open.
export async function notifyRoom(env, chatId, author) {
  const subs = await env.DB.prepare("SELECT endpoint, who FROM push_subs WHERE (chat_id = ? OR chat_id = '*') AND who != ?").bind(chatId, author === "Owner" ? "Owner" : String(author)).all();
  const list = subs.results || [];
  if (!list.length) return;
  const v = await vapid(env);
  const seen = {};
  for (const s of list) {
    if (!(s.who in seen)) { const x = await getSetting(env, `seen:${s.who}`); seen[s.who] = x ? Number(x) : 0; }
    if (now() - seen[s.who] < 30) continue; // has the room open right now
    await pushOne(env, s.endpoint, v).catch(() => {});
  }
}

// A new one-time code that makes whoever sends it on that platform the owner there.
export async function newClaimCode(env, pf) {
  const code = randomKey(10);
  await setSetting(env, claimKey(pf), await sha256(code));
  return code;
}
export async function tryClaim(env, pf, userId, code) {
  if (await getSetting(env, ownerKey(pf))) return "owner_exists";
  const h = await getSetting(env, claimKey(pf));
  if (!h || !code || !safeEq(await sha256(code), h)) return "bad_code";
  await setSetting(env, ownerKey(pf), String(userId));
  await env.DB.prepare("DELETE FROM settings WHERE k = ?").bind(claimKey(pf)).run();
  await audit(env, "-", String(userId), `claim_owner_${pf}`, "");
  return "claimed";
}

// Approve or reject an agent's request (from a chat button or the setup page). Returns the row or an error.
export async function decideApproval(env, id, status, by, chatId) {
  const a = await env.DB.prepare("SELECT id, chat_id, agent, action, status, created_at, tg_msg_id FROM approvals WHERE id = ?").bind(Number(id)).first();
  if (!a || (chatId && a.chat_id !== String(chatId))) return { error: "closed" };
  if (a.status !== "pending" || a.created_at < now() - APPROVAL_TTL) {
    if (a.status === "pending") await env.DB.prepare("UPDATE approvals SET status = 'expired' WHERE id = ?").bind(a.id).run();
    return { error: "closed" };
  }
  const r = await env.DB.prepare("UPDATE approvals SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'").bind(status, by, now(), a.id).run();
  if (!r.meta || !r.meta.changes) return { error: "closed" };
  await audit(env, a.chat_id, by, status === "approved" ? "approve" : "reject", `#${a.id} ${a.agent}: ${a.action}`);
  const chat = await env.DB.prepare("SELECT lang FROM chats WHERE chat_id = ?").bind(a.chat_id).first();
  await saveMsg(env, a.chat_id, "Hanbang", L(chat ? chat.lang : "en").apv_sys({ id: a.id, agent: a.agent, status }), "sys", null);
  return { ok: true, a, status };
}

// ---------- anonymous install stats (owner can turn off: setup page → spending guard → "Send anonymous install stats") ----------
// Sends at most once a day: a random install id, the owner's country (as Cloudflare saw it when the owner signed in),
// the version and which chat apps are connected. Never names, messages, keys or addresses.
export const STATS_URL = "https://hanbang-stats.pages.dev/ping";
export async function maybePing(env, version) {
  try {
    if (String(env.TELEMETRY || "on") === "off" || !env.DB) return;
    const g = async (k) => { const r = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(k).first(); return r ? r.v : null; };
    const last = Number(await g("stats_last") || 0);
    if (now() - last < 23 * 3600) return;
    await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('stats_last', ?)").bind(String(now())).run();
    let id = await g("install_id");
    if (!id) { id = randomKey(18); await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('install_id', ?)").bind(id).run(); }
    const apps = [];
    if (env.TG_TOKEN) apps.push("tg");
    if (env.DISCORD_BOT_TOKEN) apps.push("dc");
    if (env.LINE_CHANNEL_TOKEN) apps.push("ln");
    if (await env.DB.prepare("SELECT 1 FROM chats WHERE chat_id LIKE 'wb:%' LIMIT 1").first()) apps.push("wb");
    await fetch(env.STATS_URL || STATS_URL, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, v: version, c: (await g("country")) || "", apps }), signal: AbortSignal.timeout(5000) });
  } catch (e) { console.log("stats", String(e.message || e)); }
}

// ---------- AI egress ----------
// Some AI services (e.g. Google Gemini) refuse calls from a few countries, and a Worker runs in the data center
// nearest the person. When a call is refused for its location, it is sent again from a small Durable Object
// pinned to western North America. Everything else stays local and fast.
const BLOCKED_HERE = /location is not supported|unsupported_country|country, region, or territory|not available in your (country|region)|unsupported.{0,20}region/i;
let egressOn = false;
export class AiEgress {
  constructor(state, env) { this.env = env; }
  async fetch(req) {
    const j = await req.json();
    const r = await fetch(j.url, { method: j.method || "GET", headers: j.headers || {}, body: j.body, signal: AbortSignal.timeout(j.timeout || 25000) });
    return new Response(await r.text(), { status: r.status, headers: { "content-type": r.headers.get("content-type") || "application/json" } });
  }
}
export async function aiFetch(env, url, init = {}, timeout = 25000) {
  const viaUS = () => env.EGRESS.get(env.EGRESS.idFromName("us"), { locationHint: "wnam" }).fetch("https://egress/", {
    method: "POST", body: JSON.stringify({ url, method: init.method || "GET", headers: init.headers || {}, body: init.body, timeout }),
  });
  if (env.EGRESS && egressOn) return viaUS();
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  if (res.ok || !env.EGRESS || ![400, 403, 451].includes(res.status)) return res;
  if (!BLOCKED_HERE.test(await res.clone().text())) return res;
  egressOn = true;
  return viaUS();
}
