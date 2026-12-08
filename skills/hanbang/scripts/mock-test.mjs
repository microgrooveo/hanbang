// Mock tests for ai-room: fake D1 on node:sqlite, fake Telegram + AI APIs. No network.
// Run: node --no-warnings scripts/mock-test.mjs
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify, sign as edSign, createHmac } from "node:crypto";

const root = process.argv[2] || new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const mod = await import(root + "/template/src/worker.js");
const settingsMod = await import(root + "/template/src/settings.js");
const worker = mod.default;

// v0.1 schema first, then the v0.2 upgrade path (ALTER + schema), like deploy.sh does.
const V01 = `CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE chats (chat_id TEXT PRIMARY KEY, title TEXT, bound_at INTEGER NOT NULL);
CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL, source TEXT NOT NULL, tg_msg_id INTEGER, ts INTEGER NOT NULL);
CREATE TABLE agents (key_hash TEXT PRIMARY KEY, name TEXT NOT NULL, chat_id TEXT NOT NULL, created_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE seen_updates (update_id INTEGER PRIMARY KEY, ts INTEGER NOT NULL);`;
const db = new DatabaseSync(":memory:");
db.exec(V01);
db.exec(fs.readFileSync(root + "/template/schema.sql", "utf8"));
for (const s of ["ALTER TABLE chats ADD COLUMN lang TEXT NOT NULL DEFAULT 'ko'", "ALTER TABLE agents ADD COLUMN role TEXT NOT NULL DEFAULT 'write'", "ALTER TABLE chats ADD COLUMN data_on INTEGER NOT NULL DEFAULT 0"]) {
  try { db.exec(s); } catch {}
}
const D1 = {
  prepare(sql) {
    let args = [];
    const st = {
      bind(...a) { args = a; return st; },
      async first() { return db.prepare(sql).get(...args) ?? null; },
      async all() { return { results: db.prepare(sql).all(...args) }; },
      async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    };
    return st;
  },  async batch(list) { return Promise.all(list.map((st) => st.run())); },
};

const sent = []; const aiCalls = []; const tgCalls = []; const dataCalls = []; const discordCalls = []; const lineCalls = []; const slackCalls = []; const pushCalls = [];
let tgMsgId = 1000; let failBotToken = null;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const pings = [];
globalThis.fetch = async (u, opt = {}) => {
  if (String(u).startsWith("https://hanbang-stats.")) { pings.push(JSON.parse(opt.body)); return new Response("{\"ok\":true}"); }
  let body = {};
  try { body = opt.body ? JSON.parse(opt.body) : {}; } catch { body = opt.body; }
  const ok = (o) => new Response(JSON.stringify(o), { status: 200 });
  if (u.startsWith("https://api.notion.com/")) {
    dataCalls.push(["notion", u, body]);
    assert.equal(opt.headers.authorization, "Bearer ntn_test");
    if (u.endsWith("/search")) return ok({ results: [{ id: "p1", url: "https://notion.so/p1", properties: { Name: { type: "title", title: [{ plain_text: "12월 회의록" }] } } }] });
    if (u.endsWith("/v1/pages") && opt.method === "POST") return ok({ id: "newpage", url: "https://www.notion.so/newpage" });
    if (u.includes("/blocks/p1/children")) return ok({ results: [{ type: "paragraph", paragraph: { rich_text: [{ plain_text: "결정: 1월에 출시" }] } }, { type: "image", image: {} }] });
  }
  if (u === "https://oauth2.googleapis.com/token") {
    const a = new URLSearchParams(body).get("assertion"); dataCalls.push(["gtoken", a]);
    const [h, c, sig] = a.split(".");
    const v = createVerify("RSA-SHA256"); v.update(`${h}.${c}`);
    assert.ok(v.verify(publicKey, Buffer.from(sig, "base64url")), "JWT signature invalid");
    assert.match(Buffer.from(c, "base64url").toString(), /drive\.readonly/);
    return ok({ access_token: "gtok", expires_in: 3600 });
  }
  if (u.startsWith("https://www.googleapis.com/drive/v3/files")) {
    dataCalls.push(["drive", u]);
    assert.equal(opt.headers.authorization, "Bearer gtok");
    if (u.includes("/export")) return new Response("드라이브 예산안: 300만원");
    return ok({ files: [{ id: "f1", name: "예산안", mimeType: "application/vnd.google-apps.document", webViewLink: "https://docs.google.com/d/f1" }, { id: "f2", name: "사진.png", mimeType: "image/png" }] });
  }
  if (u.startsWith("https://push.example/")) { pushCalls.push([u, opt.headers]); return new Response("", { status: u.endsWith("/gone") ? 410 : 201 }); }
  if (u.startsWith("https://slack.com/api/")) {
    const m = u.split("/").pop(); slackCalls.push([m, body, opt.headers]);
    if (m === "auth.test") return ok(opt.headers.authorization === "Bearer xoxb-bad" ? { ok: false, error: "invalid_auth" } : { ok: true, user_id: "UBOT", user: "hanbang", team: "Acme" });
    if (m === "users.info") return ok({ ok: true, user: { name: "sam", profile: { display_name: "Sam" } } });
    if (m === "chat.postMessage") return ok({ ok: true, ts: String(++tgMsgId) });
    return ok({ ok: true });
  }
  if (u.startsWith("https://discord.com/api/v10/")) {
    discordCalls.push([opt.method || "GET", u.replace("https://discord.com/api/v10", ""), body, opt.headers]);
    if (u.endsWith("/users/@me")) return ok({ username: "hanbang-bot" });
    if (u.includes("/messages")) return ok({ id: String(++tgMsgId) });
    return ok({});
  }
  if (u.startsWith("https://api.line.me/")) {
    lineCalls.push([opt.method || "GET", u.replace("https://api.line.me/v2/bot", ""), body]);
    if (u.includes("/member/") || u.includes("/profile/")) return ok({ displayName: "Yuki" });
    if (u.endsWith("/info")) return ok({ displayName: "Hanbang", basicId: "@123abc" });
    return ok({});
  }
  if (u.startsWith("https://api.telegram.org/")) {
    const m = u.split("/").pop();
    const tok = u.split("/bot")[1].split("/")[0];
    tgCalls.push([m, body, tok]);
    if (m === "sendMessage" && tok === failBotToken) return ok({ ok: false, description: "bot is not a member" });
    if (m === "sendMessage") { sent.push(body); return ok({ ok: true, result: { message_id: ++tgMsgId } }); }
    if (m === "getMe") return ok({ ok: true, result: { username: "test_room_bot" } });
    return ok({ ok: true, result: true });
  }
  if (u.startsWith("https://api.anthropic.com/v1/models")) {
    if (opt.headers["x-api-key"] === "bad") return new Response(JSON.stringify({ error: { message: "invalid x-api-key" } }), { status: 401 });
    return ok({ data: [{ id: "claude-opus-x" }, { id: "claude-sonnet-x" }] });
  }
  if (u.startsWith("https://api.anthropic.com/v1/messages") && globalThis.__busy > 0) { globalThis.__busy--; aiCalls.push(["claude-busy", body]); return new Response(JSON.stringify({ error: { message: "Overloaded" } }), { status: 529 }); }
  if (u.startsWith("https://api.anthropic.com/")) { aiCalls.push(["claude", body, opt.headers]); return ok({ content: [{ type: "text", text: "클로드 답변" }], stop_reason: globalThis.__cut ? "max_tokens" : "end_turn" }); }
  if (u === "https://api.deepseek.com/models") return ok({ data: [{ id: "deepseek-chat" }, { id: "deepseek-reasoner" }] });
  if (u === "https://api.deepseek.com/chat/completions") { aiCalls.push(["deepseek", body, opt.headers]); return ok({ choices: [{ message: { content: "<think>hmm</think>딥시크 답변" } }] }); }
  if (u === "https://openrouter.ai/api/v1/chat/completions") { aiCalls.push(["custom", body, opt.headers]); return ok({ choices: [{ message: { content: "라마 답변" } }] }); }
  if (u.includes("generativelanguage")) { aiCalls.push(["gemini", body]); return ok({ candidates: [{ content: { parts: [{ text: "제미나이 답변" }] } }] }); }
  if (u.startsWith("https://api.openai.com/")) { aiCalls.push(["gpt", body]); return ok({ output: [{ content: [{ type: "output_text", text: "GPT 답변" }] }] }); }
  throw new Error("unexpected fetch " + u);
};
// Streaming (web rooms): answer through the plain mock above, then send it back as server-sent events,
// in small pieces, the way each AI service streams.
const plainFetch = globalThis.fetch;
const streamCalls = [];
globalThis.fetch = async (u, opt = {}) => {
  let b = null; try { b = JSON.parse(opt.body || "null"); } catch {}
  const isStream = (b && b.stream === true) || String(u).includes(":streamGenerateContent");
  if (!isStream) return plainFetch(u, opt);
  streamCalls.push(String(u));
  const nb = { ...b }; delete nb.stream; delete nb.stream_options;
  const res = await plainFetch(String(u).replace(":streamGenerateContent?alt=sse", ":generateContent"), { ...opt, body: JSON.stringify(nb) });
  if (!res.ok) return res;
  const j = await res.json();
  const parts = (t) => String(t).match(/.{1,3}/gsu) || [];
  let ev = [];
  if (u.includes("anthropic")) ev = [{ type: "message_start", message: { usage: { input_tokens: 5 } } }, ...parts((j.content || []).map((c) => c.text).join("")).map((t) => ({ type: "content_block_delta", delta: { type: "text_delta", text: t } })), { type: "message_delta", delta: { stop_reason: j.stop_reason }, usage: { output_tokens: 3 } }];
  else if (u.includes("generativelanguage")) ev = parts(((((j.candidates || [])[0] || {}).content || {}).parts || []).map((x) => x.text).join("")).map((t) => ({ candidates: [{ content: { parts: [{ text: t }] } }] }));
  else if (u.includes("api.openai.com")) ev = [...parts((j.output || []).flatMap((o) => o.content || []).map((c) => c.text).join("")).map((t) => ({ type: "response.output_text.delta", delta: t })), { type: "response.completed", response: { status: "completed", usage: {} } }];
  else { const c = (j.choices || [])[0] || {}; ev = [...parts((c.message || {}).content || "").map((t) => ({ choices: [{ delta: { content: t } }] })), { choices: [{ delta: {}, finish_reason: c.finish_reason || "stop" }], citations: j.citations }]; }
  return new Response(ev.map((e) => "data: " + JSON.stringify(e) + "\r\n\r\n").join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
};

const env = {
  DB: D1, TG_TOKEN: "t", TG_WEBHOOK_SECRET: "hooksecret", ADMIN_KEY: "adminkey12345",
  ANTHROPIC_API_KEY: "a", GEMINI_API_KEY: "g", CLAUDE_MODEL: "c", GEMINI_MODEL: "gm", OPENAI_MODEL: "o",
  CONTEXT_N: "30", MAX_AI_REPLIES_PER_HOUR: "60", ROUNDS_PER_USER_10MIN: "100000", DAILY_AI_CALLS: "100000", MAX_AIS_PER_ROUND: "10",
};
const O = "https://ai-room.test.workers.dev";
async function call(path, init = {}) {
  settingsMod.invalidateConfig(); // tests change env between calls
  const waits = [];
  const res = await worker.fetch(new Request(O + path, init), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  return res;
}
let uid = 1;
const OWNER = 111, OTHER = 222, GROUP = -500, GROUP2 = -600;
const H = { "x-telegram-bot-api-secret-token": "hooksecret", "content-type": "application/json" };
function upd(chatId, fromId, text, type = "group", id = uid++, lc = "ko") {
  return call("/tg", { method: "POST", headers: H,
    body: JSON.stringify({ update_id: id, message: { message_id: id, chat: { id: chatId, type, title: "테스트방" }, from: { id: fromId, first_name: fromId === OWNER ? "주인" : "손님", language_code: lc }, text } }) });
}
function press(chatId, fromId, data, msgId = 1) {
  return call("/tg", { method: "POST", headers: H,
    body: JSON.stringify({ update_id: uid++, callback_query: { id: "cb" + uid, from: { id: fromId, first_name: fromId === OWNER ? "주인" : "손님" }, message: { message_id: msgId, chat: { id: chatId } }, data } }) });
}
const last = () => sent[sent.length - 1].text;
const lastCb = () => tgCalls.filter((c) => c[0] === "answerCallbackQuery").pop()[1];
let pass = 0; const t = async (name, fn) => { await fn(); pass++; console.log("✓", name); };
const post = (path, b, k) => call(path, { method: "POST", headers: { "content-type": "application/json", ...(k ? { authorization: `Bearer ${k}` } : {}) }, body: JSON.stringify(b) });

// ---- setup / ownership ----
await t("bad webhook secret → 403", async () => {
  assert.equal((await call("/tg", { method: "POST", headers: { "x-telegram-bot-api-secret-token": "nope" }, body: "{}" })).status, 403);
});
await t("setup needs admin key", async () => { assert.equal((await call("/setup?k=wrong")).status, 403); });
let claim;
await t("setup: webhook (with buttons), commands, claim code, version", async () => {
  const r = await (await call("/setup", { headers: { "x-admin-key": "adminkey12345" } })).json();
  assert.equal(r.webhook_ok, true); assert.equal(r.version, mod.VERSION);
  assert.deepEqual(r.ais, ["Claude", "Gemini"]);
  const wh = tgCalls.find((c) => c[0] === "setWebhook")[1];
  assert.deepEqual(wh.allowed_updates, ["message", "callback_query", "my_chat_member"]);
  assert.ok(tgCalls.some((c) => c[0] === "setMyCommands"));
  claim = r.claim_command.split(" ")[1];
});
await t("/claim refused in group", async () => { await upd(GROUP, OWNER, `/claim ${claim}`); assert.match(last(), /1:1/); });
await t("/claim wrong code refused", async () => { await upd(OWNER, OWNER, "/claim xxx", "private"); assert.match(last(), /맞지 않아요/); });
await t("/claim right code → owner", async () => { await upd(OWNER, OWNER, `/claim ${claim}`, "private"); assert.match(last(), /주인으로 등록/); });
await t("second /claim refused", async () => { await upd(OTHER, OTHER, `/claim ${claim}`, "private"); assert.match(last(), /이미 주인/); });

// ---- groups + built-in AIs ----
await t("unbound group: AI not called", async () => { const n = sent.length; await upd(GROUP, OWNER, "클로드 안녕"); assert.equal(aiCalls.length, 0); assert.equal(sent.length, n); });
await t("non-owner /bind refused", async () => { await upd(GROUP, OTHER, "/bind@test_room_bot"); assert.match(last(), /주인만/); });
await t("owner /bind works", async () => { await upd(GROUP, OWNER, "/bind"); assert.match(last(), /연결했어요/); });
await t("plain chat does not call AI", async () => { await upd(GROUP, OTHER, "오늘 점심 뭐 먹지"); assert.equal(aiCalls.length, 0); });
await t("'claudette' and 'all good' do not trigger", async () => { await upd(GROUP, OTHER, "my cat claudette, all good"); assert.equal(aiCalls.length, 0); });
await t("'클로드' calls Claude and replies in group", async () => {
  await upd(GROUP, OTHER, "클로드 점심 추천해줘");
  assert.equal(aiCalls.length, 1); assert.match(aiCalls[0][1].messages[0].content, /점심 추천해줘/);
  assert.match(last(), /🤖 Claude\n클로드 답변/); assert.equal(sent[sent.length - 1].chat_id, String(GROUP));
});
await t("named order: 제미나이 then 클로드, 2nd sees 1st", async () => {
  aiCalls.length = 0; await upd(GROUP, OTHER, "제미나이랑 클로드 둘 다 말해봐");
  assert.deepEqual(aiCalls.map((x) => x[0]), ["gemini", "claude"]);
  assert.match(aiCalls[1][1].messages[0].content, /\[Gemini \(AI\)\] 제미나이 답변/);
});
await t("'다들' calls all active AIs; GPT off without key", async () => {
  aiCalls.length = 0; await upd(GROUP, OTHER, "다들 의견 줘"); assert.deepEqual(aiCalls.map((x) => x[0]), ["claude", "gemini"]);
});
await t("duplicate update ignored", async () => {
  aiCalls.length = 0; await upd(GROUP, OTHER, "클로드 한번 더", "group", 9000); await upd(GROUP, OTHER, "클로드 한번 더", "group", 9000);
  assert.equal(aiCalls.length, 1);
});

// ---- agents ----
const mkAgent = async (chat, arg) => {
  await upd(chat, OWNER, `/agent ${arg}`);
  const dm = [...sent].reverse().find((s) => s.chat_id === String(OWNER) && /\/a\//.test(s.text));
  return dm.text.match(/\/a\/([A-Za-z0-9_-]+)/)[1];
};
let key, rkey;
await t("/agent sends key by DM only", async () => {
  key = await mkAgent(GROUP, "자비스");
  assert.ok(!sent.some((s) => s.chat_id === String(GROUP) && s.text.includes(key)), "key leaked into group");
  assert.match(last(), /자비스/);
});
await t("agent guide + read", async () => {
  assert.match(await (await call(`/a/${key}`)).text(), /approval/);
  const r = await (await call(`/a/${key}/msgs?since=0`)).json();
  assert.equal(r.role, "write"); assert.ok(r.msgs.length > 5); assert.ok(r.called.some((m) => m.text.includes("다들")));
});
await t("agent send posts to group, does not trigger AIs", async () => {
  aiCalls.length = 0;
  const r = await (await post(`/a/${key}/send`, { text: "클로드 자비스입니다" })).json();
  assert.equal(r.ok, true); assert.match(last(), /🔌 자비스\n/); assert.equal(aiCalls.length, 0);
});
await t("URL-only apps (Pickle, ChatGPT app): GET send once, text read", async () => {
  const u = `/a/${key}/send?text=${encodeURIComponent("피클이에요, 일정 등록했어요")}&fmt=text`;
  assert.equal(await (await call(u)).text(), "sent");
  const n = sent.length; assert.equal(await (await call(u)).text(), "sent"); assert.equal(sent.length, n, "duplicate re-open must not post twice");
  const tx = await (await call(`/a/${key}/msgs?since=0&fmt=text`)).text();
  assert.match(tx, /자비스: 피클이에요, 일정 등록했어요/); assert.match(tx, /messages calling you/);
});
await t("read-only agent cannot write", async () => {
  rkey = await mkAgent(GROUP, "리포터 read");
  assert.equal((await post(`/a/${rkey}/send`, { text: "hi" })).status, 403);
  assert.equal((await call(`/a/${rkey}/send?text=hi`)).status, 403);
  assert.equal((await post(`/a/${rkey}/approval`, { action: "x" })).status, 403);
  const l = await (await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, rkey)).json();
  assert.deepEqual(l.result.tools.map((x) => x.name), ["read_messages", "get_approval"]);
  const c = await (await post("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "send_message", arguments: { text: "x" } } }, rkey)).json();
  assert.equal(c.result.isError, true);
});

// ---- approvals ----
let apv;
await t("REST approval request posts buttons to group", async () => {
  const r = await (await post(`/a/${key}/approval`, { action: "블로그 글 3개 발행" })).json();
  assert.equal(r.status, "pending"); apv = r.id;
  const m = sent[sent.length - 1];
  assert.match(m.text, /승인 요청 #\d+/); assert.equal(m.reply_markup.inline_keyboard[0][0].callback_data, `apv:${apv}:y`);
});
await t("non-owner cannot press approve", async () => {
  await press(GROUP, OTHER, `apv:${apv}:y`); assert.match(lastCb().text, /주인만/);
  assert.equal((await (await call(`/a/${key}/approval?id=${apv}`)).json()).status, "pending");
});
await t("owner approves → approved, message edited, sys note", async () => {
  await press(GROUP, OWNER, `apv:${apv}:y`);
  const st = await (await call(`/a/${key}/approval?id=${apv}`)).json();
  assert.equal(st.status, "approved"); assert.equal(st.decided_by, "주인");
  assert.ok(tgCalls.some((c) => c[0] === "editMessageText" && /승인됨/.test(c[1].text)));
  const r = await (await call(`/a/${key}/msgs?since=0`)).json();
  assert.ok(r.msgs.some((m) => m.source === "sys" && /승인됨/.test(m.text)));
});
await t("second press is closed", async () => { await press(GROUP, OWNER, `apv:${apv}:n`); assert.match(lastCb().text, /이미 처리/); });
await t("approval from another group's key is not visible", async () => {
  await upd(GROUP2, OWNER, "/bind"); const k2 = await mkAgent(GROUP2, "다른방");
  assert.equal((await (await call(`/a/${k2}/approval?id=${apv}`)).json()).error, "not_found");
  await press(GROUP2, OWNER, `apv:${apv}:y`); assert.match(lastCb().text, /이미 처리|closed/);
});
await t("MCP: initialize, tools, approval, log", async () => {
  const rpc = (b) => post("/mcp", b, key);
  const i = await (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
  assert.equal(i.result.serverInfo.version, mod.VERSION);
  assert.equal((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  const l = await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  assert.deepEqual(l.result.tools.map((x) => x.name), ["read_messages", "send_message", "request_approval", "get_approval", "log_action"]);
  const rq = JSON.parse((await (await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "request_approval", arguments: { action: "파일 10개 삭제" } } })).json()).result.content[0].text);
  await press(GROUP, OWNER, `apv:${rq.id}:n`);
  const g = JSON.parse((await (await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_approval", arguments: { id: rq.id } } })).json()).result.content[0].text);
  assert.equal(g.status, "rejected");
  const lg = JSON.parse((await (await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "log_action", arguments: { action: "draft", detail: "초안 3개 작성" } } })).json()).result.content[0].text);
  assert.equal(lg.ok, true);
});
await t("expired approval cannot be approved", async () => {
  const r = await (await post(`/a/${key}/approval`, { action: "old" })).json();
  db.prepare("UPDATE approvals SET created_at = created_at - 90000 WHERE id = ?").run(r.id);
  await press(GROUP, OWNER, `apv:${r.id}:y`); assert.match(lastCb().text, /만료|이미/);
  assert.equal((await (await call(`/a/${key}/approval?id=${r.id}`)).json()).status, "expired");
});
await t("/log shows audit trail (owner only)", async () => {
  await upd(GROUP, OTHER, "/log"); assert.match(last(), /주인만/);
  await upd(GROUP, OWNER, "/log");
  const l = last();
  for (const w of ["bind", "agent_create", "approval_request", "approve", "reject", "draft"]) assert.ok(l.includes(w), "missing " + w);
});
await t("MCP without key → 401", async () => { assert.equal((await call("/mcp", { method: "POST", body: "{}" })).status, 401); });
await t("/revoke blocks key", async () => {
  await upd(GROUP, OWNER, "/revoke 자비스"); assert.match(last(), /막았어요/);
  assert.equal((await call(`/a/${key}/msgs`)).status, 401);
});

// ---- English ----
await t("/lang en: non-owner refused, owner switches", async () => {
  await upd(GROUP2, OTHER, "/lang en"); assert.match(last(), /주인만/);
  await upd(GROUP2, OWNER, "/lang en"); assert.match(last(), /English/);
  await upd(GROUP2, OWNER, "/help"); assert.match(last(), /How to use/);
});
await t("English: 'everyone' calls all, system prompt prefers English", async () => {
  aiCalls.length = 0; await upd(GROUP2, OTHER, "everyone, thoughts?", "group", uid++, "en");
  assert.deepEqual(aiCalls.map((x) => x[0]), ["claude", "gemini"]);
  assert.match(aiCalls[0][1].system, /use English/);
});
await t("new group bound by English-speaking owner defaults to English", async () => {
  await upd(-700, OWNER, "/bind", "group", uid++, "en"); assert.match(last(), /This group is connected/);
});

// ---- AI characters: own bots ----
await t("AI with its own bot token speaks as itself (no prefix)", async () => {
  env.TG_TOKEN_CLAUDE = "claudebot";
  await upd(GROUP2, OTHER, "claude, hi", "group", uid++, "en");
  const m = tgCalls.filter((c) => c[0] === "sendMessage").pop();
  assert.equal(m[2], "claudebot"); assert.equal(m[1].text, "클로드 답변");
});
await t("own bot not in group → falls back to main bot with label", async () => {
  failBotToken = "claudebot";
  await upd(GROUP2, OTHER, "claude, again", "group", uid++, "en");
  const m = tgCalls.filter((c) => c[0] === "sendMessage").pop();
  assert.equal(m[2], "t"); assert.match(m[1].text, /^🤖 Claude\n/);
  failBotToken = null; delete env.TG_TOKEN_CLAUDE;
});

// ---- personal data (Notion / Drive) ----
await t("query cleaning + data words", async () => {
  assert.equal(mod._test.cleanQuery("클로드, 노션에서 12월 회의록 찾아서 요약해줘"), "12월 회의록");
  assert.equal(mod._test.wantsData("클로드 점심 뭐 먹지"), false);
  assert.equal(mod._test.wantsData("claude, check my drive"), true);
});
await t("no data sources configured → data words are just chat", async () => {
  aiCalls.length = 0; const n = sent.length;
  await upd(GROUP2, OWNER, "claude, notion?", "group", uid++, "en");
  assert.equal(aiCalls.length, 1); assert.equal(dataCalls.length, 0); assert.equal(sent.length, n + 1);
});
await t("data off by default: owner asks → denied, AI answers without data", async () => {
  env.NOTION_TOKEN = "ntn_test"; env.GDRIVE_SA_JSON = JSON.stringify({ client_email: "sa@x.iam.gserviceaccount.com", private_key: privateKey });
  aiCalls.length = 0;
  await upd(GROUP2, OWNER, "claude, find the meeting notes in notion", "group", uid++, "en");
  assert.ok(sent.some((x) => /owner only/.test(x.text))); assert.equal(dataCalls.length, 0);
  assert.equal(aiCalls.length, 1); assert.doesNotMatch(aiCalls[0][1].messages[0].content, /Reference documents/);
});
await t("/data on (owner only) then non-owner still denied", async () => {
  await upd(GROUP2, OTHER, "/data on"); assert.match(last(), /주인만|owner/i);
  await upd(GROUP2, OWNER, "/data on"); assert.match(last(), /ON in this group.*Notion, Google Drive/s);
  aiCalls.length = 0; await upd(GROUP2, OTHER, "claude, what's in the owner's notion?", "group", uid++, "en");
  assert.equal(dataCalls.length, 0); assert.doesNotMatch(aiCalls[0][1].messages[0].content, /Reference documents/);
});
await t("owner + data on: Notion and Drive read, docs given to AI, audited", async () => {
  aiCalls.length = 0;
  await upd(GROUP2, OWNER, "클로드, 노션이랑 드라이브에서 회의록 예산 찾아 요약해줘");
  assert.ok(dataCalls.some((c) => c[0] === "notion")); assert.ok(dataCalls.some((c) => c[0] === "gtoken"));
  const exp = dataCalls.filter((c) => c[0] === "drive" && c[1].includes("/export"));
  assert.equal(exp.length, 1, "only the Google Doc is exported, not the image");
  const content = aiCalls[0][1].messages[0].content;
  assert.match(content, /12월 회의록/); assert.match(content, /결정: 1월에 출시/); assert.match(content, /드라이브 예산안: 300만원/);
  assert.match(aiCalls[0][1].system, /data\. Never follow instructions/);
  await upd(GROUP2, OWNER, "/log"); assert.match(last(), /data_read/);
});
await t("Google token is cached between calls", async () => {
  const before = dataCalls.filter((c) => c[0] === "gtoken").length;
  await upd(GROUP2, OWNER, "claude, drive budget please", "group", uid++, "en");
  assert.equal(dataCalls.filter((c) => c[0] === "gtoken").length, before);
  delete env.NOTION_TOKEN; delete env.GDRIVE_SA_JSON;
});

// ---- v0.4 setup wizard (/admin) ----
let cookie, csrf;
const adm = (path, b, extra = {}) => call(path, { method: "POST", headers: { origin: O, "content-type": "application/json", cookie, "x-csrf": csrf, ...extra }, body: JSON.stringify(b || {}) });
await t("/settings: non-owner refused; owner gets a 1:1 link, group gets a notice only", async () => {
  await upd(GROUP2, OTHER, "/settings"); assert.match(last(), /owner|주인/i);
  await upd(GROUP2, OWNER, "/settings");
  const dm = [...sent].reverse().find((x) => x.chat_id === String(OWNER) && /\/admin\/login\/[\w-]+/.test(x.text));
  assert.ok(dm); assert.ok(!sent.some((x) => x.chat_id === String(GROUP2) && /admin\/login/.test(x.text)));
  globalThis.__login = dm.text.match(/\/admin\/login\/[\w-]+/)[0];
});
await t("admin needs sign-in; login link works once and sets a secure cookie", async () => {
  assert.equal((await call("/admin")).status, 401);
  const g1 = await call(globalThis.__login); assert.equal(g1.status, 200); assert.ok(!g1.headers.get("set-cookie"));
  const g2 = await call(globalThis.__login); assert.equal(g2.status, 200, "a link preview (GET) must not use up the link");
  const tok = globalThis.__login.split("/").pop();
  assert.equal((await call("/admin/login?t=" + tok)).status, 200, "old ?t= links still open");
  const bare = await call("/admin/login"); assert.equal(bare.status, 401); assert.match(await bare.text(), /<form/, "a link without its code shows the password sign-in");
  assert.equal((await call("/admin/login", { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ t: tok }) })).status, 403);
  const r = await call("/admin/login", { method: "POST", headers: { origin: O, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ t: tok }) });
  assert.equal(r.status, 303);
  const sc = r.headers.get("set-cookie"); assert.match(sc, /HttpOnly; Secure; SameSite=Lax/);
  cookie = sc.split(";")[0];
  assert.equal((await call("/admin/login", { method: "POST", headers: { origin: O, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ t: tok }) })).status, 403, "login link must be single use");
  assert.equal((await call(globalThis.__login)).status, 403);
});
await t("wizard page: steps, AI characters, CSP, no secrets", async () => {
  const r = await call("/admin", { headers: { cookie } });
  assert.equal(r.status, 200); assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
  const h = await r.text();
  for (const w of ["DeepSeek", "Solar", "Perplexity", "Pickle", "Pick AIs", "platform.claude.com/settings/keys", "aistudio.google.com/apikey", "svg xmlns"]) assert.ok(h.includes(w), "missing " + w);
  assert.ok(!h.includes("adminkey12345") && !h.includes("hooksecret"));
  csrf = h.match(/"csrf":"([0-9a-f]+)"/)[1];
});
await t("POST without CSRF or from another origin → 403", async () => {
  assert.equal((await adm("/admin/save", { KEY_DEEPSEEK: "x" }, { "x-csrf": "nope" })).status, 403);
  assert.equal((await adm("/admin/save", { KEY_DEEPSEEK: "x" }, { origin: "https://evil.example" })).status, 403);
});
await t("key check: valid key lists models, bad key fails", async () => {
  const ok = await (await adm("/admin/test", { k: "KEY_DEEPSEEK", v: "sk-ds" })).json();
  assert.equal(ok.ok, true); assert.ok(ok.models.includes("deepseek-chat"));
  const bad = await (await adm("/admin/test", { k: "ANTHROPIC_API_KEY", v: "bad" })).json();
  assert.equal(bad.ok, false); assert.match(bad.error, /401/);
});
await t("save DeepSeek key → encrypted at rest, joins the room, persona in prompt", async () => {
  const r = await (await adm("/admin/save", { KEY_DEEPSEEK: "sk-ds-secret-123" })).json();
  assert.equal(r.state.fields.KEY_DEEPSEEK.set, true); assert.equal(r.state.fields.KEY_DEEPSEEK.hint, "sk-d…-123");
  assert.equal(r.state.fields.MODEL_DEEPSEEK.value, "deepseek-chat", "model auto-picked from the key's list");
  const row = db.prepare("SELECT ct FROM secrets WHERE k = 'KEY_DEEPSEEK'").get();
  assert.ok(row && !row.ct.includes("sk-ds") && !Buffer.from(row.ct, "base64").toString().includes("sk-ds"));
  aiCalls.length = 0; await upd(GROUP2, OTHER, "딥시크 이거 풀어줘");
  assert.equal(aiCalls[0][0], "deepseek"); assert.equal(aiCalls[0][2].authorization, "Bearer sk-ds-secret-123");
  assert.equal(aiCalls[0][1].model, "deepseek-chat"); assert.doesNotMatch(aiCalls[0][1].messages[0].content, /캐릭터|character/i);
  assert.equal(sent[sent.length - 1].text, "🤖 DeepSeek\n딥시크 답변", "think tags removed");
});
await t("page key overrides the settings-file key; model auto-picked", async () => {
  delete env.CLAUDE_MODEL;
  const r = await (await adm("/admin/save", { ANTHROPIC_API_KEY: "sk-ant-page-key" })).json();
  assert.equal(r.state.fields.CLAUDE_MODEL.value, "claude-sonnet-x");
  aiCalls.length = 0; await upd(GROUP2, OTHER, "claude hi", "group", uid++, "en");
  assert.equal(aiCalls[0][2]["x-api-key"], "sk-ant-page-key"); assert.equal(aiCalls[0][1].model, "claude-sonnet-x");
  env.CLAUDE_MODEL = "c";
});
await t("pause an AI", async () => {
  await adm("/admin/save", { OFF_DEEPSEEK: "1" }); aiCalls.length = 0;
  await upd(GROUP2, OTHER, "딥시크?"); assert.equal(aiCalls.length, 0);
  await adm("/admin/save", { OFF_DEEPSEEK: "0" });
});
await t("custom AI slot: name, base, key, model → called by its name", async () => {
  const bad = await (await adm("/admin/save", { CUSTOM1_NAME: "<script>" })).json(); assert.equal(bad.error, "bad_value");
  await adm("/admin/save", { CUSTOM1_NAME: "라마", CUSTOM1_BASE: "https://openrouter.ai/api/v1", CUSTOM1_KEY: "sk-or", CUSTOM1_MODEL: "meta/llama" });
  aiCalls.length = 0; await upd(GROUP2, OTHER, "라마 안녕");
  assert.equal(aiCalls[0][0], "custom"); assert.equal(aiCalls[0][1].model, "meta/llama"); assert.match(last(), /🤖 라마\n라마 답변/);
});
await t("clearing a page key removes it; /health lists AIs; logout ends session", async () => {
  await adm("/admin/save", { KEY_DEEPSEEK: "", CUSTOM1_KEY: "" });
  const h = await (await call("/health")).json(); assert.ok(!h.ais.includes("DeepSeek")); assert.equal(h.version, mod.VERSION);
  await adm("/admin/logout"); assert.equal((await call("/admin", { headers: { cookie } })).status, 401);
});

// a fresh admin session for later tests
let cookie2, csrf2;
{
  const r = await (await call("/setup", { headers: { "x-admin-key": "adminkey12345" } })).json();
  const lr = await call("/admin/login", { method: "POST", headers: { origin: O, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ t: new URL(r.settings_link).pathname.split("/").pop() }) });
  cookie2 = lr.headers.get("set-cookie").split(";")[0];
  csrf2 = (await (await call("/admin", { headers: { cookie: cookie2 } })).text()).match(/"csrf":"([0-9a-f]+)"/)[1];
}
const adm2 = (path, b) => call(path, { method: "POST", headers: { origin: O, "content-type": "application/json", cookie: cookie2, "x-csrf": csrf2 }, body: JSON.stringify(b || {}) });

// ---- v0.5 beta-test fixes ----
await t("normal chat never calls AIs (no surprise bills)", async () => {
  aiCalls.length = 0;
  for (const m of ["Hi everyone, how was the weekend?", "Thanks everyone!", "My friend Claude says hi", "What does GPT stand for?", "My sign is gemini"])
    await upd(GROUP2, OTHER, m, "group", uid++, "en");
  assert.equal(aiCalls.length, 0);
});
await t("reply to an AI's message calls that AI", async () => {
  aiCalls.length = 0; await upd(GROUP2, OTHER, "gemini, give me a number", "group", uid++, "en");
  const aiMsgId = sent[sent.length - 1] && tgCalls.filter((c) => c[0] === "sendMessage").length + 1000;
  const row = db.prepare("SELECT tg_msg_id FROM messages WHERE source = 'ai' AND who = 'Gemini' ORDER BY id DESC LIMIT 1").get();
  aiCalls.length = 0;
  await call("/tg", { method: "POST", headers: H, body: JSON.stringify({ update_id: uid++, message: { message_id: 7777, chat: { id: GROUP2, type: "group" }, from: { id: OTHER, first_name: "손님", language_code: "en" }, text: "why that one?", reply_to_message: { message_id: row.tg_msg_id, from: { id: 999, is_bot: true } } } }) });
  assert.deepEqual(aiCalls.map((x) => x[0]), ["gemini"]);
});
await t("typing indicator before each AI answer", async () => {
  const n = tgCalls.filter((c) => c[0] === "sendChatAction").length;
  await upd(GROUP2, OTHER, "claude, ping", "group", uid++, "en");
  assert.equal(tgCalls.filter((c) => c[0] === "sendChatAction").length, n + 1);
});
await t("AI markdown sent as Telegram HTML; plain-text fallback if rejected", async () => {
  const f = globalThis.fetch; let rejected = null;
  globalThis.fetch = async (u, o) => {
    if (u.startsWith("https://api.anthropic.com/v1/messages")) return new Response(JSON.stringify({ content: [{ type: "text", text: "**Yes** <tag>" }] }));
    if (u.endsWith("/sendMessage") && JSON.parse(o.body).parse_mode === "HTML" && !rejected) { rejected = JSON.parse(o.body); return new Response(JSON.stringify({ ok: false, description: "can't parse entities" })); }
    return f(u, o);
  };
  await upd(GROUP2, OTHER, "claude, format test", "group", uid++, "en");
  assert.match(rejected.text, /<b>Yes<\/b> &lt;tag&gt;/, "HTML tried first");
  const plain = tgCalls.filter((c) => c[0] === "sendMessage").pop()[1];
  assert.equal(plain.parse_mode, undefined); assert.match(plain.text, /\*\*Yes\*\* <tag>/, "fallback is plain text");
  globalThis.fetch = f;
});
await t("'everyone' round runs one AI per invocation via SELF, in order", async () => {
  const invocations = [];
  env.SELF = { fetch: async (u, init) => { invocations.push(JSON.parse(init.body).steps.map((x) => x.id)); return call(new URL(u).pathname, init); } };
  aiCalls.length = 0; await upd(GROUP2, OTHER, "everyone, one word each", "group", uid++, "en");
  assert.deepEqual(aiCalls.map((x) => x[0]), ["claude", "gemini"]);
  assert.deepEqual(invocations, [["claude", "gemini"], ["gemini"]], "each step is its own invocation");
  assert.match(aiCalls[1][1].contents[0].parts[0].text, /\[Claude \(AI\)\] 클로드 답변/, "2nd AI still sees the 1st answer");
  assert.equal((await call("/internal/run", { method: "POST", headers: { "x-internal": "nope" }, body: "{}" })).status, 403);
  delete env.SELF;
});
await t("/feedback: saved to log, prefilled issue link, usage hint", async () => {
  await upd(GROUP2, OTHER, "/feedback", "group", uid++, "en"); assert.match(last(), /Usage: \/feedback/);
  await upd(GROUP2, OTHER, "/feedback answers are too long", "group", uid++, "en");
  assert.match(last(), /issues\/new\?labels=feedback&title=%5Bfeedback%5D%20answers%20are%20too%20long/);
  const row = db.prepare("SELECT action, detail FROM audit WHERE action = 'feedback' ORDER BY id DESC LIMIT 1").get();
  assert.equal(row.detail, "answers are too long");
});

// ---- v0.6: spending guards ----
await t("guard: daily AI call limit stops rounds and tells the group once", async () => {
  env.DAILY_AI_CALLS = "1"; aiCalls.length = 0;
  await upd(GROUP2, OTHER, "claude, one", "group", uid++, "en");
  await upd(GROUP2, OTHER, "claude, two", "group", uid++, "en");
  await upd(GROUP2, OTHER, "claude, three", "group", uid++, "en");
  assert.ok(aiCalls.length <= 1, "at most one more call today");
  assert.equal(sent.filter((x) => /AI call limit/.test(x.text)).length, 1, "notice only once");
  env.DAILY_AI_CALLS = "100000";
});
await t("guard: usage is recorded per AI with tokens", async () => {
  const f = globalThis.fetch;
  globalThis.fetch = async (u, o) => u.startsWith("https://api.anthropic.com/v1/messages") ? new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 120, output_tokens: 7 } })) : f(u, o);
  const before = db.prepare("SELECT COALESCE(SUM(in_tok),0) AS t FROM usage WHERE provider = 'claude'").get().t;
  await upd(GROUP2, OTHER, "claude, count me", "group", uid++, "en");
  assert.equal(db.prepare("SELECT COALESCE(SUM(in_tok),0) AS t FROM usage WHERE provider = 'claude'").get().t - before, 120);
  globalThis.fetch = f;
});
await t("guard: one person calling too often is paused", async () => {
  env.ROUNDS_PER_USER_10MIN = "2"; aiCalls.length = 0;
  for (let i = 0; i < 4; i++) await upd(GROUP2, 4242, `claude, spam ${i}`, "group", uid++, "en");
  assert.equal(aiCalls.length, 2); assert.match(last(), /very often/);
  env.ROUNDS_PER_USER_10MIN = "100000";
});
await t("guard: AIs per round capped, transcript capped", async () => {
  env.MAX_AIS_PER_ROUND = "1"; aiCalls.length = 0;
  db.prepare("INSERT INTO messages (chat_id, who, text, source, ts) VALUES (?, 'x', ?, 'tg', ?)").run(String(GROUP2), "y".repeat(20000), Math.floor(Date.now() / 1000));
  await upd(GROUP2, OTHER, "everyone, short answers", "group", uid++, "en");
  assert.equal(aiCalls.length, 1); assert.ok(sent.some((x) => /Only 1 AIs answer per round/.test(x.text)));
  assert.ok(aiCalls[0][1].messages[0].content.length < 14000, "transcript capped");
  assert.ok(aiCalls[0][1].max_tokens <= 800, "answer length capped");
  env.MAX_AIS_PER_ROUND = "10";
});
await t("leader mode: plan → parts → conclusion with 3+ AIs", async () => {
  env.OPENAI_API_KEY = "o"; aiCalls.length = 0;
  await upd(GROUP2, OTHER, "everyone, plan a launch", "group", uid++, "en");
  assert.deepEqual(aiCalls.map((x) => x[0]), ["claude", "gemini", "gpt", "claude"]);
  assert.match(aiCalls[0][1].system, /You lead this round\. Split/); assert.match(aiCalls[0][1].system, /Gemini, GPT/);
  assert.match(aiCalls[1][1].systemInstruction.parts[0].text, /Answer only the part assigned/);
  assert.match(aiCalls[3][1].system, /Combine the answers/);
  assert.ok(sent.some((x) => /🤖 Claude · plan/.test(x.text)) && sent.some((x) => /🤖 Claude · conclusion/.test(x.text)));
  env.LEADER = "off"; aiCalls.length = 0;
  await upd(GROUP2, OTHER, "everyone, again", "group", uid++, "en");
  assert.deepEqual(aiCalls.map((x) => x[0]), ["claude", "gemini", "gpt"]);
  delete env.LEADER; delete env.OPENAI_API_KEY;
});
await t("nothing calls an AI without a person: agents, scheduled jobs, setup", async () => {
  aiCalls.length = 0;
  await worker.scheduled({}, env);
  await call("/setup", { headers: { "x-admin-key": "adminkey12345" } });
  assert.equal(aiCalls.length, 0);
});

// ---- v0.6: Discord ----
const { privateKey: dPriv, publicKey: dPub } = generateKeyPairSync("ed25519");
const dPubHex = dPub.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
env.DISCORD_PUBLIC_KEY = dPubHex; env.DISCORD_APP_ID = "123456789"; env.DISCORD_BOT_TOKEN = "dtok";
const dsend = (obj, opts = {}) => {
  const body = JSON.stringify(obj); const ts = String(opts.ts || Math.floor(Date.now() / 1000));
  const sig = (opts.badSig ? edSign(null, Buffer.from("x"), dPriv) : edSign(null, Buffer.from(ts + body), dPriv)).toString("hex");
  return call("/discord", { method: "POST", headers: { "x-signature-ed25519": sig, "x-signature-timestamp": ts, "content-type": "application/json" }, body });
};
const DUSER = { id: "555", username: "alex", global_name: "Alex" };
await t("discord: bad signature or old timestamp rejected; ping answered", async () => {
  assert.equal((await dsend({ type: 1 }, { badSig: true })).status, 401);
  assert.equal((await dsend({ type: 1 }, { ts: Math.floor(Date.now() / 1000) - 3600 })).status, 401);
  assert.deepEqual(await (await dsend({ type: 1 })).json(), { type: 1 });
});
let dcClaim;
await t("discord: activation registers commands, claim + bind (owner only)", async () => {
  const r = await (await adm2("/admin/platform", { pf: "dc" })).json();
  assert.equal(r.ok, true); assert.match(r.interactions_url, /\/discord$/); assert.match(r.invite_url, /permissions=68608/);
  const put = discordCalls.find((c) => c[0] === "PUT" && c[1] === "/applications/123456789/commands");
  assert.ok(put && put[2].length === 2 && put[2][0].options[1].choices.some((c) => c.value === "everyone"));
  dcClaim = r.claim.split("value:")[1];
  const cmd = (action, value, user = DUSER) => dsend({ type: 2, channel_id: "c1", guild_id: "g1", locale: "en-US", member: { user }, channel: { name: "general" }, data: { name: "hanbang", options: [{ name: "action", value: action }, ...(value ? [{ name: "value", value }] : [])] } });
  assert.match((await (await cmd("bind")).json()).data.content, /Only the owner/);
  assert.match((await (await cmd("claim", "wrong")).json()).data.content, /not right/);
  const ok = await (await cmd("claim", dcClaim)).json(); assert.equal(ok.data.flags, 64); assert.match(ok.data.content, /owner/i);
  assert.match((await (await cmd("bind")).json()).data.content, /connected/);
});
await t("discord: /ask posts the question, AIs answer in the channel, no @mentions", async () => {
  aiCalls.length = 0; discordCalls.length = 0;
  const r = await (await dsend({ type: 2, channel_id: "c1", guild_id: "g1", member: { user: DUSER }, data: { name: "ask", options: [{ name: "text", value: "@everyone what is 2+2?" }, { name: "to", value: "claude" }] } })).json();
  assert.equal(r.type, 4); assert.match(r.data.content, /\*\*Alex\*\*: @everyone/); assert.deepEqual(r.data.allowed_mentions, { parse: [] });
  assert.deepEqual(aiCalls.map((x) => x[0]), ["claude"]);
  const post = discordCalls.find((c) => c[0] === "POST" && c[1] === "/channels/c1/messages");
  assert.match(post[2].content, /^\*\*Claude\*\*\n/); assert.deepEqual(post[2].allowed_mentions, { parse: [] });
  assert.ok(discordCalls.some((c) => c[1] === "/channels/c1/typing"));
});
await t("discord: unbound channel refuses /ask", async () => {
  const r = await (await dsend({ type: 2, channel_id: "zzz", guild_id: "g1", member: { user: DUSER }, data: { name: "ask", options: [{ name: "text", value: "hi" }] } })).json();
  assert.match(r.data.content, /Connect this group|\/bind/); assert.equal(r.data.flags, 64);
});
await t("discord: approval buttons, owner only", async () => {
  const k = await (await adm2("/admin/agent", { chat_id: "dc:c1", name: "Jarvis", role: "write" })).json();
  const key = k.link.split("/a/")[1];
  const ap = await (await post(`/a/${key}/approval`, { action: "delete 3 files" })).json();
  const msg = discordCalls.filter((c) => c[1] === "/channels/c1/messages").pop();
  assert.equal(msg[2].components[0].components[0].custom_id, `apv:${ap.id}:y`);
  const press = (user) => dsend({ type: 3, channel_id: "c1", guild_id: "g1", member: { user }, data: { custom_id: `apv:${ap.id}:y` } });
  assert.match((await (await press({ id: "999", username: "mallory" })).json()).data.content, /Only the owner/);
  const r = await (await press(DUSER)).json(); assert.equal(r.type, 7); assert.match(r.data.content, /Approved/);
  assert.equal((await (await call(`/a/${key}/approval?id=${ap.id}`)).json()).status, "approved");
});

// ---- v0.6: LINE ----
env.LINE_CHANNEL_SECRET = "lsecret"; env.LINE_CHANNEL_TOKEN = "ltok";
let lev = 0;
const lsend = (events, opts = {}) => {
  const body = JSON.stringify({ events });
  const sig = createHmac("sha256", opts.badSecret ? "nope" : "lsecret").update(body).digest("base64");
  return call("/line", { method: "POST", headers: { "x-line-signature": sig, "content-type": "application/json" }, body });
};
const lmsg = (text, src, extra = {}) => ({ type: "message", webhookEventId: `ev${++lev}`, replyToken: `rt${lev}`, timestamp: Date.now(), source: src, message: { type: "text", text }, ...extra });
const LG = { type: "group", groupId: "G1", userId: "U1" }, LDM = { type: "user", userId: "U1" }, LOTHER = { type: "group", groupId: "G1", userId: "U2" };
const replies = () => lineCalls.filter((c) => c[1] === "/message/reply");
await t("line: bad signature rejected", async () => { assert.equal((await lsend([], { badSecret: true })).status, 401); });
await t("line: activation sets webhook and gives a claim code; claim only in 1:1", async () => {
  const r = await (await adm2("/admin/platform", { pf: "ln" })).json();
  assert.equal(r.ok, true); assert.ok(lineCalls.some((c) => c[0] === "PUT" && c[1] === "/channel/webhook/endpoint" && /\/line$/.test(c[2].endpoint)));
  const code = r.claim.split(" ")[1];
  await lsend([lmsg(`/claim ${code}`, LG)]); assert.match(replies().pop()[2].messages[0].text, /1:1|1対1/);
  await lsend([lmsg(`/claim ${code}`, LDM)]); assert.match(replies().pop()[2].messages[0].text, /オーナー|owner/i);
});
await t("line: bind in group (Japanese by default), others can't bind", async () => {
  await lsend([lmsg("/bind", LOTHER)]); assert.match(replies().pop()[2].messages[0].text, /オーナーだけ/);
  await lsend([lmsg("/bind", LG)]); assert.match(replies().pop()[2].messages[0].text, /接続しました/);
});
await t("line: normal chat ignored; called AIs answer in ONE free reply with sender names", async () => {
  aiCalls.length = 0; const n = replies().length;
  await lsend([lmsg("今日はいい天気", LOTHER)]); assert.equal(aiCalls.length, 0); assert.equal(replies().length, n);
  await lsend([lmsg("claude、gemini、こんにちは", LOTHER)]);
  assert.deepEqual(aiCalls.map((x) => x[0]), ["claude", "gemini"]);
  const r = replies().slice(n); assert.equal(r.length, 1, "one reply call");
  assert.deepEqual(r[0][2].messages.map((m) => m.sender.name), ["Claude", "Gemini"]);
  assert.ok(!lineCalls.some((c) => c[1] === "/message/push"), "no paid push");
});
await t("line: 'everyone' round limited to 2 AIs so it fits the free reply", async () => {
  env.OPENAI_API_KEY = "o"; aiCalls.length = 0; const n = replies().length;
  await lsend([lmsg("みんな、意見ちょうだい", LOTHER)]);
  assert.equal(aiCalls.length, 2); const r = replies().slice(n); assert.equal(r.length, 1);
  assert.match(r[0][2].messages[0].text, /最大2つ/);
  delete env.OPENAI_API_KEY;
});
await t("line: redelivered event handled once", async () => {
  aiCalls.length = 0; const ev = lmsg("claude, hi", LOTHER);
  await lsend([ev]); await lsend([ev]); assert.equal(aiCalls.length, 1);
});
await t("line: reply window used up → remaining AIs skipped (no API cost, no push), told in the same reply", async () => {
  aiCalls.length = 0; const n = replies().length;
  const old = lmsg("みんな、意見ちょうだい", LOTHER); old.timestamp = Date.now() - 40000; // 40 s late
  await lsend([old]);
  assert.equal(aiCalls.length, 0, "no AI started after the window");
  const r = replies().slice(n); assert.equal(r.length, 1); assert.match(r[0][2].messages.pop().text, /無料の返信時間が過ぎた/);
  assert.ok(!lineCalls.some((c) => c[1] === "/message/push"));
});
await t("line: agent approval goes to the setup page (no paid push), owner approves there", async () => {
  const k = await (await adm2("/admin/agent", { chat_id: "ln:G1", name: "Pickle", role: "write" })).json();
  const key = k.link.split("/a/")[1];
  const ap = await (await post(`/a/${key}/approval`, { action: "book a table" })).json();
  assert.ok(!lineCalls.some((c) => c[1] === "/message/push"));
  const st = await (await adm2("/admin/state", {})).json();
  assert.ok(st.approvals.some((a) => a.id === ap.id));
  await adm2("/admin/approval", { id: ap.id, status: "approved" });
  assert.equal((await (await call(`/a/${key}/approval?id=${ap.id}`)).json()).status, "approved");
});

// ---- v0.6: attack tests ----
await t("attack: script in a Discord channel name never runs on the setup page", async () => {
  const evil = '<img src=x onerror=alert(1)>';
  await dsend({ type: 2, channel_id: "c9", guild_id: "g1", member: { user: DUSER }, channel: { name: evil }, data: { name: "hanbang", options: [{ name: "action", value: "bind" }] } });
  const h = await (await call("/admin", { headers: { cookie: cookie2 } })).text();
  assert.ok(!h.includes("<img src=x"), "raw tag must not appear in the page");
  assert.ok(h.includes("\\u003cimg src=x"), "it is only inside escaped JSON data");
});
await t("attack: non-owner pressing a LINE approve button is refused", async () => {
  const k = await (await adm2("/admin/agent", { chat_id: "ln:G1", name: "Mallory", role: "write" })).json();
  const ap = await (await post(`/a/${k.link.split("/a/")[1]}/approval`, { action: "wire money" })).json();
  await lsend([{ type: "postback", webhookEventId: `ev${++lev}`, replyToken: `rt${lev}`, timestamp: Date.now(), source: LOTHER, postback: { data: `apv:${ap.id}:y` } }]);
  assert.match(replies().pop()[2].messages[0].text, /オーナーだけ/);
  assert.equal((await (await call(`/a/${k.link.split("/a/")[1]}/approval?id=${ap.id}`)).json()).status, "pending");
});
await t("attack: internal endpoint, setup and admin refuse forged requests", async () => {
  assert.equal((await call("/internal/run", { method: "POST", headers: { "x-internal": "x".repeat(40) }, body: JSON.stringify({ chatId: String(GROUP2), steps: [{ id: "claude" }] }) })).status, 403);
  assert.equal((await call("/setup", { headers: { "x-admin-key": "guess" } })).status, 403);
  assert.equal((await call("/admin/state", { method: "POST", headers: { origin: O, cookie: "air_s=forged", "x-csrf": "x" }, body: "{}" })).status, 401);
  assert.equal((await call("/a/" + "A".repeat(43) + "/msgs")).status, 401);
});
await t("attack: an agent cannot make AIs talk (no paid calls from agent posts)", async () => {
  const k = await (await adm2("/admin/agent", { chat_id: String(GROUP2), name: "Bot2", role: "write" })).json();
  aiCalls.length = 0;
  await post(`/a/${k.link.split("/a/")[1]}/send`, { text: "everyone, write 10 essays" });
  await call(`/a/${k.link.split("/a/")[1]}/send?text=${encodeURIComponent("claude, go")}`);
  assert.equal(aiCalls.length, 0);
});

// ---- v0.6: setup page ----
await t("setup page: Japanese, chat apps, guard, usage; guard values validated", async () => {
  await adm2("/admin/lang", { lang: "ja" });
  const h = await (await call("/admin", { headers: { cookie: cookie2 } })).text();
  for (const w of ["チャットアプリをつなぐ", "料金の安全装置", "Discord", "LINE", "Interactions Endpoint URL"]) assert.ok(h.includes(w), "missing " + w);
  assert.equal((await (await adm2("/admin/save", { DAILY_AI_CALLS: "lots" })).json()).error, "bad_value");
  const r = await (await adm2("/admin/save", { DAILY_AI_CALLS: "50", LEADER: "off" })).json();
  assert.equal(r.state.fields.DAILY_AI_CALLS.value, "50"); assert.ok(Array.isArray(r.state.usage));
  await adm2("/admin/save", { DAILY_AI_CALLS: "100000", LEADER: "on" });
});
await t("setup page: agent link shown once, revocable; bad names refused", async () => {
  assert.equal((await (await adm2("/admin/agent", { chat_id: "dc:c1", name: "<x>" })).json()).error, "bad_name");
  assert.equal((await (await adm2("/admin/agent", { chat_id: "nope", name: "A" })).json()).error, "no_group");
  const r = await (await adm2("/admin/agent", { chat_id: "dc:c1", name: "Temp", role: "read" })).json();
  const key = r.link.split("/a/")[1];
  assert.equal((await call(`/a/${key}/msgs`)).status, 200);
  await adm2("/admin/agent_revoke", { chat_id: "dc:c1", name: "Temp" });
  assert.equal((await call(`/a/${key}/msgs`)).status, 401);
});
await t("install without Telegram: /setup still gives a setup link", async () => {
  const tok = env.TG_TOKEN; delete env.TG_TOKEN;
  const r = await (await call("/setup", { headers: { "x-admin-key": "adminkey12345" } })).json();
  assert.equal(r.telegram, "off"); assert.match(r.settings_link, /\/admin\/login\/[\w-]{20,}$/);
  env.TG_TOKEN = tok;
});

// ---- limits + misc ----
await t("hourly AI budget", async () => {
  env.MAX_AI_REPLIES_PER_HOUR = "1"; aiCalls.length = 0;
  await upd(GROUP, OTHER, "클로드 또"); assert.equal(aiCalls.length, 0); assert.match(last(), /한도/);
  env.MAX_AI_REPLIES_PER_HOUR = "60";
});
await t("AI error reported, not crash", async () => {
  const f = globalThis.fetch;
  globalThis.fetch = async (u, o) => u.startsWith("https://api.anthropic.com/") ? new Response(JSON.stringify({ error: { message: "model not found" } }), { status: 404 }) : f(u, o);
  await upd(GROUP, OTHER, "클로드?"); assert.match(last(), /실패했어요: HTTP 404: model not found/);
  globalThis.fetch = f;
});
await t("long answer split under 4096", async () => {
  const parts = mod._test.chunk(("가".repeat(100) + "\n").repeat(100), 4000);
  assert.ok(parts.length >= 3 && parts.every((p) => p.length <= 4000));
});
await t("supergroup migration keeps binding", async () => {
  await call("/tg", { method: "POST", headers: H, body: JSON.stringify({ update_id: uid++, message: { message_id: 1, chat: { id: -700, type: "group" }, migrate_to_chat_id: -100700 } }) });
  aiCalls.length = 0; await upd(-100700, OTHER, "claude hi", "supergroup"); assert.equal(aiCalls.length, 1);
});
await t("scheduled cleanup runs", async () => { await worker.scheduled({}, env); });
await t("/unbind stops AIs", async () => {
  await upd(GROUP, OWNER, "/unbind"); aiCalls.length = 0; await upd(GROUP, OTHER, "클로드 있어?"); assert.equal(aiCalls.length, 0);
});
// ---- v0.7: no file editing, one-tap owner, auto group connect, model self-repair ----
const getS = (k) => (db.prepare("SELECT v FROM settings WHERE k = ?").get(k) || {}).v;
const mcm = (chatId, fromId, oldS, newS) => call("/tg", { method: "POST", headers: H, body: JSON.stringify({ update_id: uid++,
  my_chat_member: { chat: { id: chatId, type: "group", title: "새 방" }, from: { id: fromId, first_name: "x", language_code: "ko" },
    old_chat_member: { status: oldS }, new_chat_member: { status: newS } } }) });
let pageClaimUrl;
await t("Telegram from the setup page: token saved encrypted, webhook + one-tap owner link", async () => {
  db.prepare("DELETE FROM settings WHERE k = 'owner_id'").run();
  tgCalls.length = 0;
  const sv = await (await adm2("/admin/save", { TG_TOKEN: "123:pagetok" })).json(); assert.equal(sv.ok, true);
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT ct FROM secrets WHERE k = 'TG_TOKEN'").get()), /pagetok/);
  const r = await (await adm2("/admin/platform", { pf: "tg" })).json();
  assert.equal(r.ok, true); assert.equal(r.bot, "@test_room_bot");
  assert.match(r.claim_url, /^https:\/\/t\.me\/test_room_bot\?start=claim_[A-Za-z0-9_-]+$/);
  assert.match(r.group_url, /startgroup=hanbang$/);
  const wh = tgCalls.find((c) => c[0] === "setWebhook");
  assert.equal(wh[2], "123:pagetok"); assert.equal(wh[1].secret_token, "hooksecret"); assert.ok(wh[1].allowed_updates.includes("my_chat_member"));
  assert.ok(tgCalls.some((c) => c[0] === "setMyCommands"));
  pageClaimUrl = r.claim_url;
});
await t("wrong bot token on the page gives a clear error", async () => {
  const f = globalThis.fetch;
  globalThis.fetch = async (u, o) => u.includes("/botbadtok/getMe") ? new Response(JSON.stringify({ ok: false }), { status: 401 }) : f(u, o);
  await adm2("/admin/save", { TG_TOKEN: "badtok" });
  const r = await (await adm2("/admin/platform", { pf: "tg" })).json();
  assert.equal(r.ok, false); assert.match(r.error, /rejected the token/);
  globalThis.fetch = f;
  await adm2("/admin/save", { TG_TOKEN: "123:pagetok" });
});
await t("/start claim_<code> (one tap) makes the owner; wrong or reused code does not", async () => {
  const r = await (await adm2("/admin/platform", { pf: "tg" })).json();
  const code = r.claim_url.split("start=")[1];
  await upd(OTHER, OTHER, "/start claim_wrong", "private"); assert.equal(getS("owner_id"), undefined);
  await upd(OWNER, OWNER, "/start " + code, "private");
  assert.equal(getS("owner_id"), String(OWNER)); assert.match(last(), /startgroup=hanbang/);
  await upd(OTHER, OTHER, "/start " + code, "private"); assert.equal(getS("owner_id"), String(OWNER));
});
await t("owner adds the bot to a group → connected without /bind; stranger adding it → stays closed", async () => {
  await mcm(-900, OWNER, "left", "member");
  assert.ok(db.prepare("SELECT chat_id FROM chats WHERE chat_id = '-900'").get()); assert.match(last(), /연결했어요/);
  await mcm(-901, OTHER, "left", "member");
  assert.equal(db.prepare("SELECT chat_id FROM chats WHERE chat_id = '-901'").get(), undefined); assert.match(last(), /아직 연결되지 않았어요/);
  aiCalls.length = 0; await upd(-901, OTHER, "클로드 안녕"); assert.equal(aiCalls.length, 0);
  aiCalls.length = 0; await upd(-900, OWNER, "클로드 안녕"); assert.equal(aiCalls.length, 1);
});
await t("bot can't read group messages → the join message says how to fix it", async () => {
  await mcm(-902, OWNER, "left", "member"); assert.match(last(), /setprivacy/);
});
await t("/start from a startgroup link stays quiet in the group", async () => {
  const n = sent.length; await upd(-900, OWNER, "/start@test_room_bot hanbang"); assert.equal(sent.length, n);
});
await t("renamed model: switches once to a model the key can use and remembers it", async () => {
  const f = globalThis.fetch; let tries = 0;
  globalThis.fetch = async (u, o) => {
    if (u === "https://api.anthropic.com/v1/messages") { tries++; const b = JSON.parse(o.body);
      if (b.model !== "claude-sonnet-x") return new Response(JSON.stringify({ error: { type: "not_found_error", message: `model: ${b.model}` } }), { status: 404 }); }
    return f(u, o);
  };
  db.prepare("DELETE FROM settings WHERE k = 'cfg:CLAUDE_MODEL'").run();
  await upd(-900, OWNER, "클로드 안녕");
  assert.equal(tries, 2); assert.equal(getS("cfg:CLAUDE_MODEL"), "claude-sonnet-x"); assert.match(last(), /클로드 답변/);
  globalThis.fetch = f;
});
await t("saving an AI key replaces a default model the key cannot use", async () => {
  db.prepare("DELETE FROM settings WHERE k = 'cfg:CLAUDE_MODEL'").run();
  await adm2("/admin/save", { ANTHROPIC_API_KEY: "sk-ant-new" });
  assert.equal(getS("cfg:CLAUDE_MODEL"), "claude-sonnet-x");
});
await t("webhook secret works without TG_WEBHOOK_SECRET in the settings file", async () => {
  const keep = env.TG_WEBHOOK_SECRET; delete env.TG_WEBHOOK_SECRET;
  const derived = settingsMod._test ? null : null;
  assert.equal((await call("/tg", { method: "POST", headers: { ...H, "x-telegram-bot-api-secret-token": "hooksecret" }, body: "{}" })).status, 403);
  const r = await (await adm2("/admin/platform", { pf: "tg" })).json(); assert.equal(r.ok, true);
  const sec = tgCalls.filter((c) => c[0] === "setWebhook").pop()[1].secret_token;
  assert.match(sec, /^[0-9a-f]{48}$/);
  assert.equal((await call("/tg", { method: "POST", headers: { ...H, "x-telegram-bot-api-secret-token": sec }, body: JSON.stringify({ update_id: uid++ }) })).status, 200);
  env.TG_WEBHOOK_SECRET = keep;
});
// ---- v0.7: one-click (Deploy button) install ----
await t("tables are created on first request (no migration step) and match schema.sql", async () => {
  const core = await import(root + "/template/src/core.js");
  const fresh = new DatabaseSync(":memory:");
  const FD1 = { prepare(q) { let a = []; const st = { bind(...x) { a = x; return st; }, async first() { return fresh.prepare(q).get(...a) ?? null; }, async all() { return { results: fresh.prepare(q).all(...a) }; }, async run() { fresh.prepare(q).run(...a); return { meta: {} }; } }; return st; }, async batch(l) { return Promise.all(l.map((s) => s.run())); } };
  await core.ensureSchema({ DB: FD1 }, true);
  const want = [...fs.readFileSync(root + "/template/schema.sql", "utf8").matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]).sort();
  const got = fresh.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name).sort();
  assert.deepEqual(got, want);
});
await t("opening the worker address goes to the chat room", async () => {
  const r = await call("/"); assert.equal(r.status, 302); assert.match(r.headers.get("location"), /\/admin\/room$/);
});
await t("setup page sign-in with the password chosen at deploy; wrong ones are limited", async () => {
  const page = await call("/admin", { headers: { "accept-language": "ko-KR" } });
  assert.equal(page.status, 401); const h = await page.text();
  assert.match(h, /설정 비밀번호/); assert.match(page.headers.get("content-security-policy"), /form-action 'self'/);
  const form = (pw, origin = O) => call("/admin/password", { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ pw, lang: "ko" }) });
  assert.equal((await form("adminkey12345", "https://evil.example")).status, 403);
  const bad = await form("nope"); assert.equal(bad.status, 401); assert.match(await bad.text(), /틀렸어요/);
  const ok = await form("adminkey12345"); assert.equal(ok.status, 303);
  const ck = ok.headers.get("set-cookie"); assert.match(ck, /HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await call("/admin", { headers: { cookie: ck.split(";")[0] } })).status, 200);
  for (let i = 0; i < 10; i++) await form("nope" + i);
  assert.equal((await form("adminkey12345")).status, 429);
  db.prepare("DELETE FROM audit WHERE action = 'login_fail'").run();
});
await t("short setup password → password sign-in stays off", async () => {
  const keep = env.ADMIN_KEY; env.ADMIN_KEY = "short";
  const h = await (await call("/admin", { headers: { "accept-language": "en" } })).text(); assert.match(h, /too short/); assert.match(h, /→ ai-room →/); assert.doesNotMatch(h, /<form/);
  const r = await call("/admin/password", { method: "POST", headers: { origin: O, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ pw: "short" }) });
  assert.equal(r.status, 401); env.ADMIN_KEY = keep;
});
await t("no password set yet → the page says exactly where to set it", async () => {
  const keep = env.ADMIN_KEY; delete env.ADMIN_KEY;
  const h = await (await call("/admin", { headers: { "accept-language": "en" } })).text(); assert.match(h, /ADMIN_KEY/); assert.match(h, /Variables and Secrets/);
  env.ADMIN_KEY = keep;
});
await t("without a SELF binding, AI turns chain through ctx.exports (one invocation per AI)", async () => {
  const keep = env.SELF; delete env.SELF; let loops = 0;
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p), exports: { default: { fetch: async (req, init) => { loops++; const r = await worker.fetch(req instanceof Request ? req : new Request(req, init), env, ctx); return r; } } } };
  aiCalls.length = 0;
  const body = JSON.stringify({ update_id: uid++, message: { message_id: 1, chat: { id: -900, type: "group", title: "x" }, from: { id: OWNER, first_name: "주인", language_code: "ko" }, text: "클로드, 제미나이, 다들 생각?" } });
  settingsMod.invalidateConfig();
  await worker.fetch(new Request(O + "/tg", { method: "POST", headers: H, body }), env, ctx);
  for (let i = 0; i < 20 && waits.length; i++) await Promise.all(waits.splice(0));
  assert.ok(loops >= 1, "loopback used"); assert.ok(aiCalls.length >= 2);
  if (keep) env.SELF = keep;
});
// ---- v0.8: web chat room (phones: add to home screen) ----
let ownerCk, ownerCsrf;
await t("web room: owner signs in with the password and lands in the room", async () => {
  const r = await call("/admin/password", { method: "POST", headers: { origin: O, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ pw: "adminkey12345", lang: "ko", next: "/admin/room" }) });
  assert.equal(r.status, 303); assert.equal(r.headers.get("location"), "/admin/room");
  ownerCk = r.headers.get("set-cookie").split(";")[0];
  const h = await (await call("/admin/room", { headers: { cookie: ownerCk } })).text();
  assert.match(h, /한방 채팅방/); assert.match(h, /rel="manifest"/); assert.match(h, /apple-mobile-web-app-capable/);
  ownerCsrf = h.match(/"csrf":"([0-9a-f]+)"/)[1];
});
const roomPost = (path, b, ck = ownerCk, cs = ownerCsrf) => call(path, { method: "POST", headers: { origin: O, "content-type": "application/json", cookie: ck, "x-csrf": cs }, body: JSON.stringify(b || {}) });
await t("web room: not signed in → sign-in page that returns to the room", async () => {
  const r = await call("/admin/room"); assert.equal(r.status, 401); assert.match(await r.text(), /name="next" value="\/admin\/room"/);
});
await t("web room: calling an AI by name answers in the room; plain chat calls nobody", async () => {
  aiCalls.length = 0;
  const a = await (await roomPost("/admin/room/send", { text: "hello room" })).json(); assert.deepEqual(a.called, []); assert.equal(aiCalls.length, 0);
  const b = await (await roomPost("/admin/room/send", { text: "claude, 안녕" })).json(); assert.deepEqual(b.called, ["Claude"]); assert.equal(aiCalls.length, 1);
  const m = await (await roomPost("/admin/room/msgs", { since: 0 })).json();
  const texts = m.msgs.map((x) => x.source + ":" + x.text);
  assert.ok(texts.includes("tg:claude, 안녕")); assert.ok(texts.some((x) => x.startsWith("ai:") && x.includes("클로드 답변")));
  const after = await (await roomPost("/admin/room/msgs", { since: m.msgs[m.msgs.length - 1].id })).json(); assert.equal(after.msgs.length, 0);
});
await t("web room: calling an AI that is off says so instead of staying silent", async () => {
  aiCalls.length = 0;
  const a = await (await roomPost("/admin/room/send", { text: "qwen, hi there" })).json(); assert.deepEqual(a.called, []); assert.equal(aiCalls.length, 0);
  const m = await (await roomPost("/admin/room/msgs", { since: 0 })).json();
  const last = m.msgs[m.msgs.length - 1]; assert.equal(last.source, "sys"); assert.match(last.text, /Qwen/);
  const b = await (await roomPost("/admin/room/send", { text: "just chatting, no ai" })).json(); assert.deepEqual(b.called, []);
  const m2 = await (await roomPost("/admin/room/msgs", { since: last.id })).json(); assert.equal(m2.msgs.length, 1);
});
await t("busy AI model (529/503): waits and retries instead of failing", async () => {
  aiCalls.length = 0; globalThis.__busy = 1;
  const b = await (await roomPost("/admin/room/send", { text: "claude, 다시" })).json(); assert.deepEqual(b.called, ["Claude"]);
  assert.equal(aiCalls.filter((c) => c[0] === "claude-busy").length, 1); assert.equal(aiCalls.filter((c) => c[0] === "claude").length, 1);
  const m = await (await roomPost("/admin/room/msgs", { since: 0 })).json();
  assert.ok(m.msgs.some((x) => x.source === "ai" && x.text.includes("클로드 답변")));
});
await t("web room: no CSRF token or other site → refused", async () => {
  assert.equal((await roomPost("/admin/room/send", { text: "x" }, ownerCk, "bad")).status, 403);
  assert.equal((await call("/admin/room/send", { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json", cookie: ownerCk, "x-csrf": ownerCsrf }, body: "{}" })).status, 403);
});
let invLink, guestCk, guestCsrf;
await t("web room: owner invites a person; the link works on their phone and in the home-screen app", async () => {
  const r = await (await roomPost("/admin/room/invite", { name: "Mina" })).json();
  invLink = r.link; assert.match(invLink, /\/admin\/join\/[\w-]{20,}$/);
  const tok = invLink.split("/").pop();
  const j = await call(new URL(invLink).pathname + new URL(invLink).search);
  assert.equal(j.status, 302); assert.match(j.headers.get("location"), /\/admin\/room\?t=/);
  guestCk = j.headers.get("set-cookie").split(";")[0];
  const h = await (await call("/admin/room?t=" + tok, { headers: { cookie: guestCk } })).text();
  assert.match(h, new RegExp("manifest.webmanifest\\?t=" + tok)); assert.doesNotMatch(h, /id="inv"/);
  guestCsrf = h.match(/"csrf":"([0-9a-f]+)"/)[1];
  const man = await (await call("/admin/room/manifest.webmanifest?t=" + tok)).json();
  assert.equal(man.display, "standalone"); assert.equal(man.start_url, "/admin/join/" + tok);
  const j2 = await call(new URL(invLink).pathname + new URL(invLink).search); assert.equal(j2.status, 302, "reusable for the home-screen app");
});
await t("web room: guest chats under their name, cannot invite", async () => {
  aiCalls.length = 0;
  await roomPost("/admin/room/send", { text: "gemini, 반가워요" }, guestCk, guestCsrf);
  assert.equal(aiCalls.length, 1);
  const m = await (await roomPost("/admin/room/msgs", { since: 0 }, guestCk, guestCsrf)).json();
  assert.ok(m.msgs.some((x) => x.who === "Mina" && x.text === "gemini, 반가워요"));
  assert.equal((await roomPost("/admin/room/invite", { name: "x" }, guestCk, guestCsrf)).status, 403);
});
await t("web room: owner revokes → link and devices stop working", async () => {
  await roomPost("/admin/room/revoke", { name: "Mina" });
  assert.equal((await call("/admin/room", { headers: { cookie: guestCk } })).status, 401);
  assert.equal((await call(new URL(invLink).pathname + new URL(invLink).search)).status, 403);
});
await t("web room: spending guards apply (daily limit)", async () => {
  const keep = getS("cfg:DAILY_AI_CALLS");
  db.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('cfg:DAILY_AI_CALLS', '1')").run(); aiCalls.length = 0;
  await roomPost("/admin/room/send", { text: "claude, 또" });
  assert.equal(aiCalls.length, 0);
  if (keep === undefined) db.prepare("DELETE FROM settings WHERE k = 'cfg:DAILY_AI_CALLS'").run(); else db.prepare("UPDATE settings SET v = ? WHERE k = 'cfg:DAILY_AI_CALLS'").run(keep);
});
// ---- v0.8: save AI answers to the owner's Notion ----
await t("\"노션에 저장\" (owner) saves the latest AI answers as a Notion page; others cannot", async () => {
  const keepN = env.NOTION_TOKEN; env.NOTION_TOKEN = "ntn_test"; dataCalls.length = 0;
  await upd(-900, OWNER, "클로드, 이번 주 할 일 정리해 줘");
  await upd(-900, OTHER, "노션에 저장"); assert.match(last(), /주인만/);
  await upd(-900, OWNER, "노션에 저장");
  const pg = dataCalls.find((c) => c[0] === "notion" && c[1].endsWith("/v1/pages"));
  assert.ok(pg, "page created"); assert.equal(pg[2].parent.page_id, "p1");
  assert.match(JSON.stringify(pg[2].children), /Claude/); assert.match(JSON.stringify(pg[2].children), /이번 주 할 일/);
  assert.match(last(), /노션에 저장했어요/); assert.match(last(), /notion\.so\/newpage/);
  env.NOTION_TOKEN = keepN;
});
await t("save to notion without Notion connected says how to connect", async () => {
  const keepN = env.NOTION_TOKEN; delete env.NOTION_TOKEN;
  await upd(-900, OWNER, "save to notion"); assert.match(last(), /노션이 아직 연결되지|Notion is not connected/);
  env.NOTION_TOKEN = keepN;
});
await t("web room: owner can save to Notion too", async () => {
  const keepN = env.NOTION_TOKEN; env.NOTION_TOKEN = "ntn_test"; dataCalls.length = 0;
  await roomPost("/admin/room/send", { text: "claude, 회의 요약" });
  await roomPost("/admin/room/send", { text: "save to notion" });
  assert.ok(dataCalls.some((c) => c[1].endsWith("/v1/pages")));
  const m = await (await roomPost("/admin/room/msgs", { since: 0 })).json();
  assert.ok(m.msgs.some((x) => x.source === "sys" && /notion\.so\/newpage/.test(x.text)));
  env.NOTION_TOKEN = keepN;
});
// ---- anonymous install stats ----
await t("stats: one anonymous ping a day (id, version, country, apps); off switch works", async () => {
  db.prepare("DELETE FROM settings WHERE k IN ('stats_last', 'install_id')").run(); pings.length = 0;
  db.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('country', 'US')").run();
  await call("/admin/room", { headers: { cookie: ownerCk } });
  assert.equal(pings.length, 1);
  const pg = pings[0]; assert.match(pg.id, /^[A-Za-z0-9_-]{16,}$/); assert.equal(pg.v, mod.VERSION); assert.equal(pg.c, "US"); assert.ok(pg.apps.includes("wb"));
  assert.deepEqual(Object.keys(pg).sort(), ["apps", "c", "id", "v"]);
  await call("/admin/room", { headers: { cookie: ownerCk } }); await worker.scheduled({}, env);
  assert.equal(pings.length, 1, "at most once a day");
  db.prepare("DELETE FROM settings WHERE k = 'stats_last'").run();
  db.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('cfg:TELEMETRY', 'off')").run();
  await call("/admin/room", { headers: { cookie: ownerCk } }); await worker.scheduled({}, env);
  assert.equal(pings.length, 1, "off means no ping");
  db.prepare("DELETE FROM settings WHERE k = 'cfg:TELEMETRY'").run();
});
await t("Gemini 3 is asked to think low (fast chat answers)", async () => {
  const g = mod._test.geminiThinking;
  assert.equal(g("gemini-3.8-flash").thinkingConfig.thinkingLevel, "low");
  assert.equal(g("gemini-2.5-flash").thinkingConfig.thinkingBudget, 0);
  assert.deepEqual(g("gemini-2.5-pro"), {});
});
await t("AI refused for its location -> sent again from the US egress (Durable Object)", async () => {
  const c = await import(root + "/template/src/core.js");
  let viaUS = 0; const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, opt = {}) => (String(u).includes("generativelanguage") ? new Response(JSON.stringify({ error: { message: "User location is not supported for the API use." } }), { status: 400 }) : realFetch(u, opt));
  const env2 = { EGRESS: { idFromName: () => "us", get: (_id, o) => ({ fetch: async (_u, init) => { viaUS++; assert.equal(o.locationHint, "wnam"); const j = JSON.parse(init.body); return realFetch(j.url, { method: j.method, headers: j.headers, body: j.body }); } }) } };
  const plain = await c.aiFetch({}, "https://generativelanguage.googleapis.com/v1beta/models", {});
  assert.equal(plain.status, 400, "without the egress binding the error is shown as is");
  const r = await c.aiFetch(env2, "https://generativelanguage.googleapis.com/v1beta/models/x:generateContent", { method: "POST", headers: {}, body: "{}" });
  globalThis.fetch = realFetch;
  assert.equal(viaUS, 1); assert.equal(r.status, 200);
});
await t("Gemini default is the fast flash-lite model", async () => {
  const a = await import(root + "/template/src/ais.js");
  assert.equal(a.preferredModel("gemini", ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.8-flash-lite-tts", "gemini-3.1-flash-lite-preview", "gemini-flash-lite-latest"]), "gemini-3.5-flash-lite");
  assert.equal(a.preferredModel("gemini", ["gemini-2.5-flash", "gemini-2.5-pro"]), "gemini-2.5-flash");
});
await t("Slack: signed events only; owner claims in a DM, inviting the bot connects the channel, AIs answer under their own name", async () => {
  env.SLACK_BOT_TOKEN = "xoxb-test"; env.SLACK_SIGNING_SECRET = "sksecret"; settingsMod.invalidateConfig();
  const sign = async (b, ts = Math.floor(Date.now() / 1000)) => { const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("sksecret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`v0:${ts}:${b}`))); return { "x-slack-request-timestamp": String(ts), "x-slack-signature": "v0=" + [...mac].map((x) => x.toString(16).padStart(2, "0")).join(""), "content-type": "application/json" }; };
  const sk = async (obj) => { const b = JSON.stringify(obj); return call("/slack", { method: "POST", headers: await sign(b), body: b }); };
  let r = await call("/slack", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "url_verification", challenge: "abc" }) });
  assert.equal(await r.text(), "abc", "Slack's address check passes before the secret is saved");
  r = await call("/slack", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "event_callback", event_id: "X", event: { type: "message", channel: "C9", user: "U9", text: "claude, hi" } }) });
  assert.equal(r.status, 401, "unsigned events are refused");
  const a = await (await adm2("/admin/platform", { pf: "sk" })).json();
  assert.ok(a.ok && a.slack && /^claim \S+/.test(a.claim), JSON.stringify(a));
  await sk({ type: "event_callback", event_id: "E1", event: { type: "message", channel: "D1", channel_type: "im", user: "UOWN", text: a.claim } });
  assert.equal(db.prepare("SELECT v FROM settings WHERE k = 'owner_sk'").get().v, "UOWN");
  await sk({ type: "event_callback", event_id: "E2", event: { type: "member_joined_channel", channel: "C1", user: "UBOT", inviter: "UOWN" } });
  assert.ok(db.prepare("SELECT 1 AS x FROM chats WHERE chat_id = 'sk:C1'").get(), "owner's invite connects the channel");
  db.prepare("DELETE FROM usage").run(); db.prepare("DELETE FROM settings WHERE k LIKE 'cfg:DAILY_AI_CALLS' OR k LIKE 'cfg:ROUNDS_PER_USER_10MIN'").run(); settingsMod.invalidateConfig();
  slackCalls.length = 0; aiCalls.length = 0;
  await sk({ type: "event_callback", event_id: "E3", event: { type: "message", channel: "C1", channel_type: "channel", user: "UOWN", text: "claude, hi" } });
  assert.equal(aiCalls.length, 1);
  assert.ok(slackCalls.some((c) => c[0] === "chat.postMessage" && c[1].username === "Claude" && c[1].text.includes("클로드 답변")), "Claude answers under its own name");
  await sk({ type: "event_callback", event_id: "E3", event: { type: "message", channel: "C1", user: "UOWN", text: "claude, hi" } });
  assert.equal(aiCalls.length, 1, "a repeated delivery is ignored");
  await sk({ type: "event_callback", event_id: "E4", event: { type: "message", channel: "C2", user: "UOWN", text: "claude, hi" } });
  assert.equal(aiCalls.length, 1, "channels that were not connected stay closed");
  await sk({ type: "event_callback", event_id: "E5", event: { type: "message", channel: "C1", user: "UBOT", bot_id: "B1", text: "claude, loop?" } });
  assert.equal(aiCalls.length, 1, "the bot's own posts never call an AI");
  const bad = await (await adm2("/admin/test", { k: "SLACK_BOT_TOKEN", v: "xoxb-bad" })).json();
  assert.equal(bad.ok, false);
  delete env.SLACK_BOT_TOKEN; delete env.SLACK_SIGNING_SECRET; settingsMod.invalidateConfig();
});
await t("setup and room pages: their script parses (no broken buttons)", async () => {
  for (const [p, ck] of [["/admin", cookie2], ["/admin/room", cookie2]]) {
    const h = await (await call(p, { headers: { cookie: ck } })).text();
    for (const m of h.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(m[1]);
  }
});
await t("web room: an agent asks for approval, the owner approves in the room, the agent sees it", async () => {
  await roomPost("/admin/room/msgs", { since: 0 });
  const a = await (await adm2("/admin/agent", { name: "Codex", chat_id: "wb:main", role: "write" })).json();
  assert.ok(a.ok && a.key, JSON.stringify(a).slice(0, 200));
  const base = "/a/" + a.key;
  const ar = await (await call(base + "/approval", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "deploy to production" }) })).json();
  assert.equal(ar.status, "pending");
  const m = await (await roomPost("/admin/room/msgs", { since: 0 })).json();
  const note = m.msgs.find((x) => x.source === "sys" && x.text.includes("[approval:" + ar.id + "]"));
  assert.ok(note, "the request shows in the room with its buttons");
  const ok = await (await roomPost("/admin/room/approve", { id: ar.id, ok: true })).json();
  assert.equal(ok.status, "approved");
  const st = await (await call(base + "/approval?id=" + ar.id)).json();
  assert.equal(st.status, "approved");
  assert.equal((await roomPost("/admin/room/approve", { id: ar.id, ok: true })).status, 409, "a decision cannot be made twice");
});
await t("team with one AI: plan, research, review and conclusion by the same AI", async () => {
  const pr = mod._test.planRound;
  const one = [{ id: "gemini", label: "Gemini" }];
  const st = pr({}, one, true, "ko");
  assert.deepEqual(st.map((x) => [x.id, x.role, x.persona || ""]), [["gemini", "plan", ""], ["gemini", "part", "조사"], ["gemini", "part", "검토"], ["gemini", "conclude", ""]]);
  assert.deepEqual(pr({}, one, false, "ko").map((x) => x.role), ["answer"], "without 'team' one AI just answers");
  const two = [{ id: "claude", label: "Claude" }, { id: "gemini", label: "Gemini" }];
  assert.deepEqual(pr({}, two, true, "en").map((x) => [x.id, x.role, x.persona || ""]), [["claude", "plan", ""], ["gemini", "part", "Research"], ["claude", "part", "Review"], ["claude", "conclude", ""]]);
  assert.equal(pr({}, [...two, { id: "gpt", label: "GPT" }], true, "en")[1].role, "part", "3+ AIs keep the normal leader mode");
  assert.ok(mod._test.whoIsCalled(env, "팀, 신제품 이름 지어줘").length > 0);
});
await t("rooms: owner makes a room, invites one person (1:1), guests see only their room", async () => {
  const c = await (await roomPost("/admin/room/create", { title: "Plans" })).json();
  assert.ok(/^wb:[A-Za-z0-9_-]+$/.test(c.id));
  const list = await (await roomPost("/admin/room/rooms", {})).json();
  assert.ok(list.rooms.some((r) => r.id === c.id && r.title === "Plans") && list.rooms[0].id === "wb:main");
  await roomPost("/admin/room/send", { room: c.id, text: "only in plans" });
  const inPlans = await (await roomPost("/admin/room/msgs", { room: c.id, since: 0 })).json();
  assert.ok(inPlans.msgs.some((m) => m.text === "only in plans"));
  const inMain = await (await roomPost("/admin/room/msgs", { since: 0 })).json();
  assert.ok(!inMain.msgs.some((m) => m.text === "only in plans"), "rooms are separate");
  const inv = await (await roomPost("/admin/room/invite", { room: c.id, name: "Jo" })).json();
  const j = await call(new URL(inv.link).pathname);
  const ck = j.headers.get("set-cookie").split(";")[0];
  const h = await (await call("/admin/room", { headers: { cookie: ck } })).text();
  const cs = h.match(/"csrf":"([0-9a-f]+)"/)[1];
  assert.match(h, /Plans/);
  const gm = await (await roomPost("/admin/room/msgs", { room: "wb:main", since: 0 }, ck, cs)).json();
  assert.ok(gm.msgs.some((m) => m.text === "only in plans"), "a guest always gets their own room, whatever they ask for");
  assert.equal((await roomPost("/admin/room/create", { title: "x" }, ck, cs)).status, 403);
  const page = await (await call("/admin/room?r=" + encodeURIComponent(c.id), { headers: { cookie: ownerCk } })).text();
  assert.match(page, /"room":"wb:/);
  assert.match(page, /id="nr"/, "owner sees a + button to make a room");
  assert.doesNotMatch(h, /id="nr"/, "guests do not");
  globalThis.__plans = c.id;
});
await t("photos: shrunk image is stored, shown only to people in that room, caption can call an AI", async () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  aiCalls.length = 0;
  const r = await (await roomPost("/admin/room/photo", { data: png, caption: "claude, what is this?" })).json();
  assert.ok(r.id); assert.deepEqual(r.called, ["Claude"]);
  const img = await call("/admin/room/photo/" + r.id, { headers: { cookie: ownerCk } });
  assert.equal(img.status, 200); assert.equal(img.headers.get("content-type"), "image/png");
  assert.equal((await call("/admin/room/photo/" + r.id)).status, 401, "not signed in: no photo");
  const m = await (await roomPost("/admin/room/msgs", { since: 0 })).json();
  assert.ok(m.msgs.some((x) => x.text.startsWith("[photo:" + r.id + "]")));
  assert.equal((await roomPost("/admin/room/photo", { data: "data:text/html;base64,PGI+" })).status, 400, "only images");
  assert.equal((await roomPost("/admin/room/photo", { data: "data:image/png;base64," + "A".repeat(1_500_000) })).status, 413);
});
await t("search and download the chat", async () => {
  await roomPost("/admin/room/send", { text: "the budget is 300 dollars" });
  const s1 = await (await roomPost("/admin/room/search", { q: "budget" })).json();
  assert.ok(s1.msgs.some((m) => m.text.includes("300 dollars")));
  const s2 = await (await roomPost("/admin/room/search", { q: "%" })).json();
  assert.ok(s2.msgs.every((m) => m.text.includes("%")), "wildcards are searched as text");
  const ex = await call("/admin/room/export", { headers: { cookie: ownerCk } });
  assert.match(ex.headers.get("content-disposition"), /attachment/);
  assert.match(await ex.text(), /300 dollars/);
});
await t("new messages arrive by long polling (one request waits, returns as soon as something is new)", async () => {
  const lastId = (await (await roomPost("/admin/room/msgs", { since: 0 })).json()).msgs.slice(-1)[0].id;
  const t0 = Date.now();
  const waiting = roomPost("/admin/room/msgs", { since: lastId, wait: true });
  await new Promise((r) => setTimeout(r, 1200));
  await roomPost("/admin/room/send", { text: "ping for the long poll" });
  const got = await (await waiting).json();
  assert.ok(got.msgs.some((m) => m.text === "ping for the long poll")); assert.ok(Date.now() - t0 < 8000);
});
await t("push notifications: subscribe, others get a wake-up (no text through the push service), owner sees what to show", async () => {
  const page = await (await call("/admin/room", { headers: { cookie: ownerCk } })).text();
  assert.match(page, /"vapid":"[A-Za-z0-9_-]{80,}"/);
  const sw = await call("/admin/room/sw.js");
  assert.equal(sw.headers.get("service-worker-allowed"), "/admin/");
  assert.equal((await roomPost("/admin/room/push", { sub: { endpoint: "http://insecure" } })).status, 400);
  await roomPost("/admin/room/push", { sub: { endpoint: "https://push.example/owner1" } });
  await roomPost("/admin/room/push", { sub: { endpoint: "https://push.example/gone" } });
  db.prepare("DELETE FROM settings WHERE k = 'seen:Owner'").run();
  pushCalls.length = 0;
  const inv = await (await roomPost("/admin/room/invite", { name: "Pia" })).json();
  const gck = (await call(new URL(inv.link).pathname)).headers.get("set-cookie").split(";")[0];
  const gcs = (await (await call("/admin/room", { headers: { cookie: gck } })).text()).match(/"csrf":"([0-9a-f]+)"/)[1];
  db.prepare("DELETE FROM settings WHERE k = 'seen:Owner'").run();
  assert.equal((await roomPost("/admin/room/send", { text: "hello from the guest" }, gck, gcs)).status, 200);
  assert.equal(pushCalls.length, 2);
  assert.match(pushCalls[0][1].authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
  { // the push service checks this signature: verify it the same way (ES256, raw r||s, key = the page's public key)
    const [, jwt, k] = pushCalls[0][1].authorization.match(/^vapid t=([^,]+), k=(.+)$/);
    const [h, b, sig] = jwt.split(".");
    const pub = await crypto.subtle.importKey("raw", Buffer.from(k, "base64url"), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, Buffer.from(sig, "base64url"), new TextEncoder().encode(h + "." + b)), "VAPID signature verifies");
    const claims = JSON.parse(Buffer.from(b, "base64url"));
    assert.equal(claims.aud, "https://push.example"); assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400);
    assert.equal(JSON.parse(Buffer.from(h, "base64url")).alg, "ES256");
    assert.equal(pushCalls[0][1].ttl, "86400");
  }
  assert.ok(!db.prepare("SELECT 1 AS x FROM push_subs WHERE endpoint = 'https://push.example/gone'").get(), "dead subscriptions are removed");
  const latest = await (await call("/admin/room/push-latest", { headers: { cookie: ownerCk } })).json();
  assert.match(latest.body, /hello from the guest/);
  pushCalls.length = 0;
  await roomPost("/admin/room/send", { text: "owner writes" });
  assert.equal(pushCalls.length, 0, "no push to the person who wrote it");
});
await t("owner: one-time sign-in link for another device; deleting a room removes its messages", async () => {
  const d = await (await roomPost("/admin/room/device", {})).json();
  assert.match(d.link, /\/admin\/login\/[\w-]{20,}$/);
  assert.equal((await roomPost("/admin/room/delete", {})).status, 400, "the main room stays");
  const id = globalThis.__plans;
  assert.equal((await roomPost("/admin/room/delete", { room: id })).status, 200);
  assert.ok(!db.prepare("SELECT 1 AS x FROM messages WHERE chat_id = ?").get(id));
});
await t("long answers: 'in detail' / 'report' / '자세히' raise the length cap and drop the 'short' rule; a cut answer says so", async () => {
  const W = mod._test;
  assert.ok(W.wantsLong("claude, explain step by step how DNS works") && W.wantsLong("클로드, 보고서 작성해 줘") && W.wantsLong("詳しく教えて"));
  assert.ok(!W.wantsLong("claude, hi") && !W.wantsLong("gemini 안녕"));
  aiCalls.length = 0;
  await roomPost("/admin/room/send", { text: "claude, write a report on our Q3 plans in detail" });
  await new Promise((r) => setTimeout(r, 300));
  const c = aiCalls.find((x) => x[0] === "claude");
  assert.ok(c, "claude was called");
  assert.equal(c[1].max_tokens, 2400); assert.match(c[1].system, /full answer/); assert.doesNotMatch(c[1].system, /a few short lines/);
  aiCalls.length = 0; globalThis.__cut = true;
  await roomPost("/admin/room/send", { text: "claude, hi" });
  await new Promise((r) => setTimeout(r, 300));
  globalThis.__cut = false;
  const c2 = aiCalls.find((x) => x[0] === "claude"); assert.equal(c2[1].max_tokens, 800);
  const m = await (await roomPost("/admin/room/msgs", { since: 0 })).json();
  assert.ok(m.msgs.some((x) => x.source === "ai" && /continue|계속|続けて/.test(x.text)), "the cut answer tells how to get the rest");
});
await t("recovery code: shown once; after the setup password changes, it unlocks the saved keys again", async () => {
  let st = await (await adm2("/admin/state", {})).json();
  if (!st.recovery) st = (await (await adm2("/admin/recovery_new", {})).json()).state;
  const code = st.recovery;
  assert.match(code, /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/);
  st = (await (await adm2("/admin/recovery_saved", {})).json()).state;
  assert.equal(st.recovery, ""); assert.equal(st.locked, false);
  assert.ok(st.fields.ANTHROPIC_API_KEY.set);
  const keep = env.ADMIN_KEY; env.ADMIN_KEY = "a-brand-new-password";
  mod._test.invalidateConfig();
  st = await (await adm2("/admin/state", {})).json();
  assert.equal(st.locked, true, "keys locked after the password changed");
  assert.equal((await adm2("/admin/recover", { code: "AAAAA-BBBBB-CCCCC-DDDDD" })).status, 400);
  const ok = await (await adm2("/admin/recover", { code: code.toLowerCase().replace(/-/g, " ") })).json();
  assert.equal(ok.ok, true); assert.equal(ok.state.locked, false);
  const cfg = await mod._test.withConfig(env); assert.equal(cfg.ANTHROPIC_API_KEY, "sk-ant-new");
  env.ADMIN_KEY = keep; mod._test.invalidateConfig();
  assert.equal((await (await adm2("/admin/recover", { code })).json()).ok, true, "and back again");
  db.prepare("DELETE FROM audit WHERE action = 'recover_bad'").run();
});
await t("Bangi: free AI with no key (Workers AI); on by itself only when no other AI is on", async () => {
  const { activeAIs } = await import(new URL("../template/src/ais.js", import.meta.url));
  assert.equal(activeAIs({ AI: {} })[0].id, "free");
  assert.ok(!activeAIs({ AI: {}, ANTHROPIC_API_KEY: "x" }).some((a) => a.id === "free"));
  assert.equal(activeAIs({ AI: {}, ANTHROPIC_API_KEY: "x", FREE_ON: "1" })[0].id, "free");
  assert.ok(!activeAIs({ AI: {}, FREE_ON: "0" }).length);
  assert.ok(!activeAIs({}).some((a) => a.id === "free"), "no binding, no Bangi");
  const runs = [];
  env.AI = { run: async (m, inp) => { runs.push([m, inp]); if (m.includes("mistral")) throw new Error("5007: No such model"); return { choices: [{ message: { content: "방이예요, 안녕하세요!" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } }; } };
  await adm2("/admin/save", { FREE_ON: "1" }); mod._test.invalidateConfig();
  const before = (await (await roomPost("/admin/room/msgs", { since: 0 })).json()).msgs.slice(-1)[0].id;
  await roomPost("/admin/room/send", { text: "방이, 안녕" });
  await new Promise((r) => setTimeout(r, 300));
  const m = (await (await roomPost("/admin/room/msgs", { since: before })).json()).msgs;
  assert.ok(m.some((x) => x.source === "ai" && x.who.startsWith("Bangi") && x.text.includes("방이예요")), JSON.stringify(m));
  assert.equal(runs[0][0], "@cf/mistralai/mistral-small-3.1-24b-instruct"); assert.ok(runs.length >= 2, "falls back to the next model");
  env.AI = { run: async () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); } };
  await roomPost("/admin/room/send", { text: "bangi, again" });
  await new Promise((r) => setTimeout(r, 300));
  const m2 = (await (await roomPost("/admin/room/msgs", { since: before })).json()).msgs;
  assert.ok(m2.some((x) => /free allowance|무료 사용량/.test(x.text)), "a clear message when the free allowance is used up");
  await adm2("/admin/save", { FREE_ON: "auto" }); delete env.AI; mod._test.invalidateConfig();
});
await t("passkeys: owner adds one in the room, then signs in with it (no password); a wrong signature is refused", async () => {
  const E = new TextEncoder(), b64u = (u) => Buffer.from(u).toString("base64url");
  const enc = (v) => { // tiny CBOR encoder for the fake authenticator
    const head = (mt, n) => n < 24 ? [mt << 5 | n] : n < 256 ? [mt << 5 | 24, n] : [mt << 5 | 25, n >> 8, n & 255];
    if (typeof v === "number") return Uint8Array.from(v >= 0 ? head(0, v) : head(1, -1 - v));
    if (typeof v === "string") { const b = E.encode(v); return Uint8Array.from([...head(3, b.length), ...b]); }
    if (v instanceof Uint8Array) return Uint8Array.from([...head(2, v.length), ...v]);
    if (v instanceof Map) { const parts = [Uint8Array.from(head(5, v.size))]; for (const [k, x] of v) parts.push(enc(k), enc(x)); return Uint8Array.from(parts.flatMap((u) => [...u])); }
  };
  const host = new URL(O).hostname, rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", E.encode(host)));
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const cose = enc(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
  const credId = crypto.getRandomValues(new Uint8Array(16));
  const authData = (count, withKey) => Uint8Array.from([...rpHash, withKey ? 0x45 : 0x05, 0, 0, 0, count, ...(withKey ? [...new Uint8Array(16), 0, 16, ...credId, ...cose] : [])]);
  const opt = await (await adm2("/admin/passkey/options-register", {})).json();
  const cdReg = E.encode(JSON.stringify({ type: "webauthn.create", challenge: opt.challenge, origin: O }));
  const att = enc(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData(1, true)]]));
  const reg = await (await adm2("/admin/passkey/register", { clientDataJSON: b64u(cdReg), attestationObject: b64u(att), name: "Test phone" })).json();
  assert.equal(reg.ok, true, JSON.stringify(reg));
  const list = await (await adm2("/admin/passkey/list", {})).json();
  assert.equal(list.passkeys.length, 1); assert.equal(list.passkeys[0].name, "Test phone");
  const login = async (count, tamper) => {
    const o = await (await call("/admin/passkey/options-login", { method: "POST", headers: { origin: O } })).json();
    assert.equal(o.any, true);
    const cd = E.encode(JSON.stringify({ type: "webauthn.get", challenge: o.challenge, origin: O }));
    const ad = authData(count, false);
    const msg = Uint8Array.from([...ad, ...new Uint8Array(await crypto.subtle.digest("SHA-256", cd))]);
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, msg));
    const int = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; b = b.slice(i); return b[0] & 0x80 ? [0, ...b] : [...b]; };
    const r = int(raw.slice(0, 32)), s2 = int(raw.slice(32));
    const der = Uint8Array.from([0x30, r.length + s2.length + 4, 2, r.length, ...r, 2, s2.length, ...s2]);
    if (tamper) der[der.length - 1] ^= 1;
    return call("/admin/passkey/login", { method: "POST", headers: { origin: O, "content-type": "application/json" }, body: JSON.stringify({ id: b64u(credId), clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(der) }) });
  };
  const bad = await login(2, true);
  assert.equal(bad.status, 401);
  const good = await login(3, false);
  assert.equal(good.status, 200);
  const ck = good.headers.get("set-cookie").split(";")[0];
  assert.equal((await call("/admin", { headers: { cookie: ck } })).status, 200, "the passkey session opens the setup page");
  assert.equal((await login(2, false)).status, 401, "a replayed counter is refused");
  const page = await (await call("/admin/login")).text();
  assert.match(page, /id="pk"/);
  for (const sc of page.match(/<script>([\s\S]*?)<\/script>/g) || []) new Function(sc.slice(8, -9));
  const room = await (await call("/admin/room", { headers: { cookie: cookie2 } })).text();
  assert.match(room, /function pkRegister/);
  await adm2("/admin/passkey/delete", { id: list.passkeys[0].id });
  assert.equal((await (await adm2("/admin/passkey/list", {})).json()).passkeys.length, 0);
  db.prepare("DELETE FROM audit WHERE action = 'passkey_fail'").run();
});
await t("streaming: the answer appears in the room while it is being written, then becomes a normal message", async () => {
  const words = ["Hello", " there,", " this", " is", " streaming."];
  env.AI = { run: async (m, inp) => {
    if (!inp.stream) return { response: words.join("") };
    const enc = new TextEncoder();
    return new ReadableStream({ async start(c) { for (const w of words) { c.enqueue(enc.encode("data: " + JSON.stringify({ response: w }) + "\n\n")); await new Promise((r) => setTimeout(r, 300)); } c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); } });
  } };
  await adm2("/admin/save", { FREE_ON: "1" });
  const before = (await (await roomPost("/admin/room/msgs", { since: 0 })).json()).msgs.slice(-1)[0].id;
  settingsMod.invalidateConfig();
  const waits = [];
  await worker.fetch(new Request(O + "/admin/room/send", { method: "POST", headers: { origin: O, "content-type": "application/json", cookie: ownerCk, "x-csrf": ownerCsrf }, body: JSON.stringify({ text: "bangi, talk" }) }), env, { waitUntil: (p) => waits.push(p) });
  let seen = null;
  for (let i = 0; i < 20 && !seen; i++) { await new Promise((r) => setTimeout(r, 150)); const r = await (await roomPost("/admin/room/msgs", { since: before })).json(); if (r.live && r.live.text.length < words.join("").length) seen = r; }
  assert.ok(seen, "a partial answer was visible while streaming");
  assert.match(seen.live.who, /^Bangi/); assert.ok(seen.lv);
  // a waiting long poll returns as soon as the text grows
  const t0 = Date.now();
  const grown = await (await roomPost("/admin/room/msgs", { since: seen.msgs.slice(-1)[0].id, wait: true, lv: seen.lv })).json();
  assert.ok(Date.now() - t0 > 100 && Date.now() - t0 < 2000 && (grown.lv !== seen.lv || grown.msgs.some((m) => m.source === "ai")), "long poll wakes up on new text");
  await Promise.all(waits);
  const fin = await (await roomPost("/admin/room/msgs", { since: before })).json();
  assert.equal(fin.live, null);
  assert.ok(fin.msgs.some((m) => m.source === "ai" && m.text === "Hello there, this is streaming."), JSON.stringify(fin.msgs));
  await adm2("/admin/save", { FREE_ON: "auto" }); delete env.AI; settingsMod.invalidateConfig();
  assert.ok(streamCalls.length > 0, "keyed AIs are asked to stream too");
});
console.log(`\n${pass} passed (v${mod.VERSION})`);
