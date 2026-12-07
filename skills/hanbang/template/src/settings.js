// ai-room setup wizard (/admin): the owner picks AI characters, pastes API keys, connects groups and data — step by step.
// Keys are encrypted (AES-GCM, key derived from the ADMIN_KEY secret) and stored in the owner's own D1.
// Sign-in: the owner sends /settings to the bot → one-time link (15 min) in a 1:1 chat → 2-hour session cookie.

import { CATALOG, CUSTOM_SLOTS, catalogFields, preferredModel, activeAIs } from "./ais.js";
import { avatarSvg, ROLES, EXAMPLES } from "./avatars.js";
import { activatePlatform, discordRegister, slackCreateUrl } from "./platforms.js";
import { decideApproval, ownerKey, randomKey, aiFetch, VERSION } from "./core.js";
import { registerOptions, register as pkRegister, loginOptions, verifyLogin, listPasskeys, PASSKEY_CLIENT } from "./passkey.js";

const ENC = new TextEncoder();
const DEC = new TextDecoder();
const LOGIN_TTL = 15 * 60;
const SESSION_TTL = 2 * 3600;
const PW_SESSION_TTL = 30 * 86400; // password sign-in on a device (PC or phone app) stays signed in for 30 days
const CACHE_MS = 30 * 1000;

export const FIELDS = [
  ...catalogFields(),
  { k: "NOTION_TOKEN", kind: "secret", test: "notion" },
  { k: "GDRIVE_SA_JSON", kind: "secret", test: "drive", multiline: true },
  { k: "NOTION_SAVE_PAGE", kind: "plain", re: /^$|^(https:\/\/(www\.)?notion\.(so|site)\/\S+|[0-9a-fA-F-]{32,36})$/ },
  // chat apps
  { k: "SLACK_BOT_TOKEN", kind: "secret", test: "slack" },
  { k: "SLACK_SIGNING_SECRET", kind: "secret", test: "none" },
  { k: "SLACK_LANG", kind: "plain", re: /^(en|ko|ja)$/ },
  { k: "TG_TOKEN", kind: "secret", test: "telegram" },
  { k: "DISCORD_APP_ID", kind: "plain", re: /^\d{5,25}$/ },
  { k: "DISCORD_PUBLIC_KEY", kind: "plain", re: /^[0-9a-fA-F]{64}$/ },
  { k: "DISCORD_BOT_TOKEN", kind: "secret", test: "discord" },
  { k: "LINE_CHANNEL_SECRET", kind: "secret", test: "none" },
  { k: "LINE_CHANNEL_TOKEN", kind: "secret", test: "line" },
  { k: "LINE_LANG", kind: "plain", re: /^(ja|en|ko)$/ },
  // spending guard
  { k: "DAILY_AI_CALLS", kind: "plain", re: /^\d{1,5}$/, def: "150" },
  { k: "MAX_AI_REPLIES_PER_HOUR", kind: "plain", re: /^\d{1,4}$/, def: "60" },
  { k: "MAX_AIS_PER_ROUND", kind: "plain", re: /^([1-9]|1[0-2])$/, def: "4" },
  { k: "ROUNDS_PER_USER_10MIN", kind: "plain", re: /^\d{1,3}$/, def: "8" },
  { k: "LEADER", kind: "plain", re: /^(on|off)$/, def: "on" },
  { k: "LINE_ALLOW_PUSH", kind: "plain", re: /^[01]$/, def: "0" },
  { k: "TELEMETRY", kind: "plain", re: /^(on|off)$/, def: "on" },
  { k: "ANSWER_LENGTH", kind: "plain", re: /^(auto|short|long)$/, def: "auto" },
];
const FIELD = Object.fromEntries(FIELDS.map((f) => [f.k, f]));

// ---------- effective config: env secrets + values saved in the wizard (the wizard wins) ----------

let cache = null;
export function invalidateConfig() { cache = null; }

export async function withConfig(env) {
  if (!env.DB || !env.ADMIN_KEY) return env;
  if (cache && cache.at > Date.now() - CACHE_MS && cache.base === env) return cache.cfg;
  const over = {};
  try {
    const rows = await env.DB.prepare("SELECT k, iv, ct FROM secrets").all();
    for (const r of rows.results || []) {
      if (!FIELD[r.k]) continue;
      try { over[r.k] = await decrypt(env, r.iv, r.ct); } catch { console.log("decrypt failed", r.k); }
    }
    const ps = await env.DB.prepare("SELECT k, v FROM settings WHERE k LIKE 'cfg:%'").all();
    for (const r of ps.results || []) if (r.v !== "") over[r.k.slice(4)] = r.v;
  } catch (e) {
    console.log("config load", e.message); // tables may not exist yet during a first deploy
  }
  const cfg = { ...env, ...over };
  // Telegram can be connected from the setup page, so the webhook secret does not have to come from the settings file.
  if (!cfg.TG_WEBHOOK_SECRET && env.ADMIN_KEY) cfg.TG_WEBHOOK_SECRET = (await sha256(`tg-webhook:${env.ADMIN_KEY}`)).slice(0, 48);
  cache = { at: Date.now(), base: env, cfg };
  return cfg;
}

// Saved keys are encrypted with one random data key. That data key is stored twice, each copy locked:
// once with the setup password (ADMIN_KEY) and once with a recovery code shown to the owner once.
// So a forgotten password is not the end: set a new ADMIN_KEY in Cloudflare, sign in, enter the recovery code.
// (Existing installs: the key they already used becomes the data key, so nothing has to be re-encrypted.)
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const kek = async (label, secret) => crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", ENC.encode(`${label}:${secret}`)), "AES-GCM", false, ["encrypt", "decrypt"]);
async function wrap(raw, key) { const iv = crypto.getRandomValues(new Uint8Array(12)); return `${b64(iv)}.${b64(new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, raw)))}`; }
async function unwrap(w, key) { const [iv, ct] = String(w).split("."); return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, key, unb64(ct))); }
const normCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z2-9]/g, "");
function newRecoveryCode() { const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const r = crypto.getRandomValues(new Uint8Array(20)); const c = [...r].map((x) => A[x % 32]).join(""); return c.match(/.{5}/g).join("-"); }
const getS = async (env, k) => { const r = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(k).first(); return r ? r.v : null; };
const putS = (env, k, v) => env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind(k, v).run();
export class KeysLocked extends Error {}
let dek = null;
async function dataKeyRaw(env) {
  if (dek && dek.admin === env.ADMIN_KEY) return dek.raw;
  let w = await getS(env, "dek:pw"), raw;
  if (!w) {
    raw = new Uint8Array(await crypto.subtle.digest("SHA-256", ENC.encode(`ai-room-secrets:${env.ADMIN_KEY}`)));
    await env.DB.prepare("INSERT OR IGNORE INTO settings (k, v) VALUES ('dek:pw', ?)").bind(await wrap(raw, await kek("dek-pw", env.ADMIN_KEY))).run();
    if ((await getS(env, "dek:pw")) && !(await getS(env, "dek:rc"))) await setRecovery(env, raw);
    w = await getS(env, "dek:pw");
  }
  try { raw = await unwrap(w, await kek("dek-pw", env.ADMIN_KEY)); } catch { throw new KeysLocked("locked"); }
  dek = { admin: env.ADMIN_KEY, raw };
  return raw;
}
async function setRecovery(env, raw) {
  const code = newRecoveryCode();
  await putS(env, "dek:rc", await wrap(raw, await kek("dek-rc", normCode(code))));
  const k = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  await putS(env, "rc:new", await wrap(ENC.encode(code), k)); // shown on the setup page until the owner says it is saved
}
export async function keysLocked(env) { try { await dataKeyRaw(env); return false; } catch (e) { return e instanceof KeysLocked; } }
async function recover(env, code) {
  const w = await getS(env, "dek:rc");
  if (!w) return { error: "no_recovery" };
  let raw;
  try { raw = await unwrap(w, await kek("dek-rc", normCode(code))); } catch { return { error: "bad_code" }; }
  await putS(env, "dek:pw", await wrap(raw, await kek("dek-pw", env.ADMIN_KEY)));
  dek = null; invalidateConfig();
  return { ok: true };
}
async function pendingRecoveryCode(env) {
  const w = await getS(env, "rc:new");
  if (!w) return "";
  try { return DEC.decode(await unwrap(w, await crypto.subtle.importKey("raw", await dataKeyRaw(env), "AES-GCM", false, ["decrypt"]))); } catch { return ""; }
}
async function aesKey(env) {
  return crypto.subtle.importKey("raw", await dataKeyRaw(env), "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function encrypt(env, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), ENC.encode(plain));
  return { iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}
async function decrypt(env, iv, ct) {
  return DEC.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await aesKey(env), unb64(ct)));
}

// ---------- sign-in ----------

export async function createLoginLink(env, origin, lang) {
  const t = rand(24);
  await env.DB.prepare("INSERT INTO sessions (token_hash, kind, lang, exp, used) VALUES (?, 'login', ?, ?, 0)")
    .bind(await sha256(t), ["en", "ja", "ko"].includes(lang) ? lang : "en", now() + LOGIN_TTL).run();
  await env.DB.prepare("DELETE FROM sessions WHERE exp < ?").bind(now() - 86400).run();
  return `${origin}/admin/login/${t}`; // token in the path: some apps drop "?…" when a link is copied or tapped
}

export async function session(env, req) {
  const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)air_s=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const row = await env.DB.prepare("SELECT lang, exp FROM sessions WHERE token_hash = ? AND kind = 'session'").bind(await sha256(m[1])).first();
  if (!row || row.exp < now()) return null;
  return { token: m[1], lang: row.lang, csrf: (await sha256(`csrf:${m[1]}`)).slice(0, 32) };
}

// ---------- routes ----------

export async function handleAdmin(req, env, url) {
  const p = url.pathname.replace(/\/+$/, "");
  // Opening the link only shows a button; pressing it (POST) uses the link up. Link previews in chat apps
  // and mail scanners open links on their own, so a GET must never spend a one-time link.
  if ((p === "/admin/login" || p.startsWith("/admin/login/")) && req.method === "GET") {
    const t = p.startsWith("/admin/login/") ? p.slice(13) : url.searchParams.get("t") || "";
    if (!t) return signInPage(req, env, "", 401);
    const row = await env.DB.prepare("SELECT lang, exp, used FROM sessions WHERE token_hash = ? AND kind = 'login'").bind(await sha256(t)).first();
    if (!row || row.used || row.exp < now()) return notice("expired", 403);
    return confirmLoginPage(row.lang, t);
  }
  if (p === "/admin/login" && req.method === "POST") {
    if (req.headers.get("origin") !== url.origin) return notice("expired", 403);
    const form = await req.formData().catch(() => null);
    const h = await sha256(String((form && form.get("t")) || ""));
    const row = await env.DB.prepare("SELECT lang, exp, used FROM sessions WHERE token_hash = ? AND kind = 'login'").bind(h).first();
    if (!row || row.used || row.exp < now()) return notice("expired", 403);
    await env.DB.prepare("UPDATE sessions SET used = 1 WHERE token_hash = ?").bind(h).run();
    const s = rand(24);
    await env.DB.prepare("INSERT INTO sessions (token_hash, kind, lang, exp, used) VALUES (?, 'session', ?, ?, 0)")
      .bind(await sha256(s), row.lang, now() + SESSION_TTL).run();
    return new Response(null, { status: 303, headers: {
      location: "/admin", "cache-control": "no-store",
      "set-cookie": `air_s=${s}; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL}`,
    } });
  }
  // Password sign-in: the setup password is the ADMIN_KEY the owner chose when deploying (Deploy button or installer).
  if (p === "/admin/password" && req.method === "POST") return passwordLogin(req, env, url);
  // Passkey sign-in (Face ID, fingerprint, screen lock), for the owner on any device the passkey syncs to.
  if (p === "/admin/passkey/options-login" && req.method === "POST") {
    if (req.headers.get("origin") !== url.origin) return json({ error: "forbidden" }, 403);
    return json(await loginOptions(env, url));
  }
  if (p === "/admin/passkey/login" && req.method === "POST") {
    if (req.headers.get("origin") !== url.origin) return json({ error: "forbidden" }, 403);
    const fails = await env.DB.prepare("SELECT COUNT(*) n FROM audit WHERE action = 'passkey_fail' AND ts > ?").bind(now() - 3600).first();
    if (fails && fails.n >= 20) return json({ error: "too_many" }, 429);
    try { await verifyLogin(env, url, await req.json()); } catch (e) {
      await env.DB.prepare("INSERT INTO audit (chat_id, actor, action, detail, ts) VALUES ('-', 'web', 'passkey_fail', ?, ?)").bind(String(e.message).slice(0, 80), now()).run();
      return json({ error: "passkey", msg: e.message }, 401);
    }
    const s = rand(24);
    await env.DB.prepare("INSERT INTO sessions (token_hash, kind, lang, exp, used) VALUES (?, 'session', ?, ?, 0)").bind(await sha256(s), pickLang(req), now() + PW_SESSION_TTL).run();
    await env.DB.prepare("INSERT INTO audit (chat_id, actor, action, detail, ts) VALUES ('-', 'web', 'login_ok', 'passkey', ?)").bind(now()).run();
    if (req.cf && /^[A-Z]{2}$/.test(req.cf.country || "")) await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('country', ?)").bind(req.cf.country).run();
    return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "cache-control": "no-store",
      "set-cookie": `air_s=${s}; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=${PW_SESSION_TTL}` } });
  }
  const sess = await session(env, req);
  if (!sess) return signInPage(req, env, "", 401);
  if (p === "/admin" && req.method === "GET") return html(renderPage(sess, await state(env)));
  // Recovery: the code unlocks saved keys after the setup password was changed (or forgotten and replaced).
  if (p === "/admin/recover" && req.method === "POST") {
    if (req.headers.get("origin") !== url.origin || req.headers.get("x-csrf") !== sess.csrf) return json({ error: "forbidden" }, 403);
    const tries = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'recover_bad' AND ts > ?").bind(now() - 3600).first();
    if (tries && tries.n >= 10) return json({ error: "too_many" }, 429);
    const body = await req.json().catch(() => ({}));
    const r = await recover(env, body.code);
    await env.DB.prepare("INSERT INTO audit (chat_id, actor, action, detail, ts) VALUES ('-', 'web', ?, '', ?)").bind(r.ok ? "recover_ok" : "recover_bad", now()).run();
    return json(r.ok ? { ok: true, state: await state(env) } : r, r.ok ? 200 : 400);
  }
  if (req.method === "POST") {
    if (req.headers.get("origin") !== url.origin || req.headers.get("x-csrf") !== sess.csrf) return json({ error: "forbidden" }, 403);
    const body = await req.json().catch(() => ({}));
    if (p === "/admin/state") return json(await state(env));
    if (p === "/admin/save") return json(await save(env, body));
    if (p === "/admin/test") return json(await testField(env, body.k, body.v, body.base));
    if (p === "/admin/lang") {
      await env.DB.prepare("UPDATE sessions SET lang = ? WHERE token_hash = ?").bind(["en", "ja", "ko"].includes(body.lang) ? body.lang : "en", await sha256(sess.token)).run();
      return json({ ok: true });
    }
    if (p === "/admin/platform") return json(await activatePlatform(await withConfig(env), body.pf, url.origin));
    if (p === "/admin/approval") {
      const d = await decideApproval(env, body.id, body.status === "approved" ? "approved" : "rejected", "owner (setup page)");
      return json(d.error ? d : { ok: true, state: await state(env) });
    }
    if (p === "/admin/agent") return json(await createAgent(env, url.origin, body));
    if (p === "/admin/passkey/options-register") return json(await registerOptions(env, url));
    if (p === "/admin/passkey/register") { try { return json(await pkRegister(env, url, body)); } catch (e) { return json({ error: "passkey", msg: e.message }, 400); } }
    if (p === "/admin/passkey/list") return json({ passkeys: await listPasskeys(env) });
    if (p === "/admin/passkey/delete") { await env.DB.prepare("DELETE FROM passkeys WHERE id = ?").bind(String(body.id || "")).run(); return json({ ok: true, passkeys: await listPasskeys(env) }); }
    if (p === "/admin/recovery_saved") { await env.DB.prepare("DELETE FROM settings WHERE k = 'rc:new'").run(); return json({ ok: true, state: await state(env) }); }
    if (p === "/admin/recovery_new") { await setRecovery(env, await dataKeyRaw(env)); return json({ ok: true, state: await state(env) }); }
    if (p === "/admin/agent_revoke") {
      await env.DB.prepare("UPDATE agents SET revoked = 1 WHERE chat_id = ? AND name = ?").bind(String(body.chat_id || ""), String(body.name || "")).run();
      await env.DB.prepare("INSERT INTO audit (chat_id, actor, action, detail, ts) VALUES (?, 'owner', 'agent_revoke', ?, ?)").bind(String(body.chat_id || ""), String(body.name || ""), now()).run();
      return json({ ok: true, state: await state(env) });
    }
    if (p === "/admin/logout") {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(sess.token)).run();
      return json({ ok: true });
    }
  }
  return json({ error: "not_found" }, 404);
}

// Newest Hanbang on GitHub, checked at most once a day, so the setup page can say when an update is out.
const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
async function latestVersion(env) {
  const r = await env.DB.prepare("SELECT v FROM settings WHERE k = 'latest_version'").first();
  const [v, at] = r ? String(r.v).split("|") : ["", "0"];
  if (Date.now() / 1000 - Number(at) < 86400) return v;
  let nv = v;
  try { const res = await fetch("https://raw.githubusercontent.com/microgrooveo/hanbang/main/package.json", { signal: AbortSignal.timeout(3000) }); if (res.ok) nv = String((await res.json()).version || v); } catch {}
  await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('latest_version', ?)").bind(`${/^\d+\.\d+\.\d+$/.test(nv) ? nv : ""}|${Math.floor(Date.now() / 1000)}`).run();
  return /^\d+\.\d+\.\d+$/.test(nv) ? nv : "";
}
async function state(env) {
  const saved = Object.fromEntries(((await env.DB.prepare("SELECT k, hint FROM secrets").all()).results || []).map((r) => [r.k, r.hint]));
  const cfg = await withConfig(env);
  const fields = {};
  for (const f of FIELDS) {
    if (f.kind === "plain") fields[f.k] = { value: cfg[f.k] || "" };
    else fields[f.k] = saved[f.k] ? { set: true, from: "page", hint: saved[f.k] } : env[f.k] ? { set: true, from: "file", hint: f.k === "GDRIVE_SA_JSON" ? "service account" : mask(env[f.k]) } : { set: false };
  }
  for (const f of FIELDS) if (f.def && !fields[f.k].value) fields[f.k].value = f.def;
  const groups = ((await env.DB.prepare("SELECT chat_id, title, data_on FROM chats ORDER BY bound_at").all()).results || [])
    .map((g) => ({ ...g, pf: g.chat_id.startsWith("dc:") ? "Discord" : g.chat_id.startsWith("ln:") ? "LINE" : "Telegram" }));
  const agents = ((await env.DB.prepare("SELECT name, role, chat_id FROM agents WHERE revoked = 0 ORDER BY created_at").all()).results || []);
  const get = async (k) => { const r = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(k).first(); return r ? r.v : null; };
  const day = new Date().toISOString().slice(0, 10);
  const usage = ((await env.DB.prepare("SELECT provider, calls, in_tok, out_tok FROM usage WHERE day = ? ORDER BY calls DESC").bind(day).all()).results || []);
  const week = await env.DB.prepare("SELECT COALESCE(SUM(calls),0) AS calls FROM usage WHERE day >= ?").bind(new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10)).first();
  const approvals = ((await env.DB.prepare("SELECT a.id, a.agent, a.action, a.created_at, c.title FROM approvals a LEFT JOIN chats c ON c.chat_id = a.chat_id WHERE a.status = 'pending' AND a.created_at > ? ORDER BY a.id DESC LIMIT 20").bind(now() - 86400).all()).results || []);
  const platforms = {
    tg: { on: !!cfg.TG_TOKEN, bot: await get("bot_username"), owner: !!(await get(ownerKey("tg"))) },
    sk: { on: !!(cfg.SLACK_BOT_TOKEN && cfg.SLACK_SIGNING_SECRET), owner: !!(await get(ownerKey("sk"))), create: (await get("origin")) ? slackCreateUrl(await get("origin")) : "" },
    dc: { on: !!(cfg.DISCORD_APP_ID && cfg.DISCORD_PUBLIC_KEY && cfg.DISCORD_BOT_TOKEN), owner: !!(await get(ownerKey("dc"))) },
    ln: { on: !!(cfg.LINE_CHANNEL_SECRET && cfg.LINE_CHANNEL_TOKEN), owner: !!(await get(ownerKey("ln"))) },
  };
  const locked = await keysLocked(env);
  const latest = await latestVersion(env);
  return { fields, groups, agents, bot: await get("bot_username"), owner: !!(await get("owner_id")), platforms, usage, week: week ? week.calls : 0, approvals,
    locked, recovery: locked ? "" : await pendingRecoveryCode(env), freeOn: activeAIs(cfg).some((x) => x.kind === "workersai"), hasAI: !!env.AI,
    version: VERSION, latest: latest && newer(latest, VERSION) ? latest : "" };
}

// Agent links can be made here for any connected group (Telegram, Discord or LINE). The link is shown once.
async function createAgent(env, origin, body) {
  const name = String(body.name || "").trim().slice(0, 20);
  const role = body.role === "read" ? "read" : "write";
  const chat = await env.DB.prepare("SELECT chat_id FROM chats WHERE chat_id = ?").bind(String(body.chat_id || "")).first();
  if (!name || !/^[\p{L}\p{N} ._-]+$/u.test(name)) return { error: "bad_name" };
  if (!chat) return { error: "no_group" };
  const key = randomKey(32);
  await env.DB.prepare("INSERT INTO agents (key_hash, name, chat_id, created_at, role) VALUES (?, ?, ?, ?, ?)").bind(await sha256(key), name, chat.chat_id, now(), role).run();
  await env.DB.prepare("INSERT INTO audit (chat_id, actor, action, detail, ts) VALUES (?, 'owner', 'agent_create', ?, ?)").bind(chat.chat_id, `${name} (${role})`, now()).run();
  return { ok: true, link: `${origin}/a/${key}`, mcp: `${origin}/mcp`, key, state: await state(env) };
}

async function save(env, body) {
  const changed = [];
  for (const [k, v] of Object.entries(body || {})) {
    const f = FIELD[k];
    if (!f || typeof v !== "string") continue;
    const val = v.trim();
    if (f.kind === "plain") {
      if (val && f.re && !f.re.test(val)) return { error: "bad_value", k };
      await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind(`cfg:${k}`, val).run();
    } else if (val === "") {
      await env.DB.prepare("DELETE FROM secrets WHERE k = ?").bind(k).run();
    } else {
      if (val.length > 10000) return { error: "too_long", k };
      let hint = mask(val);
      if (k === "GDRIVE_SA_JSON") {
        try { const j = JSON.parse(val); if (!j.client_email || !j.private_key) throw 0; hint = j.client_email; } catch { return { error: "bad_json", k }; }
      }
      const e = await encrypt(env, val);
      await env.DB.prepare("INSERT OR REPLACE INTO secrets (k, iv, ct, hint, updated_at) VALUES (?, ?, ?, ?, ?)").bind(k, e.iv, e.ct, hint, now()).run();
    }
    changed.push(k);
  }
  invalidateConfig();
  // A new AI key without a chosen model: pick one this key can use.
  for (const a of CATALOG) {
    if (a.kind === "app" || !changed.includes(a.keyField)) continue;
    const cfg = await withConfig(env);
    if (!cfg[a.keyField]) continue;
    const t = await testField(env, a.keyField);
    // Keep the current model only if this key can really use it (built-in defaults go out of date as providers rename models).
    if (t.ok && t.models && t.models.length && !t.models.includes(cfg[a.modelField])) {
      await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind(`cfg:${a.modelField}`, a.model && t.models.includes(a.model) ? a.model : preferredModel(a.id, t.models)).run();
      invalidateConfig();
    }
  }
  if (changed.length) {
    await env.DB.prepare("INSERT INTO audit (chat_id, actor, action, detail, ts) VALUES ('-', 'owner', 'settings_save', ?, ?)").bind(changed.join(","), now()).run();
    const cfg = await withConfig(env);
    if (cfg.DISCORD_APP_ID && cfg.DISCORD_BOT_TOKEN && changed.some((k) => /API_KEY|^KEY_|^OFF_|^CUSTOM\d_NAME|^CUSTOM\d_KEY/.test(k))) await discordRegister(cfg).catch(() => {});
  }
  return { ok: true, changed, state: await state(env) };
}

// Tries a key against its service. AI keys also return the models the key can use.
export async function testField(env, k, value, baseOverride) {
  const f = FIELD[k];
  if (!f || f.kind !== "secret") return { ok: false, error: "unknown field" };
  const cfg = await withConfig(env);
  const v = (value && value.trim()) || cfg[k];
  if (!v) return { ok: false, error: "empty" };
  const get = async (u, headers) => {
    const r = await aiFetch(env, u, { headers }, 15000);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const m = (d.error && (d.error.message || d.error)) || d.message || d.description || "";
      throw Object.assign(new Error(`HTTP ${r.status}${m ? ": " + String(m).slice(0, 160) : ""}`), { status: r.status });
    }
    return d;
  };
  try {
    const ai = CATALOG.find((a) => a.id === f.test);
    if (f.test === "claude") {
      const d = await get("https://api.anthropic.com/v1/models?limit=100", { "x-api-key": v, "anthropic-version": "2023-06-01" });
      return { ok: true, models: (d.data || []).map((m) => m.id) };
    }
    if (f.test === "gemini") {
      const d = await get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { "x-goog-api-key": v });
      return { ok: true, models: (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map((m) => m.name.replace(/^models\//, "")).filter((n) => /gemini/.test(n)) };
    }
    if (f.test === "gpt") {
      const d = await get("https://api.openai.com/v1/models", { authorization: `Bearer ${v}` });
      return { ok: true, models: chatModels(d) };
    }
    if ((ai && ai.kind === "chat") || /^custom\d$/.test(f.test)) {
      const ID = f.test.toUpperCase();
      const base = (baseOverride || cfg[ai ? `BASE_${ID}` : `${ID}_BASE`] || (ai && ai.base) || "").replace(/\/+$/, "");
      if (!/^https:\/\//.test(base)) return { ok: false, error: "base URL needed (https://…)" };
      try {
        return { ok: true, models: chatModels(await get(`${base}/models`, { authorization: `Bearer ${v}` })) };
      } catch (e) {
        if (e.status === 401 || e.status === 403) throw e;
        return { ok: true, models: [], info: "key accepted; this service does not list models, type the model name" };
      }
    }
    if (f.test === "slack") {
      const d = await get("https://slack.com/api/auth.test", { authorization: `Bearer ${v}` });
      if (!d.ok) return { ok: false, error: `Slack: ${d.error || "invalid token"}` };
      return { ok: true, info: `${d.user || ""} · ${d.team || ""}` };
    }
    if (f.test === "discord") {
      const d = await get("https://discord.com/api/v10/users/@me", { authorization: `Bot ${v}` });
      return { ok: true, info: d.username || "OK" };
    }
    if (f.test === "line") {
      const d = await get("https://api.line.me/v2/bot/info", { authorization: `Bearer ${v}` });
      return { ok: true, info: `${d.displayName || ""} ${d.basicId || ""}`.trim() || "OK" };
    }
    if (f.test === "none") return { ok: true, info: "saved values are checked when you press Activate" };
    if (f.test === "telegram") {
      const d = await get(`https://api.telegram.org/bot${v}/getMe`, {});
      return { ok: true, info: `@${d.result.username}` };
    }
    if (f.test === "notion") {
      const d = await get("https://api.notion.com/v1/users/me", { authorization: `Bearer ${v}`, "notion-version": "2022-06-28" });
      return { ok: true, info: d.name || (d.bot && d.bot.workspace_name) || "OK" };
    }
    if (f.test === "drive") {
      const sa = JSON.parse(v);
      if (!sa.client_email || !sa.private_key) return { ok: false, error: "not a service account key" };
      return { ok: true, info: sa.client_email };
    }
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
  return { ok: false, error: "no test" };
}
function chatModels(d) {
  const ids = (d.data || d.models || []).map((m) => m.id || m.name).filter(Boolean);
  return ids.filter((id) => !/(embed|audio|realtime|transcri|tts|whisper|image|dall|moderation|rerank|ocr|vision-only)/i.test(id)).sort().reverse();
}

// ---------- the wizard page ----------

const TXT = {
  ko: {
    title: "한방 설정", sub: "단계별로 따라 하면 단톡방에 AI 팀이 생겨요. 키는 내가 설치한 한방(내 클라우드)에만 암호화해 저장되고, 다시 화면에 보이지 않아요.",
    hero_tag: "하나의 단톡방, 여러 AI", hero_h: "따로 부르던 AI,<br>한 단톡방에서 만나요.", hero_p: "이름만 부르면 여러 AI가 차례로 답해요.<br>같은 부탁을 여러 앱에 다시 쓸 필요 없어요.",
    ex_btn: "예시 보기", ex_h: "이렇게 답해요", ex_note: "예시 화면이에요. 키를 넣으면 실제 AI가 답해요.", you: "나",
    steps: ["시작", "AI 고르기", "그룹에 넣기", "AI별 봇", "내 자료", "앱·승인"],
    next: "다음", prev: "이전", done: "완료", optional: "선택",
    s1_h: "준비됐어요", s1_bot: "텔레그램 봇", s1_owner: "주인 등록", s1_ok: "완료", s1_go: "AI 고르러 가기",
    s1_p: "이제 단톡방에서 일할 AI를 고르고, 각 AI의 API 키만 넣으면 돼요. 하나만 골라도 시작할 수 있어요.",
    s2_h: "함께할 AI를 골라요", s2_p: "카드를 눌러 키를 넣으면 그 AI가 바로 단톡방에서 답해요. 여러 명을 고를수록 \"다들\"로 부를 때 의견이 다양해져요.",
    cost_h: "💳 요금 안내 — 꼭 읽어 주세요",
    cost: ["AI 요금은 한방이 아니라 각 AI 회사가, 호출에 쓰인 키의 주인 계정에 청구해요.", "앱 구독(Claude Pro, ChatGPT Plus, Gemini 구독 등)과 API 사용료는 별개예요. 구독 중이어도 여기서 부르면 API 요금이 따로 나가요.", "API는 쓴 만큼(대화 길이·답변 길이만큼) 결제돼요. \"다들\"로 부르면 AI 수만큼 각각 나가요.", "각 회사 콘솔에서 월 사용 한도를 꼭 걸어 두세요. 한방도 그룹마다 시간당 답변 수를 제한해요(기본 60회).", "'무료 등급' 표시가 있는 AI는 무료 한도 안에서는 돈이 들지 않지만, 대화가 회사의 서비스 개선에 쓰일 수 있어요."],
    badge_paid: "사용한 만큼 결제", cost_card: "요금: 이 회사가 키 주인에게 사용량만큼 청구해요. 앱 구독과 별개예요.",
    badge_key: "키 넣으면 바로 답", badge_free: "무료 등급", badge_web: "웹 검색", badge_on: "참여 중", badge_off: "쉬는 중",
    custom_h: "내 AI 직접 추가", custom_p: "OpenAI 호환 API라면 무엇이든(OpenRouter, Groq, 회사 게이트웨이 등) 이름을 붙여 넣을 수 있어요.",
    name: "부를 이름", base: "API 주소(https://…/v1)", model: "모델", key: "API 키", where: "키 받는 곳", how: "받는 법",
    test: "키 확인", save: "저장", clear: "지우기", pause: "잠시 쉬기", resume: "다시 참여", saved: "저장했어요", testing: "확인 중…", ok: "정상", fail: "실패",
    adv: "고급: API 주소 바꾸기", set_page: "설정됨", set_file: "설정됨(설정 파일)", close: "닫기", models_n: "개 모델",
    s3_h: "단톡방에 넣어요", s3_list: "연결된 그룹", s3_none: "아직 없어요. 아래 순서대로 하고 '다시 확인'을 눌러요.", s3_check: "다시 확인",
    s3_steps: ["아래 \"그룹에 봇 넣기\" 버튼 → 그룹 고르기 (주인이 넣으면 자동 연결, /bind 필요 없음)", "봇이 일반 메시지를 못 읽는다고 안내하면: @BotFather → /setprivacy → 내 봇 → Disable → 봇을 뺐다가 다시 넣기", "\"gemini, 안녕\" 또는 \"다들 자기소개 해 줘\"로 확인"],
    s4_h: "AI마다 따로 보이게", s4_p: "AI마다 텔레그램 봇을 하나씩 더 만들면, 단톡방에서 각자 다른 멤버로 보여요. 봇 이름과 사진은 직접 정해요.",
    s4_steps: ["@BotFather → /newbot → 원하는 이름(예: Claude)", "받은 토큰을 아래에 넣고 저장", "그 봇도 단톡방에 추가", "사진을 바꾸려면 @BotFather → /setuserpic → 직접 고른 이미지"],
    s4_none: "먼저 2단계에서 AI를 골라 주세요.", png: "사진 받기", bot_token: "이 AI의 봇 토큰",
    s5_h: "내 자료를 참고하게", s5_p: "내 노션·구글 드라이브를 읽기 전용으로 연결해요. 내가 공유한 페이지·폴더만 보이고, 주인 질문에만 쓰여요. 단톡방에서 /data on 을 해야 켜져요.",
    s6_h: "앱·에이전트·승인", s6_p: "API 키가 없는 앱(피클, 클로드 코드, 코덱스 등)은 여기서 만든 링크로 붙어요. 방을 확인할 때 답하고, 위험한 일은 내 승인을 기다려요.",
    s6_agents: "연결된 앱·에이전트", finish: "다 됐어요! 위의 \"채팅방 열기\"를 누르거나 단톡방으로 돌아가 AI들을 불러 보세요.", logout: "로그아웃", lang: "English",
    need_login: "로그인이 필요해요. 텔레그램에서 봇에게 1:1로 /settings 를 보내면 15분짜리 로그인 링크가 와요.",
    expired: "링크가 만료됐거나 이미 사용됐어요. 텔레그램에서 /settings 를 다시 보내 주세요.",
    apps_h: "채팅 앱 연결", apps_p: "하나 이상 쓰면 돼요. 앱마다 1회용 코드로 주인을 연결해서 나만 관리할 수 있어요.",
    f_app: "Application ID", f_pub: "Public Key", f_bot: "Bot Token", f_lsec: "Channel secret", f_ltok: "Channel access token (long-lived)",
    save_page: "AI 답변을 저장할 노션 페이지 주소 (비우면 연결된 첫 페이지)",
    f_tgtok: "봇 토큰 (@BotFather 가 준 것)", tg_ok: "텔레그램 연결됨:", tg_claim: "텔레그램 열기 → 시작(Start) 누르기", tg_claim_p: "1) 이 버튼을 누르고 텔레그램에서 시작(Start)을 누르면 주인으로 등록돼요:", tg_group: "그룹에 봇 넣기", tg_group_p: "2) 이 버튼으로 AI를 쓸 그룹을 고르면 그룹이 바로 연결돼요(/bind 필요 없음):", tg_privacy: "⚠️ 봇이 그룹의 일반 메시지를 못 읽는 설정이에요. @BotFather → /setprivacy → 내 봇 → Disable 을 누른 뒤 그룹에 봇을 넣으세요(이미 넣었다면 내보냈다 다시 넣기).",
    activate: "연결하기", connected: "연결됨", not_linked: "설정됨, 주인 연결 전", not_set: "설정 안 됨", open: "열기",
    sk_create: "Slack 앱 만들기 (자동 설정)", f_sktok: "Bot User OAuth Token (xoxb-…)", f_sksec: "Signing Secret", sk_ok: "Slack 연결 완료:", sk_claim_p: "Slack에서 Hanbang 앱에게 1:1 메시지로 이걸 보내면 주인으로 등록돼요:", sk_invite_p: "그다음 쓰고 싶은 채널에서 이렇게 보내면 자동으로 연결돼요:",
    dc_paste: "이 주소를 Developer Portal → General Information → Interactions Endpoint URL에 붙이고 Save Changes:", dc_invite: "그다음 봇을 서버에 추가:",
    ln_done: "웹훅을 설정했어요:", claim_then: "이걸 보내서 주인으로 연결하세요(디스코드: 아무 채널, 라인: 봇과 1:1 대화):", owner_ok: "주인이 이미 연결돼 있어요. ✓",
    s3_dc: "채널에서 /hanbang action:bind → /ask text:안녕 to:Everyone", s3_ln: "봇을 그룹에 초대 → /bind → \"클로드, 안녕\" 또는 \"다들 …\"",
    apv_h: "승인 대기", apv_none: "기다리는 요청이 없어요.", approve: "✅ 승인", reject: "❌ 거절",
    agent_new: "새 에이전트 링크", agent_group: "그룹", agent_name: "이름", agent_role: "권한", agent_create: "링크 만들기", agent_once: "지금 복사하세요. 한 번만 보여요. 그 AI에게만 주세요.", revoke: "막기", app_guides: "앱별 연결 방법",
    guard_h: "🛡️ 과금 안전장치", guard_p: "한방은 스스로 AI를 부르지 않아요. 사람의 메시지만 호출을 시작해요. 아래 한도가 요금 폭주를 막아요.",
    rc_h: "복구 코드를 저장해 두세요", rc_p: "설정 비밀번호를 잊어버려도, 이 코드가 있으면 저장한 AI 키를 다시 열 수 있어요. 비밀번호 관리자나 메모에 저장하세요. 이 화면에서만 보여요.", rc_saved: "저장했어요", rc_locked_h: "저장한 키가 잠겨 있어요", rc_locked_p: "설정 비밀번호(ADMIN_KEY)가 바뀌어서 예전에 저장한 키를 열 수 없어요. 처음 설치 때 받은 복구 코드를 넣으면 다시 열려요. 코드가 없다면 키를 다시 넣으면 돼요.", rc_unlock: "키 잠금 풀기", rc_bad: "복구 코드가 맞지 않아요.", rc_many: "시도가 너무 많아요. 1시간 뒤에 다시 해 주세요.", free_h: "방이 · 키 없이 바로 쓰는 무료 AI", free_tag: "무료", free_p: "설치하면 바로 대화할 수 있어요. \"방이, …\"라고 부르세요. 똑똑함은 유료 AI보다 덜하니 중요한 일엔 Claude·Gemini·GPT를 켜세요.", free_mode: "방이 켜기", free_auto: "자동 (다른 AI가 없을 때만)", free_on: "항상 켜기", free_off: "끄기", up_h: "새 버전 {v}이 나왔어요", up_p: "Deploy 버튼으로 설치했다면 매주 저절로 업데이트돼요(0.10 이전 설치는 한 번만 업데이트 파일을 추가해야 해요). Claude Code로 설치했다면 README의 업데이트 한 줄을 실행하세요.", up_how: "업데이트하는 법", g_tele: "익명 설치 통계 보내기 (나라·버전만, 하루 1번)", g_len: "답변 길이", len_auto: "자동 (보고서·자세히 요청엔 길게)", len_short: "항상 짧게", len_long: "항상 길게",
    g_daily: "하루 AI 호출 수(전체)", g_hour: "그룹별 시간당 AI 답변 수", g_round: "한 번에 답하는 AI 수", g_user: "1인 10분당 호출 수", g_leader: "리더 모드(AI 3개 이상, 호출 +2)", g_push: "라인 유료 푸시 메시지",
    on_l: "켜기", off_l: "끄기", usage_h: "오늘 AI 호출", week: "· 최근 7일:", calls: "회", tok: "토큰 입력/출력", usage_none: "오늘은 아직 AI 호출이 없어요.",
  },
  en: {
    title: "Hanbang setup", sub: "Follow the steps and your group gets an AI team. Keys are encrypted in your own cloud and never shown again.",
    hero_tag: "One group, many AIs", hero_h: "The AIs you used one by one,<br>now in one group chat.", hero_p: "Call them by name and they answer in turn.<br>No more pasting the same request into five apps.",
    ex_btn: "See example", ex_h: "How it answers", ex_note: "Example only. Add a key and the real AI answers.", you: "me",
    steps: ["Start", "Pick AIs", "Add to group", "Bot per AI", "Your data", "Apps & approvals"],
    next: "Next", prev: "Back", done: "Done", optional: "optional",
    s1_h: "You're set up", s1_bot: "Telegram bot", s1_owner: "Owner", s1_ok: "done", s1_go: "Pick your AIs",
    s1_p: "Now pick the AIs for your group and paste each one's API key. One is enough to start.",
    s2_h: "Pick your AI team", s2_p: "Tap a card and add its key; that AI starts answering in your group. More AIs means more viewpoints when you say \"everyone\".",
    cost_h: "💳 About costs — please read",
    cost: ["Each AI company bills the account that owns the key used, not Hanbang.", "App subscriptions (Claude Pro, ChatGPT Plus, Gemini plans…) are separate from API usage. Even with a subscription, calls from here are billed as API usage.", "APIs are pay-as-you-go: longer chats and answers cost more. \"everyone\" costs one call per AI.", "Set a monthly spending limit in each company's console. Hanbang also caps replies per group per hour (default 60).", "AIs marked 'free tier' cost nothing within their free limits, but your chats may be used to improve that company's services."],
    badge_paid: "pay as you go", cost_card: "Cost: this company bills the key owner for usage. Separate from app subscriptions.",
    badge_key: "key → instant replies", badge_free: "free tier", badge_web: "web search", badge_on: "on", badge_off: "paused",
    custom_h: "Add your own AI", custom_p: "Any OpenAI-compatible API (OpenRouter, Groq, a company gateway…) with a name you choose.",
    name: "Name to call it", base: "API address (https://…/v1)", model: "Model", key: "API key", where: "Get a key", how: "How",
    test: "Check key", save: "Save", clear: "Clear", pause: "Pause", resume: "Resume", saved: "Saved", testing: "Checking…", ok: "OK", fail: "Failed",
    adv: "Advanced: API address", set_page: "set", set_file: "set (settings file)", close: "Close", models_n: " models",
    s3_h: "Add it to your group", s3_list: "Connected groups", s3_none: "None yet. Follow the steps below, then tap 'Check again'.", s3_check: "Check again",
    s3_steps: ["Press \"Add the bot to a group\" below and pick a group (when the owner adds it, it connects by itself; no /bind needed)", "If the bot says it cannot read normal messages: @BotFather → /setprivacy → your bot → Disable → remove and re-add the bot", "Try \"gemini, hi\" or \"everyone, introduce yourselves\""],
    s4_h: "Each AI as its own member", s4_p: "Make one more Telegram bot per AI and each shows up as its own member. You choose the bot's name and picture.",
    s4_steps: ["@BotFather → /newbot → any name (e.g. Claude)", "Paste the token below and save", "Add that bot to the group too", "To set a picture: @BotFather → /setuserpic → an image you choose"],
    s4_none: "Pick an AI in step 2 first.", png: "Download picture", bot_token: "This AI's bot token",
    s5_h: "Let them read your docs", s5_p: "Connect your own Notion and Google Drive, read only. Only pages and folders you share are visible, only for your questions, and only after /data on in the group.",
    s6_h: "Apps, agents and approvals", s6_p: "Apps with no API key (Pickle, Claude Code, Codex…) join through a link you make here. They answer when they check the room; risky actions wait for your approval.",
    s6_agents: "Connected apps and agents", finish: "All set! Press \"Open chat room\" at the top, or go back to your group, and call your AIs.", logout: "Sign out", lang: "한국어",
    need_login: "Please sign in: send /settings to the bot in a 1:1 chat and open the 15-minute link it sends.",
    expired: "This link expired or was already used. Send /settings to the bot again.",
    apps_h: "Connect your chat app", apps_p: "Use one or more. Each needs its own owner link (a one-time code) so only you control it.",
    f_app: "Application ID", f_pub: "Public Key", f_bot: "Bot Token", f_lsec: "Channel secret", f_ltok: "Channel access token (long-lived)",
    save_page: "Notion page to save AI answers under (empty = the first connected page)",
    f_tgtok: "Bot token (from @BotFather)", tg_ok: "Telegram connected:", tg_claim: "Open Telegram → press Start", tg_claim_p: "1) Tap this and press Start in Telegram to become the owner:", tg_group: "Add the bot to a group", tg_group_p: "2) Pick the group for your AIs with this button; it connects by itself (no /bind needed):", tg_privacy: "⚠️ The bot cannot read normal group messages yet. In @BotFather: /setprivacy → your bot → Disable, then add the bot to the group (remove and re-add it if it is already there).",
    activate: "Connect", connected: "connected", not_linked: "set up, owner not linked yet", not_set: "not set up", open: "open",
    sk_create: "Create the Slack app (pre-filled)", f_sktok: "Bot User OAuth Token (xoxb-…)", f_sksec: "Signing Secret", sk_ok: "Slack connected:", sk_claim_p: "In Slack, send this to the Hanbang app in a direct message to become the owner:", sk_invite_p: "Then, in the channel you want, send this and it connects by itself:",
    dc_paste: "Paste this into Developer Portal → General Information → Interactions Endpoint URL → Save Changes:", dc_invite: "Then add the bot to your server:",
    ln_done: "Webhook set for", claim_then: "Link yourself as owner by sending this (Discord: in any channel; LINE: in a 1:1 chat with the bot):", owner_ok: "Owner already linked. ✓",
    s3_dc: "in the channel: /hanbang action:bind, then /ask text:hello to:Everyone", s3_ln: "invite the bot to the group, send /bind, then \"claude, hello\" or \"everyone, …\"",
    apv_h: "Waiting for your approval", apv_none: "Nothing waiting.", approve: "✅ Approve", reject: "❌ Reject",
    agent_new: "New agent link", agent_group: "Group", agent_name: "Name", agent_role: "Access", agent_create: "Create link", agent_once: "Copy it now. It is shown only once; give it only to that AI.", revoke: "Revoke", app_guides: "How each app joins",
    guard_h: "🛡️ Spending guard", guard_p: "Hanbang never calls an AI on its own: only a person's message starts a round. These limits stop runaway costs.",
    rc_h: "Save your recovery code", rc_p: "If you ever forget the setup password, this code unlocks your saved AI keys again. Keep it in a password manager or a note. It is shown only here.", rc_saved: "I saved it", rc_locked_h: "Your saved keys are locked", rc_locked_p: "The setup password (ADMIN_KEY) changed, so the keys saved before cannot be opened. Enter the recovery code you saved when you installed. No code? Just enter your keys again.", rc_unlock: "Unlock keys", rc_bad: "That recovery code does not match.", rc_many: "Too many tries. Try again in an hour.", free_h: "Bangi · a free AI with no key", free_tag: "Free", free_p: "Chat right after installing. Call it \"bangi, …\". It is less capable than paid AIs, so turn on Claude, Gemini or GPT for important work.", free_mode: "Bangi", free_auto: "Auto (only when no other AI is on)", free_on: "Always on", free_off: "Off", up_h: "Hanbang {v} is out", up_p: "Installed with the Deploy button? It updates itself every week (installs from before 0.10 need the update file added once). Installed with Claude Code? Run the one-line update in the README.", up_how: "How to update", g_tele: "Send anonymous install stats (country and version only, once a day)", g_len: "Answer length", len_auto: "Auto (long when you ask for a report or detail)", len_short: "Always short", len_long: "Always long",
    g_daily: "AI calls per day (all groups)", g_hour: "AI replies per group per hour", g_round: "AIs per round", g_user: "Rounds per person per 10 min", g_leader: "Leader mode (3+ AIs, +2 calls)", g_push: "LINE paid push messages",
    on_l: "on", off_l: "off", usage_h: "AI calls today", week: "· last 7 days:", calls: "calls", tok: "tokens in/out", usage_none: "No AI calls yet today.",
  },
  ja: {
    title: "Hanbang の設定", sub: "手順どおりに進めると、グループにAIチームができます。キーは自分のクラウドに暗号化して保存され、二度と表示されません。",
    hero_tag: "ひとつのグループに、たくさんのAI", hero_h: "別々に呼んでいたAIが、<br>ひとつのグループに。", hero_p: "名前で呼ぶと、AIたちが順番に答えます。<br>同じ依頼をいくつものアプリに書き直す必要はありません。",
    ex_btn: "例を見る", ex_h: "こんなふうに答えます", ex_note: "例の画面です。キーを入れると実際のAIが答えます。", you: "自分",
    steps: ["スタート", "AIを選ぶ", "グループに追加", "AIごとのボット", "自分の資料", "アプリ・承認"],
    next: "次へ", prev: "戻る", done: "完了", optional: "任意",
    s1_h: "準備できました", s1_bot: "Telegram ボット", s1_owner: "オーナー", s1_ok: "完了", s1_go: "AIを選ぶ",
    s1_p: "グループで働くAIを選び、それぞれのAPIキーを入れるだけです。1つでも始められます。",
    s2_h: "一緒に働くAIを選ぶ", s2_p: "カードを押してキーを入れると、そのAIがすぐグループで答えます。多く選ぶほど「みんな、」で呼んだときの意見が増えます。",
    cost_h: "💳 料金について — 必ずお読みください",
    cost: ["AIの料金は Hanbang ではなく、各AI会社が使われたキーの持ち主に請求します。", "アプリのサブスク(Claude Pro、ChatGPT Plus、Gemini など)とAPI利用料は別です。サブスク中でも、ここから呼ぶとAPI料金がかかります。", "APIは使った分(会話と答えの長さ)だけ課金されます。「みんな、」で呼ぶとAIの数だけかかります。", "各社のコンソールで月の利用上限を必ず設定してください。Hanbang も下の安全装置で上限をかけます。", "「無料枠」のAIは無料の範囲ではお金がかかりませんが、会話がサービス改善に使われることがあります。"],
    badge_paid: "使った分だけ課金", cost_card: "料金: この会社がキーの持ち主に使用量分を請求します。アプリのサブスクとは別です。",
    badge_key: "キーを入れるとすぐ回答", badge_free: "無料枠", badge_web: "ウェブ検索", badge_on: "参加中", badge_off: "休止中",
    custom_h: "自分のAIを追加", custom_p: "OpenAI互換APIなら何でも(OpenRouter、Groq、社内ゲートウェイなど)名前をつけて追加できます。",
    name: "呼ぶ名前", base: "APIアドレス(https://…/v1)", model: "モデル", key: "APIキー", where: "キーの取得先", how: "手順",
    test: "キーを確認", save: "保存", clear: "消去", pause: "一時休止", resume: "再開", saved: "保存しました", testing: "確認中…", ok: "OK", fail: "失敗",
    adv: "詳細: APIアドレスを変更", set_page: "設定済み", set_file: "設定済み(設定ファイル)", close: "閉じる", models_n: "個のモデル",
    s3_h: "グループに追加する", s3_list: "接続中のグループ", s3_none: "まだありません。下の手順のあと「再確認」を押してください。", s3_check: "再確認",
    s3_steps: ["下の「ボットをグループに追加」→ グループを選ぶ(オーナーが追加すると自動で接続、/bind 不要)", "ボットが普通のメッセージを読めないと案内したら: @BotFather → /setprivacy → 自分のボット → Disable → ボットを外して追加し直す", "「gemini、こんにちは」や「みんな、自己紹介して」で確認"],
    s4_h: "AIごとに別メンバーとして", s4_p: "AIごとにTelegramボットをもう1つ作ると、グループで別々のメンバーとして表示されます。名前と写真は自分で決めます。",
    s4_steps: ["@BotFather → /newbot → 好きな名前(例: Claude)", "もらったトークンを下に入れて保存", "そのボットもグループに追加", "写真は @BotFather → /setuserpic で自分で選んだ画像を"],
    s4_none: "先にステップ2でAIを選んでください。", png: "画像を保存", bot_token: "このAIのボットトークン",
    s5_h: "自分の資料を参照させる", s5_p: "自分のNotionとGoogleドライブを読み取り専用でつなぎます。共有したページ・フォルダだけが見え、オーナーの質問にだけ使われ、グループで /data on のあとに有効になります。",
    s6_h: "アプリ・エージェント・承認", s6_p: "APIキーのないアプリは、ここで作るリンクで参加します。部屋を確認したときに答え、危険な操作はあなたの承認が必要です。",
    s6_agents: "接続中のアプリ・エージェント", finish: "完了です!上の「チャットを開く」を押すか、グループに戻ってAIを呼んでみてください。", logout: "ログアウト", lang: "English",
    need_login: "ログインが必要です。ボットとの1対1トークで /settings を送ると、15分有効のログインリンクが届きます。",
    expired: "リンクの期限が切れたか、すでに使われています。/settings をもう一度送ってください。",
    apps_h: "チャットアプリをつなぐ", apps_p: "1つ以上使えます。アプリごとに1回限りのコードでオーナーをつなぐので、管理できるのはあなただけです。",
    f_app: "Application ID", f_pub: "Public Key", f_bot: "Bot Token", f_lsec: "チャネルシークレット", f_ltok: "チャネルアクセストークン(長期)",
    save_page: "AIの回答を保存する Notion ページのURL(空欄なら接続済みの最初のページ)",
    f_tgtok: "ボットトークン(@BotFather から)", tg_ok: "Telegram 接続済み:", tg_claim: "Telegram を開く → 開始(Start)を押す", tg_claim_p: "1) これを押して Telegram で開始(Start)を押すとオーナーになります:", tg_group: "ボットをグループに追加", tg_group_p: "2) このボタンでAIを使うグループを選ぶと自動で接続されます(/bind 不要):", tg_privacy: "⚠️ ボットがグループの普通のメッセージをまだ読めません。@BotFather → /setprivacy → 自分のボット → Disable を押してからグループに追加してください(追加済みなら一度外して追加し直す)。",
    activate: "接続する", connected: "接続済み", not_linked: "設定済み・オーナー未接続", not_set: "未設定", open: "開く",
    sk_create: "Slack アプリを作る(自動設定)", f_sktok: "Bot User OAuth Token (xoxb-…)", f_sksec: "Signing Secret", sk_ok: "Slack に接続しました:", sk_claim_p: "Slack で Hanbang アプリに1対1でこれを送るとオーナーになります:", sk_invite_p: "次に使いたいチャンネルでこれを送ると自動で接続されます:",
    dc_paste: "これを Developer Portal → General Information → Interactions Endpoint URL に貼って Save Changes:", dc_invite: "次にボットをサーバーに追加:",
    ln_done: "Webhook を設定しました:", claim_then: "これを送ってオーナーとして接続してください(Discord: どのチャンネルでも、LINE: ボットとの1対1トーク):", owner_ok: "オーナーは接続済みです。✓",
    s3_dc: "チャンネルで /hanbang action:bind → /ask text:こんにちは to:Everyone", s3_ln: "ボットをグループに招待 → /bind → 「claude、こんにちは」や「みんな、…」",
    apv_h: "承認待ち", apv_none: "待っているリクエストはありません。", approve: "✅ 承認", reject: "❌ 却下",
    agent_new: "新しいエージェントリンク", agent_group: "グループ", agent_name: "名前", agent_role: "権限", agent_create: "リンクを作る", agent_once: "今コピーしてください。表示は一度だけです。そのAIだけに渡してください。", revoke: "無効にする", app_guides: "アプリごとの参加方法",
    guard_h: "🛡️ 料金の安全装置", guard_p: "Hanbang が自分からAIを呼ぶことはありません。人のメッセージだけが呼び出しを始めます。下の上限で料金の暴走を防ぎます。",
    rc_h: "復旧コードを保存してください", rc_p: "設定パスワードを忘れても、このコードがあれば保存したAIキーをもう一度開けます。パスワード管理アプリやメモに保存してください。表示はここだけです。", rc_saved: "保存しました", rc_locked_h: "保存したキーがロックされています", rc_locked_p: "設定パスワード(ADMIN_KEY)が変わったため、以前保存したキーを開けません。インストール時に保存した復旧コードを入れてください。コードがなければキーを入れ直してください。", rc_unlock: "キーのロックを解除", rc_bad: "復旧コードが一致しません。", rc_many: "試行回数が多すぎます。1時間後に試してください。", free_h: "バンギ・キー不要の無料AI", free_tag: "無料", free_p: "インストールしてすぐ話せます。「bangi、…」と呼んでください。有料AIほど賢くないので、大事な用事には Claude・Gemini・GPT を使ってください。", free_mode: "バンギ", free_auto: "自動(他のAIがないときだけ)", free_on: "常にオン", free_off: "オフ", up_h: "新しいバージョン {v} が出ました", up_p: "Deploy ボタンでインストールした場合は毎週自動で更新されます(0.10 より前のインストールは更新ファイルを一度追加してください)。Claude Code でインストールした場合は README の1行コマンドを実行してください。", up_how: "更新のしかた", g_tele: "匿名のインストール統計を送る(国とバージョンのみ、1日1回)", g_len: "答えの長さ", len_auto: "自動(レポートや詳しくと頼むと長く)", len_short: "いつも短く", len_long: "いつも長く",
    g_daily: "1日のAI呼び出し数(全体)", g_hour: "グループごとの1時間のAI返信数", g_round: "1回に答えるAIの数", g_user: "1人あたり10分の呼び出し数", g_leader: "リーダーモード(AI3つ以上、呼び出し+2)", g_push: "LINE 有料プッシュメッセージ",
    on_l: "オン", off_l: "オフ", usage_h: "今日のAI呼び出し", week: "· 直近7日:", calls: "回", tok: "トークン 入力/出力", usage_none: "今日はまだAI呼び出しがありません。",
  },
};

const APP_CARDS = {
  sk: { en: ["Press \"Create the Slack app\" below → pick your workspace → Next → Create (everything is filled in for you)", "Press Install to Workspace → Allow", "OAuth & Permissions: copy the Bot User OAuth Token (xoxb-…) below. Basic Information: copy the Signing Secret below", "Press Connect, then send the claim message it shows to the Hanbang app in a direct message", "In any channel, type /invite @Hanbang: it connects by itself. Talk normally: \"claude, …\" or \"everyone, …\"", "Company Slack: if you see \"Request to Install\" instead of Install, your workspace admin must approve the app first (Slack sends them the request). No admin nearby? Make a free workspace of your own at slack.com/get-started and use it there"],
        ko: ["아래 \"Slack 앱 만들기\" → 워크스페이스 선택 → Next → Create (설정은 다 채워져 있어요)", "Install to Workspace → 허용", "OAuth & Permissions 의 Bot User OAuth Token(xoxb-…)과 Basic Information 의 Signing Secret 을 아래에 붙여넣기", "연결하기 → 나온 claim 메시지를 Slack에서 Hanbang 앱에게 1:1로 보내기", "쓰고 싶은 채널에서 /invite @Hanbang → 자동 연결. 평소처럼 \"claude, …\" \"everyone, …\" 라고 말하면 돼요", "회사 Slack에서 Install 대신 \"Request to Install\"이 보이면 워크스페이스 관리자가 먼저 승인해야 해요(Slack이 관리자에게 요청을 보내요). 관리자 승인이 어렵다면 slack.com/get-started 에서 무료 워크스페이스를 직접 만들어 쓰세요"],
        ja: ["下の「Slack アプリを作る」→ ワークスペースを選ぶ → Next → Create(設定は入力済み)", "Install to Workspace → 許可", "OAuth & Permissions の Bot User OAuth Token(xoxb-…)と Basic Information の Signing Secret を下に貼る", "接続する → 表示された claim メッセージを Slack で Hanbang アプリに1対1で送る", "使いたいチャンネルで /invite @Hanbang → 自動で接続。「claude, …」「everyone, …」と普通に話せます", "会社の Slack で Install の代わりに「Request to Install」と出たら、ワークスペース管理者の承認が先に必要です。難しければ slack.com/get-started で自分用の無料ワークスペースを作って使ってください"] },
  tg: { en: ["In Telegram, open @BotFather → /newbot → type a name, then a username ending in \"bot\" → copy the token it sends", "Paste the token below → Connect", "Press \"Open Telegram → press Start\": you become the owner", "Press \"Add the bot to a group\" and pick a group: it connects by itself"],
        ko: ["텔레그램에서 @BotFather → /newbot → 이름 입력 → 끝이 bot 인 아이디 입력 → 받은 토큰 복사", "아래에 토큰 붙여 넣기 → 연결하기", "\"텔레그램 열기 → 시작\" 버튼을 누르면 주인으로 등록돼요", "\"그룹에 봇 넣기\" 버튼으로 그룹을 고르면 자동으로 연결돼요"],
        ja: ["Telegram で @BotFather → /newbot → 名前を入力 → 末尾が bot のユーザー名を入力 → 届いたトークンをコピー", "下にトークンを貼る → 接続する", "「Telegram を開く → 開始」を押すとオーナーになります", "「ボットをグループに追加」でグループを選ぶと自動で接続されます"] },
  dc: { en: ["discord.com/developers/applications → New Application (name it e.g. Hanbang)", "General Information: copy Application ID and Public Key below", "Bot → Reset Token → copy the Bot Token below (no privileged intents needed)", "Save, then Activate: paste the Interactions Endpoint URL it shows into General Information → Save Changes", "Invite the bot with the link, run the claim command, then /hanbang action:bind in your channel"],
        ko: ["discord.com/developers/applications → New Application (이름 예: Hanbang)", "General Information 에서 Application ID와 Public Key를 아래에 복사", "Bot → Reset Token → Bot Token을 아래에 복사(특별 권한 필요 없음)", "저장 → 활성화: 나온 Interactions Endpoint URL을 General Information에 붙이고 Save Changes", "링크로 봇 초대 → 주인 연결 명령 → 채널에서 /hanbang action:bind"],
        ja: ["discord.com/developers/applications → New Application(名前は例えば Hanbang)", "General Information の Application ID と Public Key を下にコピー", "Bot → Reset Token → Bot Token を下にコピー(特別なインテントは不要)", "保存 → 有効にする: 表示された Interactions Endpoint URL を General Information に貼って Save Changes", "リンクでボットを招待 → オーナー接続コマンド → チャンネルで /hanbang action:bind"] },
  ln: { en: ["developers.line.biz/console → create a Provider → Messaging API channel", "Basic settings: copy the Channel secret; Messaging API: issue a long-lived Channel access token", "Messaging API tab: allow the bot to join group chats; in LINE Official Account Manager turn off auto-reply and greeting messages", "Save, then Activate (Hanbang sets the webhook), and turn on Use webhook in the console", "Add the bot as a friend → claim in a 1:1 chat → invite it to a group → /bind. Answers use free replies only; paid push is off"],
        ko: ["developers.line.biz/console → Provider 만들기 → Messaging API 채널", "Basic settings 의 Channel secret 복사, Messaging API 에서 장기 Channel access token 발급", "Messaging API 탭: 그룹 참여 허용, LINE Official Account Manager 에서 자동 응답·인사 메시지 끄기", "저장 → 활성화(웹훅 자동 설정) → 콘솔에서 Use webhook 켜기", "봇 친구 추가 → 1:1 대화에서 주인 연결 → 그룹 초대 → /bind. 답은 무료 답장만 써요(유료 푸시 꺼짐)"],
        ja: ["developers.line.biz/console → プロバイダー作成 → Messaging API チャネル", "チャネル基本設定のチャネルシークレットをコピー、Messaging API 設定で長期のチャネルアクセストークンを発行", "Messaging API 設定: グループトーク参加を許可、LINE Official Account Manager で応答メッセージとあいさつメッセージをオフ", "保存 → 有効にする(Webhook を自動設定)→ コンソールで Webhook の利用をオン", "ボットを友だち追加 → 1対1トークでオーナー接続 → グループに招待 → /bind。返信は無料の応答メッセージだけを使います(有料プッシュはオフ)"] },
};


const DATA_CARDS = {
  NOTION_TOKEN: { label: "Notion", url: "https://www.notion.so/profile/integrations",
    ko: ["New integration → Internal → 기능: '콘텐츠 읽기' (AI 답변을 노션에 저장하려면 '콘텐츠 삽입'도 켜기)", "Internal Integration Secret(ntn_…) 복사해 아래에 넣기", "허용할 페이지마다 ••• → 연결 → 이 통합 추가", "단톡방·채팅방에서 \"노션에 저장\" 하면 방금 AI 답변이 노션 새 페이지로 저장돼요"],
    en: ["New integration → Internal → capabilities: Read content (turn on Insert content too, to save AI answers)", "Copy the Internal Integration Secret (ntn_…) here", "On each allowed page: ••• → Connections → add it", "Say \"save to notion\" in a group or the web room to save the latest AI answers as a new page"],
    ja: ["New integration → Internal → 機能: コンテンツを読み取る(AIの回答を保存するなら「コンテンツを挿入」もオン)", "Internal Integration Secret(ntn_…) を下に貼る", "許可するページごとに ••• → コネクト → このインテグレーションを追加", "グループやWebルームで「Notionに保存」と言うと、直前のAIの回答が新しいページに保存されます"] },
  GDRIVE_SA_JSON: { label: "Google Drive", url: "https://console.cloud.google.com/iam-admin/serviceaccounts",
    ko: ["Google Cloud 프로젝트에서 'Google Drive API' 사용 설정", "서비스 계정 → 키 → JSON 키 다운로드", "JSON 내용을 통째로 아래에 붙여넣기", "허용할 폴더만 서비스 계정 이메일에 '뷰어'로 공유"],
    en: ["Enable 'Google Drive API' in a Google Cloud project", "Service account → Keys → download a JSON key", "Paste the whole JSON below", "Share only allowed folders with the service-account email as Viewer"] },
};

function renderPage(sess, st) {
  const lang = sess.lang;
  const t = TXT[lang] || TXT.en;
  const ais = CATALOG.map((a) => ({
    id: a.id, label: a.label, maker: a.maker, kind: a.kind, keyField: a.keyField, modelField: a.modelField, base: a.base || "",
    prefix: a.prefix || "", keyUrl: a.keyUrl || "", free: !!a.free, web: !!a.web, steps: a[lang] || a.en, warn: a.warn ? a.warn[lang] || a.warn.en : "",
    nick: "", role: ROLES[a.id] ? ROLES[a.id][lang] || ROLES[a.id].en : "",
    ex: EXAMPLES[a.id] ? { q: EXAMPLES[a.id].q[lang] || EXAMPLES[a.id].q.en, a: EXAMPLES[a.id].a[lang] || EXAMPLES[a.id].a.en } : null,
    svg: avatarSvg(a.kind === "app" ? "app" : a.id, 64, a.label),
  }));
  const data = {
    t, lang, csrf: sess.csrf, st, ais, customSlots: CUSTOM_SLOTS, customSvg: avatarSvg("custom", 64),
    heroSvg: ["claude", "gemini", "gpt", "solar"].map((id) => avatarSvg(id, 72)),
    dataCards: Object.fromEntries(Object.entries(DATA_CARDS).map(([k, v]) => [k, { label: v.label, url: v.url, steps: v[lang] || v.en }])),
    appCards: Object.fromEntries(Object.entries(APP_CARDS).map(([k, v]) => [k, { ...v, steps: v[lang] || v.en }])),
  };
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${t.title}</title><style>${CSS}</style></head><body>
<header><div class="brand">${lang === "ko" ? `한방 <span class=mut style="font-weight:500">Hanbang</span>` : "Hanbang"}</div><div class="hb"><a href="/admin/room" style="background:#5b3fd6;color:#fff;text-decoration:none;font-weight:600;padding:8px 14px;border-radius:10px">${lang === "ko" ? "채팅방 열기" : lang === "ja" ? "チャットを開く" : "Open chat room"}</a><select id="lg" aria-label="Language"><option value="en"${lang === "en" ? " selected" : ""}>English</option><option value="ja"${lang === "ja" ? " selected" : ""}>日本語</option><option value="ko"${lang === "ko" ? " selected" : ""}>한국어</option></select><button id="lo" class="ghost">${t.logout}</button></div></header>
<main><div id="intro"><h1>${t.title}</h1><p class="sub">${t.sub}</p></div><ol id="stepper"></ol><div id="rec"></div><section id="panel"></section>
<nav class="nav"><button id="prev" class="ghost">${t.prev}</button><button id="next" class="pri">${t.next}</button></nav></main>
<div id="sheet" class="sheet" hidden><div class="sheet-in" id="sheet-in"></div></div>
<script>const D=${JSON.stringify(data).replace(/</g, "\\u003c")};${JS}</script></body></html>`;
}

const CSS = `
:root{color-scheme:light dark;--bg:#f7f4fb;--fg:#24212b;--mut:#74707d;--card:#fff;--line:#e8e2f1;--acc:#5b3fb5;--acc2:#efe9fb;--ok:#1d7a3e;--okb:#e5f4ea;--bad:#c0362c;--sh:0 1px 2px rgba(0,0,0,.04),0 4px 14px rgba(0,0,0,.05)}
@media(prefers-color-scheme:dark){:root{--bg:#1a1820;--fg:#eeebf3;--mut:#a6a1b0;--card:#25222c;--line:#3a3543;--acc:#a58cf0;--acc2:#2f2840;--ok:#62c483;--okb:#1f3326;--bad:#ff7b6e}}
*{box-sizing:border-box}body{margin:0;font:15px/1.55 system-ui,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;background:var(--bg);color:var(--fg)}
header{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;max-width:760px;margin:0 auto}.brand{font-weight:800;letter-spacing:-.02em}.hb{display:flex;gap:6px}
main{max-width:760px;margin:0 auto;padding:4px 16px 90px}h1{font-size:24px;margin:6px 0 4px;letter-spacing:-.02em}h2{font-size:19px;margin:0 0 6px}h3{font-size:15px;margin:22px 0 8px}
.sub{color:var(--mut);margin:0 0 16px}p{margin:0 0 10px}.mut{color:var(--mut)}
#stepper{display:flex;gap:6px;list-style:none;padding:0;margin:0 0 18px;overflow-x:auto}
#stepper li{flex:1;min-width:54px;font-size:12px;line-height:1.3;color:var(--mut);cursor:pointer;padding-top:8px;border-top:4px solid var(--line)}
#stepper li.on{color:var(--fg);border-color:var(--acc);font-weight:600}#stepper li.ok{border-color:var(--ok)}
#panel{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:18px;box-shadow:var(--sh)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;margin-top:12px}
.ai{display:flex;gap:12px;align-items:flex-start;text-align:left;background:var(--card);border:1.5px solid var(--line);border-radius:16px;padding:12px;cursor:pointer;color:inherit;font:inherit;width:100%}
.ai:hover{border-color:var(--acc)}.ai.sel{border-color:var(--ok);background:var(--okb)}.ai svg{flex:none;border-radius:16px}
.ai b{display:block;font-size:15.5px}.ai .nick{font-size:12.5px;color:var(--mut)}.ai .role{font-size:13px;margin:4px 0 6px;color:var(--mut)}
.hero2{text-align:center;padding:22px 14px 20px;border-radius:22px;background:linear-gradient(160deg,#ece4fb,#f8e9f4);border:1px solid #e2d6f6}
@media(prefers-color-scheme:dark){.hero2{background:linear-gradient(160deg,#2c2540,#33253a);border-color:#43385a}}
.hero2 .pill{display:inline-block;font-size:13px;font-weight:600;padding:5px 12px;border-radius:99px;background:rgba(255,255,255,.75);color:var(--acc)}
.hero2 h1{font-size:28px;line-height:1.25;margin:12px 0 8px;letter-spacing:-.03em}.hero2 p{color:var(--mut);font-size:14.5px}
.faces{display:flex;justify-content:center;gap:10px;margin-top:14px}.faces span{display:inline-block;border-radius:18px;box-shadow:0 6px 16px rgba(80,50,140,.18)}.faces svg{display:block;border-radius:18px}
.chat{border:1px solid var(--line);border-radius:14px;padding:12px;background:var(--bg)}.chat small{display:block;font-size:11.5px;color:var(--mut);margin-bottom:2px}
.chat .me{margin-left:auto;max-width:82%;background:var(--acc);color:#fff;padding:8px 12px;border-radius:14px 14px 4px 14px;width:fit-content;font-size:14px}.chat .me small{color:#e8e0ff}
.chat .bot{display:flex;gap:8px;align-items:flex-start;margin-top:8px}.chat .bot svg{flex:none;border-radius:8px}.chat .bot div{background:var(--card);border:1px solid var(--line);padding:8px 12px;border-radius:14px 14px 14px 4px;font-size:14px;max-width:85%}
.tag.ex{background:transparent;border:1px solid var(--line);color:var(--fg)}
details.cost summary{cursor:pointer;color:var(--fg);list-style-position:inside}details.cost ul{margin-bottom:0}
.cost{background:#fff8e6;border-color:#f1d9a0}@media(prefers-color-scheme:dark){.cost{background:#2e2818;border-color:#5a4a22}}.tag.pay{background:#fff1d6;color:#9a6100}
.tag{display:inline-block;font-size:11.5px;padding:2px 8px;border-radius:99px;background:var(--acc2);color:var(--acc);margin:2px 4px 0 0}.tag.ok{background:var(--okb);color:var(--ok)}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}.steps{margin:6px 0 12px;padding-left:20px;color:var(--mut);font-size:14px}.steps li{margin:3px 0}
label{display:block;font-size:13px;color:var(--mut);margin-top:10px}input,textarea{width:100%;margin-top:4px;font:14px ui-monospace,SFMono-Regular,monospace;padding:10px 11px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg)}
button{font:inherit;font-size:14px;padding:8px 15px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);cursor:pointer}
button.pri{background:var(--acc);border-color:var(--acc);color:#fff}button.ghost{background:transparent}.r{font-size:13px}.r.ok{color:var(--ok)}.r.bad{color:var(--bad)}
a{color:var(--acc)}a.btn{display:inline-block;text-decoration:none;font-size:15px;padding:11px 18px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--fg)}a.btn.pri{background:var(--acc);border-color:var(--acc);color:#fff;font-weight:600}.check{display:flex;gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line)}.check:last-child{border:0}.dot{width:22px;height:22px;border-radius:50%;background:var(--okb);color:var(--ok);display:grid;place-items:center;font-size:13px;flex:none}
.nav{position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:space-between;gap:10px;padding:12px 16px;background:linear-gradient(transparent,var(--bg) 30%);max-width:760px;margin:0 auto}
.sheet{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:flex-end;justify-content:center;z-index:9}.sheet[hidden]{display:none}
.sheet-in{background:var(--card);width:100%;max-width:620px;max-height:90vh;overflow:auto;border-radius:20px 20px 0 0;padding:18px 18px 26px}
.hero{display:flex;gap:14px;align-items:center}.hero svg{border-radius:18px}.box{border:1px solid var(--line);border-radius:14px;padding:12px;margin-top:10px}
details summary{cursor:pointer;color:var(--mut);font-size:13px;margin-top:10px}
select{font:inherit;font-size:14px;padding:7px 10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg)}
.guard{border:1px solid #cfe3d6;background:#f2faf5;border-radius:14px;padding:12px;margin-top:14px}@media(prefers-color-scheme:dark){.guard{background:#1c2a22;border-color:#2f4a3a}}
.gg{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:4px 12px}.ut{width:100%;border-collapse:collapse;font-size:13px;margin-top:6px}.ut td{padding:4px 2px;border-bottom:1px solid var(--line)}
.pf{border:1px solid var(--line);border-radius:14px;padding:12px;margin-top:10px}.pf h3{margin:0 0 4px;display:flex;justify-content:space-between;gap:8px;align-items:center}
.once{background:var(--bg);border:1px dashed var(--acc);border-radius:10px;padding:10px;margin-top:8px;font:12.5px ui-monospace,monospace;word-break:break-all}code{font-size:12.5px;background:var(--bg);padding:1px 5px;border-radius:6px;word-break:break-all}
`;

// Client script: builds the wizard from D. All user-provided text goes through esc() or textContent.
const JS = `
const T=D.t;let step=0,S=D.st;const $=s=>document.querySelector(s);
const esc=x=>String(x==null?"":x).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function api(p,b){const r=await fetch(p,{method:"POST",headers:{"content-type":"application/json","x-csrf":D.csrf},body:JSON.stringify(b||{})});return r.json()}
const F=k=>S.fields[k]||{};const on=a=>a.kind!=="app"&&F(a.keyField).set&&F("OFF_"+a.id.toUpperCase()).value!=="1";
const customOn=i=>F("CUSTOM"+i+"_KEY").set&&F("CUSTOM"+i+"_NAME").value&&F("OFF_CUSTOM"+i).value!=="1";
const anyAI=()=>S.freeOn||D.ais.some(on)||[...Array(D.customSlots)].some((_,i)=>customOn(i+1));
const done=[()=>S.platforms.tg.owner||S.platforms.dc.owner||S.platforms.ln.owner,anyAI,()=>S.groups.length>0,()=>D.ais.some(a=>on(a)&&F("TG_TOKEN_"+a.id.toUpperCase()).set),()=>F("NOTION_TOKEN").set||F("GDRIVE_SA_JSON").set,()=>S.agents.length>0];
function stepper(){$("#stepper").innerHTML=T.steps.map((s,i)=>'<li class="'+(i===step?"on ":"")+(done[i]()&&i!==step?"ok":"")+'" data-i="'+i+'">'+(i+1)+". "+esc(s)+"</li>").join("");
for(const li of document.querySelectorAll("#stepper li"))li.onclick=()=>go(+li.dataset.i);
$("#prev").style.visibility=step?"visible":"hidden";$("#next").textContent=step===T.steps.length-1?T.done:T.next}
function go(i){step=Math.max(0,Math.min(T.steps.length-1,i));$("#intro").hidden=step>0;stepper();render();scrollTo(0,0)}
$("#prev").onclick=()=>go(step-1);$("#next").onclick=()=>{if(step===T.steps.length-1){$("#panel").innerHTML="<h2>🎉 "+esc(T.finish)+"</h2>";return}go(step+1)};
$("#lo").onclick=async()=>{await api("/admin/logout");location.reload()};$("#lg").onchange=async e=>{await api("/admin/lang",{lang:e.target.value});location.reload()};
const badge=a=>a.kind==="app"?'<span class="tag">'+esc(a.steps[a.steps.length-1])+"</span>":(on(a)?'<span class="tag ok">✓ '+T.badge_on+"</span>":F(a.keyField).set?'<span class="tag">'+T.badge_off+"</span>":'<span class="tag">'+T.badge_key+"</span>")+(a.free?'<span class="tag">'+T.badge_free+"</span>":'<span class="tag pay">'+T.badge_paid+"</span>")+(a.web?'<span class="tag">'+T.badge_web+"</span>":"");
function card(a){return '<button class="ai'+(on(a)?" sel":"")+'" data-id="'+a.id+'">'+a.svg+"<div><b>"+esc(a.label)+'</b><span class="nick">'+esc(a.maker)+'</span><div class="role">'+esc(a.role)+"</div>"+badge(a)+(a.ex?'<span class="tag ex">▶ '+T.ex_btn+"</span>":"")+"</div></button>"}
function recBox(){const R=$("#rec");if(!R)return;
if(S.locked){R.innerHTML='<div class="box" style="border-color:#c0392b"><b>'+esc(T.rc_locked_h)+'</b><p class="mut">'+esc(T.rc_locked_p)+'</p><input id="rc-in" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autocomplete="off" spellcheck="false"><div class="row"><button class="pri" id="rc-go">'+esc(T.rc_unlock)+'</button><span class="r" id="rc-r"></span></div></div>';
 $("#rc-go").onclick=async()=>{const r=await api("/admin/recover",{code:$("#rc-in").value});if(r.ok){S=r.state;render();stepper()}else $("#rc-r").textContent=r.error==="too_many"?T.rc_many:T.rc_bad};return}
if(S.recovery){R.innerHTML='<div class="box" style="border-color:#e0a100;background:rgba(255,194,61,.12)"><b>🔑 '+esc(T.rc_h)+'</b><p class="mut">'+esc(T.rc_p)+'</p><p style="font:600 18px ui-monospace,monospace;letter-spacing:1px;user-select:all">'+esc(S.recovery)+'</p><div class="row"><button class="pri" id="rc-ok">'+esc(T.rc_saved)+"</button></div></div>";
 $("#rc-ok").onclick=async()=>{const r=await api("/admin/recovery_saved");if(r.ok){S=r.state;recBox()}};return}
R.innerHTML=S.latest?'<div class="box" style="border-color:#5b3fd6"><b>⬆️ '+esc(T.up_h.replace("{v}",S.latest))+'</b><p class="mut">'+esc(T.up_p)+'</p><a target="_blank" rel="noopener" href="https://github.com/microgrooveo/hanbang/blob/main/skills/hanbang/references/troubleshooting.md#updates">'+esc(T.up_how)+" ↗</a></div>":""}
function render(){recBox();const P=$("#panel");
if(step===0){const PFS=S.platforms;P.innerHTML='<div class="hero2"><span class="pill">'+T.hero_tag+"</span><h1>"+T.hero_h+"</h1><p>"+T.hero_p+'</p><div class="faces">'+D.heroSvg.map((x,i)=>'<span style="transform:rotate('+[-6,3,-2,5][i]+'deg)">'+x+"</span>").join("")+'</div></div><h2 style="margin-top:18px">'+T.apps_h+'</h2><p class="mut">'+T.apps_p+"</p>"+
pfCard("sk","Slack",PFS.sk,"",[["SLACK_BOT_TOKEN",T.f_sktok,"secret"],["SLACK_SIGNING_SECRET",T.f_sksec,"secret"]])+pfCard("tg","Telegram",PFS.tg,PFS.tg.on?(PFS.tg.bot?"@"+esc(PFS.tg.bot):""):"",[["TG_TOKEN",T.f_tgtok,"secret"]])+
pfCard("dc","Discord",PFS.dc,"",[["DISCORD_APP_ID",T.f_app,"plain"],["DISCORD_PUBLIC_KEY",T.f_pub,"plain"],["DISCORD_BOT_TOKEN",T.f_bot,"secret"]])+
(PFS.ln.on?pfCard("ln","LINE",PFS.ln,"",[["LINE_CHANNEL_SECRET",T.f_lsec,"secret"],["LINE_CHANNEL_TOKEN",T.f_ltok,"secret"]]):"")+
'<div class="row" style="margin-top:14px"><button class="pri" id="g2">'+T.s1_go+"</button></div>";$("#g2").onclick=()=>go(1);wire(P);
for(const b of P.querySelectorAll("[data-act]"))b.onclick=async()=>{const pf=b.dataset.act,o=$("#act-"+pf);o.innerHTML=T.testing;const body={};for(const i of b.closest(".pf").querySelectorAll("input[id^=v-]"))if(i.value.trim())body[i.id.slice(2)]=i.value.trim();if(Object.keys(body).length){const sv=await api("/admin/save",body);if(sv.error){o.innerHTML='<span class="r bad">'+esc(T.fail+": "+sv.error)+"</span>";return}S=sv.state}const r=await api("/admin/platform",{pf});if(!r.ok){o.innerHTML='<span class="r bad">'+esc(T.fail+": "+r.error)+"</span>";return}
if(pf==="tg"){o.innerHTML="<p>"+T.tg_ok+" <b>"+esc(r.bot)+"</b></p>"+(r.claim_url?"<p>"+T.tg_claim_p+'</p><p><a class="btn pri" target="_blank" rel="noopener" href="'+esc(r.claim_url)+'">'+T.tg_claim+"</a></p>":"<p>"+T.owner_ok+"</p>")+"<p>"+T.tg_group_p+'</p><p><a class="btn" target="_blank" rel="noopener" href="'+esc(r.group_url)+'">'+T.tg_group+"</a></p>"+(r.privacy_ok?"":'<p class="r bad">'+esc(T.tg_privacy)+"</p>");$("#v-TG_TOKEN").value="";return}
if(r.slack){o.innerHTML="<p>"+T.sk_ok+" <b>"+esc(r.bot)+"</b></p>"+(r.claim?"<p>"+T.sk_claim_p+'</p><div class="once">'+esc(r.claim)+"</div>":"<p>"+T.owner_ok+"</p>")+"<p>"+T.sk_invite_p+'</p><div class="once">/invite @Hanbang</div>';return}
o.innerHTML=(r.interactions_url?"<p>"+T.dc_paste+'</p><div class="once">'+esc(r.interactions_url)+"</div><p style=margin-top:8px>"+T.dc_invite+' <a target="_blank" rel="noopener" href="'+esc(r.invite_url)+'">'+T.open+" ↗</a></p>":"")+(r.webhook_url?"<p>"+T.ln_done+(r.bot?" <b>"+esc(r.bot)+"</b>":"")+"</p>":"")+(r.claim?"<p>"+T.claim_then+'</p><div class="once">'+esc(r.claim)+"</div>":"<p>"+T.owner_ok+"</p>")}}
if(step===1){P.innerHTML="<h2>"+T.s2_h+'</h2><p class="mut">'+T.s2_p+'</p><details class="box cost"'+(anyAI()?"":" open")+'><summary><b>'+T.cost_h+'</b></summary><ul class="steps">'+T.cost.map(x=>"<li>"+esc(x)+"</li>").join("")+'</ul></details>'+freeBox()+'<div class="grid">'+D.ais.filter(a=>a.kind!=="app"&&a.kind!=="workersai").map(card).join("")+"</div><h3>"+T.custom_h+'</h3><p class="mut">'+T.custom_p+'</p><div class="grid">'+[...Array(D.customSlots)].map((_,i)=>{const n=i+1,nm=F("CUSTOM"+n+"_NAME").value;return '<button class="ai'+(customOn(n)?" sel":"")+'" data-custom="'+n+'">'+D.customSvg+"<div><b>"+esc(nm||("+ "+T.custom_h))+'</b><div class="role">OpenAI-compatible</div>'+(customOn(n)?'<span class="tag ok">✓ '+T.badge_on+"</span>":"")+"</div></button>"}).join("")+"</div>"+guardBox();
for(const b of P.querySelectorAll("[data-id]"))b.onclick=()=>openAI(D.ais.find(a=>a.id===b.dataset.id));for(const b of P.querySelectorAll("[data-custom]"))b.onclick=()=>openCustom(+b.dataset.custom);wire(P)}
if(step===2){P.innerHTML="<h2>"+T.s3_h+'</h2><p><b>Telegram</b></p><ol class="steps">'+T.s3_steps.map(s=>"<li>"+esc(s)+"</li>").join("")+'</ol>'+(S.platforms.tg.bot?'<p><a class="btn pri" target="_blank" rel="noopener" href="https://t.me/'+encodeURIComponent(S.platforms.tg.bot)+'?startgroup=hanbang">'+T.tg_group+"</a></p>":"")+'<p><b>Discord</b> · '+esc(T.s3_dc)+'</p><p><b>LINE</b> · '+esc(T.s3_ln)+"</p><h3>"+T.s3_list+"</h3>"+(S.groups.length?S.groups.map(g=>'<div class="check"><span class="dot">✓</span><div>'+esc(g.title||"(group)")+' <span class="tag">'+esc(g.pf)+"</span>"+(g.data_on?' <span class="tag">/data on</span>':"")+"</div></div>").join(""):'<p class="mut">'+T.s3_none+"</p>")+'<button id="rc">'+T.s3_check+"</button>";$("#rc").onclick=refresh}
if(step===3){const act=D.ais.filter(on);P.innerHTML="<h2>"+T.s4_h+'</h2><p class="mut">'+T.s4_p+'</p><ol class="steps">'+T.s4_steps.map(s=>"<li>"+esc(s)+"</li>").join("")+"</ol>"+(act.length?act.map(a=>{const k="TG_TOKEN_"+a.id.toUpperCase(),f=F(k);return '<div class="box"><div class="hero">'+a.svg+"<div><b>"+esc(a.label)+"</b> · "+esc(a.maker)+"<br>"+(f.set?'<span class="tag ok">✓ '+esc(f.hint)+"</span>":"")+'</div></div><label>'+T.bot_token+'<input type="password" id="v-'+k+'" placeholder="123456:AA…" autocomplete="off"></label><div class="row"><button data-t="'+k+'">'+T.test+'</button><button class="pri" data-s="'+k+'">'+T.save+'</button><span class="r" id="r-'+k+'"></span></div></div>'}).join(""):'<p class="mut">'+T.s4_none+"</p>");wire(P)}
if(step===4){P.innerHTML="<h2>"+T.s5_h+'</h2><p class="mut">'+T.s5_p+"</p>"+Object.entries(D.dataCards).map(([k,c])=>{const f=F(k);return '<div class="box"><b>'+esc(c.label)+"</b> "+(f.set?'<span class="tag ok">✓ '+esc(f.hint)+"</span>":"")+'<br><a href="'+c.url+'" target="_blank" rel="noopener">'+T.where+' ↗</a><ol class="steps">'+c.steps.map(s=>"<li>"+esc(s)+"</li>").join("")+"</ol>"+(k==="GDRIVE_SA_JSON"?'<textarea id="v-'+k+'" rows="4" placeholder="{ &quot;type&quot;: &quot;service_account&quot;, … }"></textarea>':'<input type="password" id="v-'+k+'" placeholder="ntn_…" autocomplete="off">')+'<div class="row"><button data-t="'+k+'">'+T.test+'</button><button class="pri" data-s="'+k+'">'+T.save+"</button>"+(f.from==="page"?'<button data-c="'+k+'">'+T.clear+"</button>":"")+'<span class="r" id="r-'+k+'"></span></div>'+(k==="NOTION_TOKEN"?'<label>'+T.save_page+'<input id="v-NOTION_SAVE_PAGE" placeholder="https://www.notion.so/…" value="'+esc(F("NOTION_SAVE_PAGE").value||"")+'"></label><div class="row"><button data-s="NOTION_SAVE_PAGE">'+T.save+'</button><span class="r" id="r-NOTION_SAVE_PAGE"></span></div>':"")+"</div>"}).join("");wire(P)}
if(step===5){P.innerHTML="<h2>"+T.s6_h+'</h2><p class="mut">'+T.s6_p+"</p>"+
"<h3>"+T.apv_h+"</h3>"+(S.approvals.length?S.approvals.map(a=>'<div class="box"><b>#'+a.id+" · "+esc(a.agent)+'</b> <span class="mut">'+esc(a.title||"")+"</span><p>"+esc(a.action)+'</p><div class="row"><button class="pri" data-apv="'+a.id+'" data-st="approved">'+T.approve+'</button><button data-apv="'+a.id+'" data-st="rejected">'+T.reject+"</button></div></div>").join(""):'<p class="mut">'+T.apv_none+"</p>")+
"<h3>"+T.agent_new+"</h3>"+(S.groups.length?'<div class="box"><label>'+T.agent_group+'<select id="ag-chat">'+S.groups.map(g=>'<option value="'+esc(g.chat_id)+'">'+esc((g.title||"group")+" · "+g.pf)+"</option>").join("")+"</select></label><label>"+T.agent_name+'<input id="ag-name" placeholder="Pickle"></label><label>'+T.agent_role+'<select id="ag-role"><option value="write">read + write</option><option value="read">read only</option></select></label><div class="row"><button class="pri" id="ag-go">'+T.agent_create+'</button></div><div id="ag-out"></div></div>':'<p class="mut">'+T.s3_none+"</p>")+
"<h3>"+T.s6_agents+"</h3>"+(S.agents.length?S.agents.map(g=>'<div class="check"><span class="dot">✓</span><div style="flex:1">'+esc(g.name)+' <span class="tag">'+esc(g.role)+'</span></div><button data-rv="'+esc(g.name)+'" data-rc="'+esc(g.chat_id)+'">'+T.revoke+"</button></div>").join(""):'<p class="mut">—</p>')+
'<h3>'+T.app_guides+'</h3><div class="grid">'+D.ais.filter(a=>a.kind==="app").map(a=>'<div class="ai" style="cursor:default">'+a.svg+"<div><b>"+esc(a.label)+'</b><ol class="steps" style="margin:4px 0 0">'+a.steps.map(s=>"<li>"+esc(s)+"</li>").join("")+"</ol></div></div>").join("")+"</div>";
for(const b of P.querySelectorAll("[data-apv]"))b.onclick=async()=>{const r=await api("/admin/approval",{id:+b.dataset.apv,status:b.dataset.st});if(r.state)S=r.state;render()};
for(const b of P.querySelectorAll("[data-rv]"))b.onclick=async()=>{const r=await api("/admin/agent_revoke",{name:b.dataset.rv,chat_id:b.dataset.rc});if(r.state)S=r.state;render()};
const ag=$("#ag-go");if(ag)ag.onclick=async()=>{const r=await api("/admin/agent",{chat_id:$("#ag-chat").value,name:$("#ag-name").value,role:$("#ag-role").value});const o=$("#ag-out");if(r.error){o.innerHTML='<span class="r bad">'+esc(T.fail+": "+r.error)+"</span>";return}
S=r.state;o.innerHTML="<p>"+T.agent_once+'</p><div class="once">'+esc(r.link)+'</div><p class="mut" style="margin-top:6px">MCP: '+esc(r.mcp)+" · Authorization: Bearer "+esc(r.key)+"</p>"}}}
function pfCard(pf,name,st,extra,fields){const c=D.appCards[pf];const badge=st.owner?'<span class="tag ok">✓ '+T.connected+"</span>":st.on?'<span class="tag">'+T.not_linked+"</span>":'<span class="tag">'+T.not_set+"</span>";
return '<div class="pf"><h3><span>'+name+" "+(extra?'<span class="mut" style="font-weight:400">'+extra+"</span>":"")+"</span>"+badge+'</h3><details'+(st.owner?"":" open")+'><summary>'+T.how+'</summary><ol class="steps">'+c.steps.map(x=>"<li>"+esc(x)+"</li>").join("")+"</ol></details>"+(st.create&&!st.owner?'<p><a class="btn pri" target="_blank" rel="noopener" href="'+esc(st.create)+'">'+T.sk_create+" ↗</a></p>":"")+
fields.map(([k,l,kind])=>'<label>'+esc(l)+(F(k).set?' <span class="tag ok">✓ '+esc(F(k).hint||"")+"</span>":"")+'<input id="v-'+k+'" '+(kind==="secret"?'type="password" autocomplete="off"':'value="'+esc(F(k).value||"")+'"')+"></label>").join("")+
(fields.length?'<div class="row"><button data-s="'+fields[0][0]+'" data-also="'+fields.slice(1).map(f=>f[0]).join(",")+'">'+T.save+'</button><button class="pri" data-act="'+pf+'">'+T.activate+'</button><span class="r" id="r-'+fields[0][0]+'"></span></div><div id="act-'+pf+'"></div>':"")+"</div>"}
function freeBox(){const a=D.ais.find(x=>x.kind==="workersai");if(!a)return"";const v=F("FREE_ON").value||"auto";
return '<div class="box" style="display:flex;gap:12px;align-items:flex-start">'+a.svg+'<div style="flex:1"><b>'+esc(T.free_h)+'</b> <span class="tag ok">'+esc(T.free_tag)+'</span><p class="mut" style="margin:4px 0">'+esc(T.free_p)+'</p><ul class="steps">'+a.steps.map(x=>"<li>"+esc(x)+"</li>").join("")+'</ul><label>'+esc(T.free_mode)+'<select id="v-FREE_ON">'+[["auto",T.free_auto],["1",T.free_on],["0",T.free_off]].map(([k,t])=>'<option value="'+k+'"'+(v===k?" selected":"")+">"+esc(t)+"</option>").join("")+'</select></label><div class="row"><button class="pri" data-s="FREE_ON">'+esc(T.save)+'</button><span class="r" id="r-FREE_ON"></span></div></div></div>'}
function guardBox(){const g=k=>F(k).value;const inp=(k,l)=>'<label>'+esc(l)+'<input id="v-'+k+'" inputmode="numeric" value="'+esc(g(k))+'"></label>';const sel=(k,l,opts)=>'<label>'+esc(l)+'<select id="v-'+k+'">'+opts.map(([v,t])=>'<option value="'+v+'"'+(g(k)===v?" selected":"")+">"+esc(t)+"</option>").join("")+"</select></label>";
return '<div class="guard"><b>'+T.guard_h+'</b><p class="mut" style="margin:4px 0 6px">'+T.guard_p+'</p><div class="gg">'+inp("DAILY_AI_CALLS",T.g_daily)+inp("MAX_AI_REPLIES_PER_HOUR",T.g_hour)+inp("MAX_AIS_PER_ROUND",T.g_round)+inp("ROUNDS_PER_USER_10MIN",T.g_user)+sel("LEADER",T.g_leader,[["on",T.on_l],["off",T.off_l]])+sel("LINE_ALLOW_PUSH",T.g_push,[["0",T.off_l],["1",T.on_l]])+sel("ANSWER_LENGTH",T.g_len,[["auto",T.len_auto],["short",T.len_short],["long",T.len_long]])+sel("TELEMETRY",T.g_tele,[["on",T.on_l],["off",T.off_l]])+'</div><div class="row"><button class="pri" data-s="DAILY_AI_CALLS" data-also="MAX_AI_REPLIES_PER_HOUR,MAX_AIS_PER_ROUND,ROUNDS_PER_USER_10MIN,LEADER,LINE_ALLOW_PUSH,ANSWER_LENGTH,TELEMETRY">'+T.save+'</button><span class="r" id="r-DAILY_AI_CALLS"></span></div>'+
"<p style=margin-top:10px><b>"+T.usage_h+"</b> "+T.week+" "+S.week+"</p>"+(S.usage.length?'<table class="ut">'+S.usage.map(u=>"<tr><td>"+esc((D.ais.find(a=>a.id===u.provider)||{label:F("CUSTOM"+u.provider.slice(-1)+"_NAME").value||u.provider}).label)+"</td><td>"+u.calls+" "+T.calls+"</td><td>"+u.in_tok+" / "+u.out_tok+" "+T.tok+"</td></tr>").join("")+"</table>":'<p class="mut">'+T.usage_none+"</p>")+"</div>"}
function sheet(h){$("#sheet-in").innerHTML=h+'<div class="row" style="justify-content:flex-end"><button id="cl">'+T.close+"</button></div>";$("#sheet").hidden=false;$("#cl").onclick=closeSheet;wire($("#sheet-in"))}
function closeSheet(){$("#sheet").hidden=true;render();stepper()}
$("#sheet").onclick=e=>{if(e.target.id==="sheet")closeSheet()};
function openAI(a){const ID=a.id.toUpperCase(),f=F(a.keyField),paused=F("OFF_"+ID).value==="1";
sheet('<div class="hero">'+a.svg+"<div><h2>"+esc(a.label)+' <span class="mut" style="font-size:14px">'+esc(a.maker)+'</span></h2><div class="mut">'+esc(a.role)+"</div>"+(f.set?'<span class="tag ok">✓ '+(f.from==="file"?T.set_file:T.set_page)+" · "+esc(f.hint)+"</span>":"")+'</div></div>'+(a.ex?'<h3>'+T.ex_h+'</h3><div class="chat"><div class="me"><small>'+T.you+"</small>"+esc(a.ex.q)+'</div><div class="bot">'+a.svg.replace(/width="64" height="64"/,'width="28" height="28"')+"<div><small>"+esc(a.label)+"</small>"+esc(a.ex.a)+'</div></div><p class="mut" style="font-size:12px;margin:6px 0 0">'+T.ex_note+"</p></div>":"")+(a.warn?'<p class="box" style="font-size:13px;border-color:#e0a100;background:rgba(255,194,61,.12)">'+esc(a.warn)+"</p>":"")+'<p class="box cost" style="font-size:13px">💳 '+T.cost_card+'</p><h3>'+T.how+'</h3><a href="'+a.keyUrl+'" target="_blank" rel="noopener">'+T.where+": "+esc(a.keyUrl.replace("https://",""))+' ↗</a><ol class="steps">'+a.steps.map(s=>"<li>"+esc(s)+"</li>").join("")+"</ol><label>"+T.key+'<input type="password" id="v-'+a.keyField+'" placeholder="'+esc(a.prefix)+'…" autocomplete="off" spellcheck="false"></label><label>'+T.model+'<input id="v-'+a.modelField+'" list="ml-'+a.modelField+'" value="'+esc(F(a.modelField).value)+'"><datalist id="ml-'+a.modelField+'"></datalist></label>'+(a.kind==="chat"?'<details><summary>'+T.adv+"</summary><label>"+T.base+'<input id="v-BASE_'+ID+'" value="'+esc(F("BASE_"+ID).value)+'" placeholder="'+esc(a.base)+'"></label></details>':"")+'<div class="row"><button data-t="'+a.keyField+'" data-m="'+a.modelField+'" data-b="BASE_'+ID+'">'+T.test+'</button><button class="pri" data-s="'+a.keyField+'" data-also="'+a.modelField+(a.kind==="chat"?",BASE_"+ID:"")+'">'+T.save+"</button>"+(f.set?'<button data-pause="'+ID+'">'+(paused?T.resume:T.pause)+"</button>":"")+(f.from==="page"?'<button data-c="'+a.keyField+'">'+T.clear+"</button>":"")+'<span class="r" id="r-'+a.keyField+'"></span></div>')}
function openCustom(n){const p="CUSTOM"+n+"_",f=F(p+"KEY");sheet('<div class="hero">'+D.customSvg+"<div><h2>"+esc(F(p+"NAME").value||T.custom_h)+'</h2><div class="mut">'+T.custom_p+"</div></div></div><label>"+T.name+'<input id="v-'+p+'NAME" value="'+esc(F(p+"NAME").value)+'" placeholder="예: 라마"></label><label>'+T.base+'<input id="v-'+p+'BASE" value="'+esc(F(p+"BASE").value)+'" placeholder="https://openrouter.ai/api/v1"></label><label>'+T.key+'<input type="password" id="v-'+p+'KEY" autocomplete="off"></label><label>'+T.model+'<input id="v-'+p+'MODEL" list="ml-'+p+'MODEL" value="'+esc(F(p+"MODEL").value)+'"><datalist id="ml-'+p+'MODEL"></datalist></label><div class="row"><button data-t="'+p+'KEY" data-m="'+p+'MODEL" data-b="'+p+'BASE">'+T.test+'</button><button class="pri" data-s="'+p+'KEY" data-also="'+p+"NAME,"+p+"BASE,"+p+'MODEL">'+T.save+"</button>"+(f.set?'<button data-c="'+p+'KEY">'+T.clear+"</button>":"")+'<span class="r" id="r-'+p+'KEY"></span></div>')}
const val=k=>{const e=document.getElementById("v-"+k);return e?e.value:""};
function out(k,ok,m){const e=document.getElementById("r-"+k);if(e){e.className="r "+(ok?"ok":"bad");e.textContent=m}}
function wire(R){for(const b of R.querySelectorAll("[data-t]"))b.onclick=async()=>{const k=b.dataset.t;out(k,true,T.testing);const r=await api("/admin/test",{k,v:val(k),base:b.dataset.b?val(b.dataset.b):""});
if(!r.ok)return out(k,false,T.fail+": "+r.error);out(k,true,T.ok+(r.info?" · "+r.info:"")+(r.models&&r.models.length?" · "+r.models.length+T.models_n:""));
if(r.models&&b.dataset.m){const dl=document.getElementById("ml-"+b.dataset.m);if(dl){dl.innerHTML="";for(const m of r.models){const o=document.createElement("option");o.value=m;dl.appendChild(o)}}const mi=document.getElementById("v-"+b.dataset.m);if(mi&&!mi.value&&r.models[0])mi.value=r.models[0]}};
for(const b of R.querySelectorAll("[data-s]"))b.onclick=async()=>{const k=b.dataset.s,body={};if(val(k).trim())body[k]=val(k);for(const x of (b.dataset.also||"").split(",").filter(Boolean))body[x]=val(x);
const r=await api("/admin/save",body);if(r.error)return out(k,false,T.fail+": "+r.error+(r.k?" ("+r.k+")":""));S=r.state;out(k,true,T.saved);const e=document.getElementById("v-"+k);if(e)e.value="";setTimeout(()=>{if(!$("#sheet").hidden)closeSheet();else{render();stepper()}},600)};
for(const b of R.querySelectorAll("[data-c]"))b.onclick=async()=>{const r=await api("/admin/save",{[b.dataset.c]:""});S=r.state;$("#sheet").hidden?render():closeSheet();stepper()};
for(const b of R.querySelectorAll("[data-pause]"))b.onclick=async()=>{const k="OFF_"+b.dataset.pause,r=await api("/admin/save",{[k]:F(k).value==="1"?"0":"1"});S=r.state;closeSheet()};
}
async function refresh(){S=await api("/admin/state");render();stepper()}
stepper();render();
`;

// ---------- helpers ----------

function mask(v) { const s = String(v); return s.length <= 8 ? "••••" : `${s.slice(0, 4)}…${s.slice(-4)}`; }
function now() { return Math.floor(Date.now() / 1000); }
function rand(n) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", ENC.encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const SEC = {
  "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
};
function html(body, status = 200) { return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...SEC } }); }
const MIN_PW = 8; // with 10 tries per hour, 8+ characters cannot be guessed in practice
const SIGNIN_TXT = {
  en: { h: "Sign in to Hanbang", p: "Type the setup password you chose when you deployed Hanbang.", pw: "Setup password", go: "Sign in", alt: "Or send /settings to your bot in a 1:1 chat and open the link it sends.", bad: "Wrong password.", weak: "Your setup password is too short (under 8 characters), so sign-in is off. To fix it: Cloudflare dashboard → Workers & Pages → {w} → Settings → Variables and Secrets → ADMIN_KEY → Edit → type a password of 8+ characters → Deploy. Then reload this page.", many: "Too many tries. Wait an hour, or use /settings in Telegram.", none: "No setup password is set yet. In the Cloudflare dashboard: Workers & Pages → {w} → Settings → Variables and Secrets → Add → type Secret, name ADMIN_KEY, value = a password of 8+ characters → Deploy. Then reload this page. Do not change it later: saved keys are locked with it." },
  ko: { h: "한방 로그인", p: "한방을 설치할 때 정한 설정 비밀번호를 입력하세요.", pw: "설정 비밀번호", go: "로그인", alt: "또는 텔레그램에서 봇에게 1:1로 /settings 를 보내 받은 링크를 여세요.", bad: "비밀번호가 틀렸어요.", weak: "설정 비밀번호가 너무 짧아서(8자 미만) 로그인을 꺼 두었어요. 고치는 법: Cloudflare 대시보드 → Workers & Pages → {w} → Settings → Variables and Secrets → ADMIN_KEY → Edit → 8자 이상 비밀번호 입력 → Deploy. 그다음 이 페이지를 새로 고치세요.", many: "시도가 너무 많아요. 1시간 뒤에 다시 하거나 텔레그램 /settings 를 쓰세요.", none: "아직 설정 비밀번호가 없어요. Cloudflare 대시보드 → Workers & Pages → {w} → Settings → Variables and Secrets → Add → 종류 Secret, 이름 ADMIN_KEY, 값은 8자 이상 비밀번호 → Deploy. 그다음 이 페이지를 새로 고치세요. 나중에 바꾸지 마세요(저장한 키가 이 비밀번호로 잠겨요)." },
  ja: { h: "Hanbang にログイン", p: "Hanbang をデプロイしたときに決めた設定パスワードを入力してください。", pw: "設定パスワード", go: "ログイン", alt: "または Telegram でボットに1対1で /settings を送り、届いたリンクを開いてください。", bad: "パスワードが違います。", weak: "設定パスワードが短すぎる(8文字未満)ため、ログインをオフにしています。直し方: Cloudflare ダッシュボード → Workers & Pages → {w} → Settings → Variables and Secrets → ADMIN_KEY → Edit → 8文字以上のパスワード → Deploy。その後このページを再読み込みしてください。", many: "試行回数が多すぎます。1時間後に再度試すか、Telegram の /settings を使ってください。", none: "設定パスワードがまだありません。Cloudflare ダッシュボード → Workers & Pages → {w} → Settings → Variables and Secrets → Add → 種類 Secret、名前 ADMIN_KEY、値は8文字以上のパスワード → Deploy。その後このページを再読み込みしてください。後で変えないでください(保存したキーはこのパスワードで保護されます)。" },
};
function pickLang(req) { const a = (req.headers.get("accept-language") || "").toLowerCase(); return a.startsWith("ko") ? "ko" : a.startsWith("ja") ? "ja" : "en"; }
export function signInFor(req, env, next) { return signInPage(req, env, "", 401, "", next); }
const PK_TXT = { en: ["Sign in with a passkey (Face ID, fingerprint)", "No passkey here yet. Sign in with the password once, then add one in the chat room (Rooms ▾ → Passkey).", "Passkey sign-in failed. Use the password."],
  ko: ["패스키로 로그인 (Face ID·지문)", "아직 이 사이트의 패스키가 없어요. 비밀번호로 한 번 로그인한 뒤 채팅방(방 목록 ▾ → 패스키)에서 추가하세요.", "패스키 로그인이 안 됐어요. 비밀번호로 로그인해 주세요."],
  ja: ["パスキーでログイン(Face ID・指紋)", "まだパスキーがありません。一度パスワードでログインし、チャット(ルーム一覧 ▾ → パスキー)で追加してください。", "パスキーでログインできませんでした。パスワードを使ってください。"] };
function passkeyButton(l, next) {
  const x = PK_TXT[l] || PK_TXT.en;
  const go = /^\/admin(\/room)?$/.test(next || "") ? next : "/admin";
  return `<p><button type="button" id="pk" hidden style="font:16px system-ui;padding:11px 16px;border:1px solid #5b3fd6;border-radius:10px;background:none;color:#5b3fd6;width:100%">🔑 ${x[0]}</button></p><p id="pkm" style="color:#c0392b;font-size:14px"></p>
<script>${PASSKEY_CLIENT}
if(window.PublicKeyCredential){const b=document.getElementById("pk"),m=document.getElementById("pkm");pkPost("/admin/passkey/options-login").then(o=>{b.hidden=false;b.onclick=async()=>{m.textContent="";if(!o.any){m.textContent=${JSON.stringify(x[1])};return}try{const r=await pkLogin(${JSON.stringify(go)});if(!r.ok)m.textContent=${JSON.stringify(x[2])}}catch(e){m.textContent=${JSON.stringify(x[2])}}}}).catch(()=>{})}
</script>`;
}
function signInPage(req, env, errKey, status, lang, next) {
  const l = SIGNIN_TXT[lang] ? lang : pickLang(req), t = SIGNIN_TXT[l];
  const pwOk = String(env.ADMIN_KEY || "").length >= MIN_PW;
  const worker = new URL(req.url).hostname.split(".")[0];
  const form = pwOk
    ? `<form method="post" action="/admin/password"><label>${t.pw}<br><input name="pw" type="password" autocomplete="current-password" required autofocus style="width:100%;font:16px system-ui;padding:11px;border:1px solid #ccc;border-radius:10px;margin:6px 0 12px"></label><input type="hidden" name="lang" value="${l}"><input type="hidden" name="next" value="${/^\/admin(\/room)?$/.test(next || "") ? next : "/admin"}"><button style="font:16px system-ui;padding:11px 20px;border:0;border-radius:10px;background:#5b3fd6;color:#fff">${t.go}</button></form>${errKey ? `<p style="color:#c0392b">${t[errKey]}</p>` : ""}${passkeyButton(l, next)}<p style="color:#888;font-size:14px">${t.alt}</p>`
    : `<p style="background:#fff4e5;padding:12px;border-radius:10px">${(env.ADMIN_KEY ? t.weak : t.none).replace(/\{w\}/g, worker)}</p>`;
  return new Response(`<!doctype html><html lang="${l}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${t.h}</title><body style="font:16px/1.6 system-ui;max-width:460px;margin:48px auto;padding:0 18px">${avatarSvg("app", 64)}<h1 style="font-size:24px">${t.h}</h1><p>${t.p}</p>${form}</body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", ...SEC, "content-security-policy": SEC["content-security-policy"].replace("form-action 'none'", "form-action 'self'") } });
}
async function passwordLogin(req, env, url) {
  if (req.headers.get("origin") !== url.origin) return json({ error: "forbidden" }, 403);
  if (String(env.ADMIN_KEY || "").length < MIN_PW) return signInPage(req, env, "", 401);
  const fails = await env.DB.prepare("SELECT COUNT(*) n FROM audit WHERE action = 'login_fail' AND ts > ?").bind(now() - 3600).first();
  const f = await req.formData().catch(() => null);
  const fl = f ? String(f.get("lang") || "") : "";
  if (fails && fails.n >= 10) return signInPage(req, env, "many", 429, fl);
  const pw = f ? String(f.get("pw") || "") : "";
  if (!pw || !(await safeEqHash(pw, env.ADMIN_KEY))) {
    await env.DB.prepare("INSERT INTO audit (chat_id, actor, action, detail, ts) VALUES ('-', 'web', 'login_fail', '', ?)").bind(now()).run();
    return signInPage(req, env, "bad", 401, fl);
  }
  const lang = ["en", "ja", "ko"].includes(f.get("lang")) ? f.get("lang") : "en";
  const s = rand(24);
  await env.DB.prepare("INSERT INTO sessions (token_hash, kind, lang, exp, used) VALUES (?, 'session', ?, ?, 0)").bind(await sha256(s), lang, now() + PW_SESSION_TTL).run();
  await env.DB.prepare("INSERT INTO audit (chat_id, actor, action, detail, ts) VALUES ('-', 'web', 'login_ok', '', ?)").bind(now()).run();
  if (req.cf && /^[A-Z]{2}$/.test(req.cf.country || "")) await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('country', ?)").bind(req.cf.country).run();
  const next = /^\/admin(\/room)?$/.test(String(f.get("next") || "")) ? String(f.get("next")) : "/admin";
  return new Response(null, { status: 303, headers: { location: next, "cache-control": "no-store",
    "set-cookie": `air_s=${s}; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=${PW_SESSION_TTL}` } });
}
// Compare hashes so the time taken does not depend on how much of the password was right.
async function safeEqHash(a, b) { const x = await sha256(a), y = await sha256(b); let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i); return d === 0; }

const LOGIN_BTN = {
  en: { h: "Open your Hanbang setup page", b: "Open setup page", p: "This sign-in link works once, for 15 minutes." },
  ko: { h: "한방 설정 페이지 열기", b: "설정 페이지 열기", p: "이 로그인 링크는 15분 동안 한 번만 쓸 수 있어요." },
  ja: { h: "Hanbang の設定ページを開く", b: "設定ページを開く", p: "このログインリンクは15分間、1回だけ使えます。" },
};
function confirmLoginPage(lang, t) {
  const x = LOGIN_BTN[lang] || LOGIN_BTN.en;
  return new Response(`<!doctype html><html lang="${LOGIN_BTN[lang] ? lang : "en"}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${x.h}</title><body style="font:16px/1.6 system-ui;max-width:460px;margin:48px auto;padding:0 18px">${avatarSvg("app", 64)}<h1 style="font-size:22px">${x.h}</h1><form method="post" action="/admin/login"><input type="hidden" name="t" value="${String(t).replace(/[^A-Za-z0-9_-]/g, "")}"><button style="font:inherit;font-weight:600;background:#5b3fd6;color:#fff;border:0;border-radius:12px;padding:14px 22px;min-height:48px;cursor:pointer">${x.b}</button></form><p style="color:#666;font-size:14px">${x.p}</p></body></html>`,
    { status: 200, headers: { "content-type": "text/html; charset=utf-8", ...SEC, "content-security-policy": SEC["content-security-policy"].replace("form-action 'none'", "form-action 'self'") } });
}
function notice(key, status) {
  return html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>한방 Hanbang</title><body style="font:16px/1.6 system-ui;max-width:560px;margin:48px auto;padding:0 18px">${avatarSvg("app", 72)}<p>${TXT.en[key]}</p><p style="color:#888">${TXT.ja[key]}</p><p style="color:#888">${TXT.ko[key]}</p></body>`, status);
}
function json(o, status = 200) { return new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }); }
