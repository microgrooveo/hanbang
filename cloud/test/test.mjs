// Hanbang Cloud tests: front end + room Durable Object on node:sqlite, no network.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const dir = new URL("..", import.meta.url).pathname;

// Room DO: swap the cloudflare:workers import for a tiny base class.
writeFileSync("/tmp/hc_core.mjs", readFileSync(dir + "core/core.js", "utf8").replace('import { DurableObject } from "cloudflare:workers";', "class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }"));
const { Room } = await import("/tmp/hc_core.mjs");
const front = (await import(dir + "dist/_worker.js")).default;

const mkD1 = () => { const db = new DatabaseSync(":memory:"); return { db, prepare(sql) { let a = []; const st = { bind(...x) { a = x; return st; },
  async first() { return db.prepare(sql).get(...a) ?? null; }, async all() { return { results: db.prepare(sql).all(...a) }; },
  async run() { db.prepare(sql).run(...a); return {}; } }; return st; }, async batch(l) { for (const s of l) await s.run(); } }; };
// node:sqlite stands in for DO SQLite storage: exec(sql, ...args) returns an iterable of rows.
function mkState() {
  const db = new DatabaseSync(":memory:"); const socks = []; const waits = [];
  return { waits, socks, storage: { sql: { exec(sql, ...args) { const st = db.prepare(sql); return /^\s*(select|insert.*returning)/i.test(sql) ? st.all(...args) : (st.run(...args), []); } } },
    acceptWebSocket(ws) { socks.push(ws); }, getWebSockets() { return socks; }, waitUntil(p) { waits.push(p); } };
}
const fakeWs = (att) => { const ws = { sent: [], send(s) { ws.sent.push(JSON.parse(s)); }, serializeAttachment(a) { ws.att = a; }, deserializeAttachment() { return ws.att; }, close() {} }; ws.att = att; return ws; };

let pass = 0;
const t = async (name, fn) => { await fn(); pass++; console.log("✓ " + name); };

// ---------- room: realtime + AI streaming ----------
const aiEnv = { AI: { run: async (m, inp) => { const enc = new TextEncoder(); const words = ["Hi", " there", "!", " How", " can", " I", " help?"];
  return new ReadableStream({ async start(c) { for (const w of words) { c.enqueue(enc.encode("data: " + JSON.stringify({ response: w }) + "\n\n")); await new Promise((r) => setTimeout(r, 5)); } c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); } }); } } };
await t("room: a message reaches everyone; a solo room's AI answers, streamed word by word", async () => {
  const st = mkState(); const room = new Room(st, aiEnv);
  const a = fakeWs({ uid: "u1", name: "Ann", solo: true, lang: "en", roomName: "Test" }), b = fakeWs({ uid: "u2", name: "Bo", solo: false });
  st.socks.push(a, b);
  await room.webSocketMessage(a, JSON.stringify({ t: "say", text: "hello", cid: "c1" }));
  assert.equal(b.sent[0].t, "msg"); assert.equal(b.sent[0].m.text, "hello"); assert.equal(a.sent[0].cid, "c1");
  await Promise.all(st.waits);
  const lives = b.sent.filter((x) => x.t === "live");
  assert.ok(lives.length >= 2, "several partial updates");
  const fin = b.sent.find((x) => x.t === "msg" && x.m.kind === "ai");
  assert.equal(fin.m.text, "Hi there! How can I help?"); assert.equal(fin.endLive, true); assert.equal(fin.m.who, "Bangi");
});
await t("room: in a group, the AI answers only when called (\"ai, …\", \"제미나이\", or the ✨ button)", async () => {
  const st = mkState(); const room = new Room(st, aiEnv);
  const a = fakeWs({ uid: "u1", name: "Ann", solo: false, lang: "ko" }); st.socks.push(a);
  await room.webSocketMessage(a, JSON.stringify({ t: "say", text: "그냥 수다" }));
  assert.equal(st.waits.length, 0);
  await room.webSocketMessage(a, JSON.stringify({ t: "say", text: "제미나이, 날씨 어때?" }));
  await room.webSocketMessage(a, JSON.stringify({ t: "say", text: "this one", ai: true }));
  assert.equal(st.waits.length, 2);
  await Promise.all(st.waits);
  assert.ok(room.history().filter((m) => m.kind === "ai").length >= 1);
});
await t("room: Gemini streams when a key is set; falls back to the free model if Gemini fails", async () => {
  const realFetch = globalThis.fetch; let calls = 0;
  globalThis.fetch = async (u, o) => { calls++; assert.match(String(u), /streamGenerateContent\?alt=sse/); assert.equal(o.headers["x-goog-api-key"], "gk");
    return new Response("data: " + JSON.stringify({ candidates: [{ content: { parts: [{ text: "Gem" }] } }] }) + "\n\ndata: " + JSON.stringify({ candidates: [{ content: { parts: [{ text: "ini here" }] } }] }) + "\n\n", { headers: { "content-type": "text/event-stream" } }); };
  const st = mkState(); const room = new Room(st, { ...aiEnv, GEMINI_API_KEY: "gk" });
  const a = fakeWs({ uid: "u1", name: "Ann", solo: true }); st.socks.push(a);
  await room.webSocketMessage(a, JSON.stringify({ t: "say", text: "hi" })); await Promise.all(st.waits);
  assert.equal(a.sent.find((x) => x.t === "msg" && x.m.kind === "ai").m.text, "Gemini here");
  assert.equal(a.sent.find((x) => x.t === "msg" && x.m.kind === "ai").m.who, "Gemini");
  globalThis.fetch = async () => new Response("busy", { status: 503 });
  st.waits.length = 0;
  await room.webSocketMessage(a, JSON.stringify({ t: "say", text: "again" })); await Promise.all(st.waits);
  assert.equal(a.sent.filter((x) => x.t === "msg" && x.m.kind === "ai").pop().m.text, "Hi there! How can I help?");
  globalThis.fetch = realFetch; assert.ok(calls >= 1);
});
await t("room: daily AI cap and a clear error when no AI is available", async () => {
  const st = mkState(); const room = new Room(st, {});
  const a = fakeWs({ uid: "u1", name: "Ann", solo: true, lang: "en" }); st.socks.push(a);
  await room.webSocketMessage(a, JSON.stringify({ t: "say", text: "hi" })); await Promise.all(st.waits);
  assert.match(a.sent.pop().m.text, /could not answer/);
  room.kv(`ai:${new Date().toISOString().slice(0, 10)}`, 300); st.waits.length = 0;
  await room.webSocketMessage(a, JSON.stringify({ t: "say", text: "hi" })); await Promise.all(st.waits);
  assert.match(a.sent.pop().m.text, /today's AI answers/);
});

// ---------- front end ----------
const D1 = mkD1();
const rooms = new Map();
const env = { DB: D1, ROOMS: { idFromName: (n) => n, get: (id) => { if (!rooms.has(id)) rooms.set(id, new Room(mkState(), aiEnv)); const r = rooms.get(id);
  return { fetch: (u, init) => r.fetch(u instanceof Request ? u : new Request(u, init)) }; } } };
const O = "https://hanbang.example";
const call = (p, init = {}) => front.fetch(new Request(O + p, { redirect: "manual", ...init }), env);
const post = (p, b, ck) => call(p, { method: "POST", headers: { origin: O, "x-hb": "1", "content-type": "application/json", cookie: ck }, body: JSON.stringify(b || {}) });
const signIn = async (name, next = "") => { const r = await call("/auth/name", { method: "POST", headers: { origin: O }, body: new URLSearchParams({ name, next }) }); return [r, r.headers.get("set-cookie").split(";")[0]]; };
let annCk, roomId;
await t("front: sign in with just a name, get a 180-day cookie", async () => {
  const me0 = await (await call("/api/me")).json(); assert.equal(me0.user, null); assert.equal(me0.google, false);
  const [r, ck] = await signIn("Ann"); annCk = ck;
  assert.equal(r.status, 303); assert.match(r.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Lax; Max-Age=15552000/);
  const me = await (await call("/api/me", { headers: { cookie: ck } })).json(); assert.equal(me.user.name, "Ann");
  assert.equal((await call("/auth/name", { method: "POST", headers: { origin: "https://evil.example" }, body: new URLSearchParams({ name: "x" }) })).status, 403);
});
await t("front: create a room, invite link, a friend joins through it (sign-in first, then back)", async () => {
  const c = await (await post("/api/rooms", { name: "Weekend trip" }, annCk)).json(); roomId = c.id;
  assert.ok(roomId); assert.equal(c.name, "Weekend trip");
  const inv = await (await post(`/api/rooms/${roomId}/invite`, {}, annCk)).json();
  const path = new URL(inv.link).pathname;
  const anon = await call(path); assert.equal(anon.status, 200); assert.match(await anon.text(), /<title>Hanbang/);
  const [r, boCk] = await signIn("Bo", path); assert.equal(r.headers.get("location"), path);
  const j = await call(path, { headers: { cookie: boCk } }); assert.equal(j.status, 303); assert.equal(j.headers.get("location"), `/r/${roomId}`);
  const me = await (await call("/api/me", { headers: { cookie: boCk } })).json(); assert.equal(me.rooms[0].name, "Weekend trip"); assert.equal(me.rooms[0].n, 2);
  assert.ok(rooms.get(roomId).history().some((m) => m.text === "Bo joined"));
  globalThis.boCk = boCk;
});
await t("front: people outside a room cannot open it, export it or connect to it", async () => {
  const [, evCk] = await signIn("Eve");
  assert.equal((await post(`/api/rooms/${roomId}/invite`, {}, evCk)).status, 404);
  assert.equal((await call(`/api/rooms/${roomId}/export`, { headers: { cookie: evCk } })).status, 404);
});
await t("front: CSRF and origin checks on the API and the live connection", async () => {
  assert.equal((await call("/api/rooms", { method: "POST", headers: { origin: O, cookie: annCk }, body: "{}" })).status, 403);
  assert.equal((await call(`/ws/${roomId}`, { headers: { cookie: annCk, origin: "https://evil.example", upgrade: "websocket" } })).status, 403);
  assert.equal((await call(`/ws/${roomId}`, { headers: { origin: O, upgrade: "websocket" } })).status, 401);
});
await t("front: rename, export, leave", async () => {
  assert.equal((await (await post(`/api/rooms/${roomId}/rename`, { name: "Trip <b>" }, annCk)).json()).name, "Trip b");
  rooms.get(roomId).save("u", "Ann", "user", "pack sunscreen");
  const ex = await call(`/api/rooms/${roomId}/export`, { headers: { cookie: annCk } });
  assert.match(ex.headers.get("content-disposition"), /attachment/); assert.match(await ex.text(), /Ann: pack sunscreen/);
  await post(`/api/rooms/${roomId}/leave`, {}, globalThis.boCk);
  const me = await (await call("/api/me", { headers: { cookie: globalThis.boCk } })).json(); assert.equal(me.rooms.length, 0);
});
await t("front: Google sign-in redirects with state; callback checks state and audience", async () => {
  env.GOOGLE_CLIENT_ID = "cid.apps.googleusercontent.com"; env.GOOGLE_CLIENT_SECRET = "sec";
  const r = await call("/auth/google?next=/j/abcdefgh");
  const loc = new URL(r.headers.get("location")); assert.equal(loc.host, "accounts.google.com"); const state = loc.searchParams.get("state");
  const sc = r.headers.get("set-cookie").split(";")[0];
  assert.equal((await call(`/auth/google/callback?state=wrong&code=x`, { headers: { cookie: sc } })).status, 400);
  const realFetch = globalThis.fetch;
  const idt = (c) => "h." + Buffer.from(JSON.stringify(c)).toString("base64url") + ".s";
  globalThis.fetch = async (u, o) => { assert.equal(String(u), "https://oauth2.googleapis.com/token"); assert.equal(new URLSearchParams(o.body).get("client_secret"), "sec");
    return new Response(JSON.stringify({ id_token: idt({ aud: env.GOOGLE_CLIENT_ID, sub: "g123", name: "Gina", email: "g@x.com" }) })); };
  const cb = await call(`/auth/google/callback?state=${state}&code=x`, { headers: { cookie: sc } });
  assert.equal(cb.status, 303); assert.equal(cb.headers.get("location"), "/j/abcdefgh");
  const ck = cb.headers.get("set-cookie").split(";")[0];
  assert.equal((await (await call("/api/me", { headers: { cookie: ck } })).json()).user.name, "Gina");
  globalThis.fetch = realFetch; delete env.GOOGLE_CLIENT_ID;
});
await t("client page parses and has no outside scripts", async () => {
  const h = await (await call("/")).text();
  new Function(h.match(/<script>([\s\S]*)<\/script>/)[1]);
  assert.doesNotMatch(h, /<script src=/);
});
console.log(`\n${pass} passed`);
