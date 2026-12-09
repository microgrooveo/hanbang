// Hanbang Cloud front end (Cloudflare Pages, advanced mode): sign-in, rooms, invites, and the door to each
// room's Durable Object (bindings: DB = D1, ROOMS = the Room namespace from the hanbang-cloud-core Worker).
// Optional secrets: GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET turn on "Continue with Google".
import { APP_HTML } from "./app.js";

const now = () => Math.floor(Date.now() / 1000);
const ENC = new TextEncoder();
const hex = (u8) => [...new Uint8Array(u8)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", ENC.encode(s)));
const rand = (n = 24) => { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"; return [...crypto.getRandomValues(new Uint8Array(n))].map((b) => A[b % 62]).join(""); };
const SESSION_DAYS = 180;
const SEC = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "x-frame-options": "DENY" };
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...SEC, ...h } });
const cookie = (req, n) => ((req.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${n}=([^;]+)`)) || [])[1];
const cleanName = (s) => String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 30);

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, provider TEXT NOT NULL, sub TEXT NOT NULL, name TEXT NOT NULL, email TEXT, avatar TEXT, created INTEGER NOT NULL, UNIQUE(provider, sub))",
  "CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, exp INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL, created INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS members (room_id TEXT NOT NULL, user_id TEXT NOT NULL, joined INTEGER NOT NULL, PRIMARY KEY (room_id, user_id))",
  "CREATE INDEX IF NOT EXISTS members_user ON members (user_id)",
  "CREATE TABLE IF NOT EXISTS invites (token TEXT PRIMARY KEY, room_id TEXT NOT NULL, exp INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS limits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, exp INTEGER NOT NULL)",
];
let schemaReady = false;
async function ensureSchema(env) { if (schemaReady) return; await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))); schemaReady = true; }

// Simple counters against abuse (per IP or per user, per window).
async function limited(env, key, max, windowSec) {
  const r = await env.DB.prepare("SELECT n, exp FROM limits WHERE k = ?").bind(key).first();
  if (!r || r.exp < now()) { await env.DB.prepare("INSERT OR REPLACE INTO limits (k, n, exp) VALUES (?, 1, ?)").bind(key, now() + windowSec).run(); return false; }
  if (r.n >= max) return true;
  await env.DB.prepare("UPDATE limits SET n = n + 1 WHERE k = ?").bind(key).run();
  return false;
}

async function me(req, env) {
  const t = cookie(req, "hb");
  if (!t) return null;
  return env.DB.prepare("SELECT u.id, u.name, u.email, u.avatar, u.provider FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.exp > ?").bind(await sha(t), now()).first();
}
async function startSession(env, userId, to = "/") {
  const t = rand(32);
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, exp) VALUES (?, ?, ?)").bind(await sha(t), userId, now() + SESSION_DAYS * 86400).run();
  return new Response(null, { status: 303, headers: { location: to, "set-cookie": `hb=${t}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`, ...SEC } });
}
const safeNext = (n) => (/^\/(r|j)\/[A-Za-z0-9_-]{6,64}$/.test(n || "") ? n : "/");

async function upsertUser(env, provider, sub, name, email, avatar) {
  const old = await env.DB.prepare("SELECT id FROM users WHERE provider = ? AND sub = ?").bind(provider, sub).first();
  if (old) { await env.DB.prepare("UPDATE users SET name = ?, email = ?, avatar = ? WHERE id = ?").bind(name, email, avatar, old.id).run(); return old.id; }
  const id = "u_" + rand(16);
  await env.DB.prepare("INSERT INTO users (id, provider, sub, name, email, avatar, created) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, provider, sub, name, email, avatar, now()).run();
  return id;
}

async function roomFor(env, roomId, userId) {
  return env.DB.prepare("SELECT r.id, r.name, r.owner, (SELECT COUNT(*) FROM members WHERE room_id = r.id) AS n FROM rooms r JOIN members m ON m.room_id = r.id WHERE r.id = ? AND m.user_id = ?").bind(roomId, userId).first();
}
const stub = (env, roomId) => env.ROOMS.get(env.ROOMS.idFromName(roomId));

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    await ensureSchema(env);
    const sameOrigin = () => req.headers.get("origin") === url.origin;

    // ---------- sign in ----------
    if (p === "/auth/google") {
      if (!env.GOOGLE_CLIENT_ID) return new Response("Google sign-in is not set up yet", { status: 404 });
      const state = rand(24);
      const q = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${url.origin}/auth/google/callback`, response_type: "code", scope: "openid email profile", state, prompt: "select_account" });
      return new Response(null, { status: 302, headers: { location: `https://accounts.google.com/o/oauth2/v2/auth?${q}`,
        "set-cookie": `hb_state=${state}.${encodeURIComponent(safeNext(url.searchParams.get("next")))}; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600` } });
    }
    if (p === "/auth/google/callback") {
      const [state, nextEnc] = String(cookie(req, "hb_state") || "").split(".");
      if (!state || state !== url.searchParams.get("state")) return new Response("Sign-in expired. Go back and try again.", { status: 400 });
      const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code: url.searchParams.get("code") || "", client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: `${url.origin}/auth/google/callback`, grant_type: "authorization_code" }) });
      const tok = await r.json().catch(() => ({}));
      if (!tok.id_token) return new Response("Google sign-in failed. Try again.", { status: 400 });
      // The id_token came straight from Google's token endpoint over TLS, so its claims can be read directly.
      const c = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(tok.id_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")), (x) => x.charCodeAt(0))));
      if (c.aud !== env.GOOGLE_CLIENT_ID || !c.sub) return new Response("Google sign-in failed.", { status: 400 });
      const id = await upsertUser(env, "google", c.sub, cleanName(c.name || (c.email || "").split("@")[0]) || "Friend", c.email || null, c.picture || null);
      return startSession(env, id, safeNext(decodeURIComponent(nextEnc || "")));
    }
    if (p === "/auth/name" && req.method === "POST") {
      if (!sameOrigin()) return json({ error: "forbidden" }, 403);
      const ip = req.headers.get("cf-connecting-ip") || "?";
      if (await limited(env, `name:${ip}`, 20, 3600)) return json({ error: "too_many" }, 429);
      const f = await req.formData().catch(() => null);
      const name = cleanName(f && f.get("name"));
      if (!name) return json({ error: "name" }, 400);
      const id = await upsertUser(env, "device", rand(24), name, null, null);
      return startSession(env, id, safeNext(f.get("next")));
    }
    if (p === "/auth/logout" && req.method === "POST") {
      if (!sameOrigin()) return json({ error: "forbidden" }, 403);
      const t = cookie(req, "hb");
      if (t) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha(t)).run();
      return new Response(null, { status: 303, headers: { location: "/", "set-cookie": "hb=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax" } });
    }

    const user = await me(req, env);

    // ---------- invites ----------
    const jm = p.match(/^\/j\/([A-Za-z0-9_-]{6,64})$/);
    if (jm) {
      const inv = await env.DB.prepare("SELECT i.room_id, r.name FROM invites i JOIN rooms r ON r.id = i.room_id WHERE i.token = ? AND i.exp > ?").bind(jm[1], now()).first();
      if (!inv) return html(APP_HTML, 404);
      if (!user) return html(APP_HTML); // the app shows sign-in, then comes back here
      const had = await env.DB.prepare("SELECT 1 FROM members WHERE room_id = ? AND user_id = ?").bind(inv.room_id, user.id).first();
      if (!had) {
        await env.DB.prepare("INSERT OR IGNORE INTO members (room_id, user_id, joined) VALUES (?, ?, ?)").bind(inv.room_id, user.id, now()).run();
        const ko = /^ko/i.test(req.headers.get("accept-language") || "");
        await stub(env, inv.room_id).fetch("https://room/system", { method: "POST", body: JSON.stringify({ text: ko ? `${user.name}님이 들어왔어요` : `${user.name} joined` }) });
      }
      return new Response(null, { status: 303, headers: { location: `/r/${inv.room_id}` } });
    }

    // ---------- API ----------
    if (p.startsWith("/api/")) {
      if (req.method !== "GET" && (!sameOrigin() || req.headers.get("x-hb") !== "1")) return json({ error: "forbidden" }, 403);
      if (p === "/api/me") {
        if (!user) return json({ user: null, google: !!env.GOOGLE_CLIENT_ID });
        const rooms = (await env.DB.prepare("SELECT r.id, r.name, r.owner, (SELECT COUNT(*) FROM members x WHERE x.room_id = r.id) AS n FROM rooms r JOIN members m ON m.room_id = r.id WHERE m.user_id = ? ORDER BY m.joined DESC").bind(user.id).all()).results;
        return json({ user, rooms, google: !!env.GOOGLE_CLIENT_ID });
      }
      if (!user) return json({ error: "signin" }, 401);
      if (p === "/api/rooms" && req.method === "POST") {
        if (await limited(env, `rooms:${user.id}`, 30, 86400)) return json({ error: "too_many" }, 429);
        const b = await req.json().catch(() => ({}));
        const name = cleanName(b.name) || "My room";
        const id = rand(10);
        await env.DB.batch([
          env.DB.prepare("INSERT INTO rooms (id, name, owner, created) VALUES (?, ?, ?, ?)").bind(id, name, user.id, now()),
          env.DB.prepare("INSERT INTO members (room_id, user_id, joined) VALUES (?, ?, ?)").bind(id, user.id, now()),
        ]);
        return json({ id, name });
      }
      const rm = p.match(/^\/api\/rooms\/([A-Za-z0-9_-]{6,64})\/(invite|leave|export|rename)$/);
      if (rm) {
        const room = await roomFor(env, rm[1], user.id);
        if (!room) return json({ error: "not_found" }, 404);
        if (rm[2] === "invite") {
          const t = rand(12);
          await env.DB.prepare("INSERT INTO invites (token, room_id, exp) VALUES (?, ?, ?)").bind(t, room.id, now() + 14 * 86400).run();
          return json({ link: `${url.origin}/j/${t}` });
        }
        if (rm[2] === "leave") {
          await env.DB.prepare("DELETE FROM members WHERE room_id = ? AND user_id = ?").bind(room.id, user.id).run();
          return json({ ok: true });
        }
        if (rm[2] === "rename") {
          const b = await req.json().catch(() => ({}));
          const name = cleanName(b.name);
          if (name) await env.DB.prepare("UPDATE rooms SET name = ? WHERE id = ?").bind(name, room.id).run();
          return json({ ok: true, name: name || room.name });
        }
        if (rm[2] === "export") {
          const r = await stub(env, room.id).fetch("https://room/export");
          return new Response(await r.text(), { headers: { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="hanbang-${room.id}.txt"`, ...SEC } });
        }
      }
      return json({ error: "not_found" }, 404);
    }

    // ---------- live connection to a room ----------
    const wm = p.match(/^\/ws\/([A-Za-z0-9_-]{6,64})$/);
    if (wm) {
      if (!user) return new Response("sign in", { status: 401 });
      if (req.headers.get("origin") !== url.origin) return new Response("forbidden", { status: 403 });
      const room = await roomFor(env, wm[1], user.id);
      if (!room) return new Response("not found", { status: 404 });
      const h = new Headers(req.headers);
      h.set("x-uid", user.id); h.set("x-name", user.name); h.set("x-solo", room.n <= 1 ? "1" : "0");
      h.set("x-lang", /^ko/i.test(req.headers.get("accept-language") || "") ? "ko" : "en"); h.set("x-room-name", room.name);
      return stub(env, room.id).fetch(new Request(`https://room/ws${url.search}`, { headers: h }));
    }

    if (p === "/manifest.webmanifest") return new Response(JSON.stringify({ name: "Hanbang", short_name: "Hanbang", start_url: "/", display: "standalone", background_color: "#f7f6f3", theme_color: "#5b3fd6",
      icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }] }), { headers: { "content-type": "application/manifest+json" } });
    if (p === "/icon.svg") return new Response(ICON, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } });
    if (p === "/privacy") return new Response(PRIVACY, { headers: { "content-type": "text/plain; charset=utf-8" } });
    if (p === "/" || /^\/r\/[A-Za-z0-9_-]{6,64}$/.test(p)) return html(APP_HTML);
    return new Response("Not found", { status: 404 });
  },
};

function html(body, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...SEC,
    "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: https://lh3.googleusercontent.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" } });
}
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#5b3fd6"/><path d="M50 16c4 0 6 3 8 9l4 10 11 1c6 1 9 3 10 6s-1 6-6 10l-8 7 3 11c1 6 1 9-2 11s-6 0-11-3l-9-6-9 6c-5 3-8 5-11 3s-3-5-2-11l3-11-8-7c-5-4-7-7-6-10s4-5 10-6l11-1 4-10c2-6 4-9 8-9z" fill="#ffd34d"/><circle cx="42" cy="50" r="4" fill="#2b2140"/><circle cx="58" cy="50" r="4" fill="#2b2140"/></svg>`;
const PRIVACY = `Hanbang Cloud privacy

What we keep: your display name (and, if you sign in with Google, your Google name, e-mail and picture), the rooms you are in, and the messages in them.
Messages you send to the AI are sent to the AI provider (Google Gemini or Cloudflare Workers AI) to get an answer.
We do not sell data or show ads. Leave a room any time from the room menu.
`;
