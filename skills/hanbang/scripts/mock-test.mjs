// Mock tests for ai-room: fake D1 on node:sqlite, fake Telegram + AI APIs. No network.
// Run: node --no-warnings scripts/mock-test.mjs
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";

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
  },
};

const sent = []; const aiCalls = []; const tgCalls = []; const dataCalls = [];
let tgMsgId = 1000; let failBotToken = null;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
globalThis.fetch = async (u, opt = {}) => {
  let body = {};
  try { body = opt.body ? JSON.parse(opt.body) : {}; } catch { body = opt.body; }
  const ok = (o) => new Response(JSON.stringify(o), { status: 200 });
  if (u.startsWith("https://api.notion.com/")) {
    dataCalls.push(["notion", u, body]);
    assert.equal(opt.headers.authorization, "Bearer ntn_test");
    if (u.endsWith("/search")) return ok({ results: [{ id: "p1", url: "https://notion.so/p1", properties: { Name: { type: "title", title: [{ plain_text: "12월 회의록" }] } } }] });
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
  if (u.startsWith("https://api.anthropic.com/")) { aiCalls.push(["claude", body, opt.headers]); return ok({ content: [{ type: "text", text: "클로드 답변" }] }); }
  if (u === "https://api.deepseek.com/models") return ok({ data: [{ id: "deepseek-chat" }, { id: "deepseek-reasoner" }] });
  if (u === "https://api.deepseek.com/chat/completions") { aiCalls.push(["deepseek", body, opt.headers]); return ok({ choices: [{ message: { content: "<think>hmm</think>딥시크 답변" } }] }); }
  if (u === "https://openrouter.ai/api/v1/chat/completions") { aiCalls.push(["custom", body, opt.headers]); return ok({ choices: [{ message: { content: "라마 답변" } }] }); }
  if (u.includes("generativelanguage")) { aiCalls.push(["gemini", body]); return ok({ candidates: [{ content: { parts: [{ text: "제미나이 답변" }] } }] }); }
  if (u.startsWith("https://api.openai.com/")) { aiCalls.push(["gpt", body]); return ok({ output: [{ content: [{ type: "output_text", text: "GPT 답변" }] }] }); }
  throw new Error("unexpected fetch " + u);
};

const env = {
  DB: D1, TG_TOKEN: "t", TG_WEBHOOK_SECRET: "hooksecret", ADMIN_KEY: "adminkey123",
  ANTHROPIC_API_KEY: "a", GEMINI_API_KEY: "g", CLAUDE_MODEL: "c", GEMINI_MODEL: "gm", OPENAI_MODEL: "o",
  CONTEXT_N: "30", MAX_AI_REPLIES_PER_HOUR: "60",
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
  const r = await (await call("/setup", { headers: { "x-admin-key": "adminkey123" } })).json();
  assert.equal(r.webhook_ok, true); assert.equal(r.version, mod.VERSION);
  assert.deepEqual(r.ais, ["Claude", "Gemini"]);
  const wh = tgCalls.find((c) => c[0] === "setWebhook")[1];
  assert.deepEqual(wh.allowed_updates, ["message", "callback_query"]);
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
  const dm = [...sent].reverse().find((x) => x.chat_id === String(OWNER) && /\/admin\/login\?t=/.test(x.text));
  assert.ok(dm); assert.ok(!sent.some((x) => x.chat_id === String(GROUP2) && /admin\/login/.test(x.text)));
  globalThis.__login = dm.text.match(/\/admin\/login\?t=[\w-]+/)[0];
});
await t("admin needs sign-in; login link works once and sets a secure cookie", async () => {
  assert.equal((await call("/admin")).status, 401);
  const r = await call(globalThis.__login);
  assert.equal(r.status, 302);
  const sc = r.headers.get("set-cookie"); assert.match(sc, /HttpOnly; Secure; SameSite=Lax/);
  cookie = sc.split(";")[0];
  assert.equal((await call(globalThis.__login)).status, 403, "login link must be single use");
});
await t("wizard page: steps, AI characters, CSP, no secrets", async () => {
  const r = await call("/admin", { headers: { cookie } });
  assert.equal(r.status, 200); assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
  const h = await r.text();
  for (const w of ["DeepSeek", "Solar", "Perplexity", "Pickle", "Pick AIs", "platform.claude.com/settings/keys", "aistudio.google.com/apikey", "svg xmlns"]) assert.ok(h.includes(w), "missing " + w);
  assert.ok(!h.includes("adminkey123") && !h.includes("hooksecret"));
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
  env.SELF = { fetch: async (u, init) => { invocations.push(JSON.parse(init.body).ids); return call(new URL(u).pathname, init); } };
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
console.log(`\n${pass} passed (v${mod.VERSION})`);
