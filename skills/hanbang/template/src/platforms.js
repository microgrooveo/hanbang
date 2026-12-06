// Slack, Discord and LINE for Hanbang. Telegram lives in worker.js.
//
// Discord: HTTP interactions only (no gateway), so people talk to the AIs with slash commands:
//   /ask text:<question> [to:<AI or everyone>]   and   /hanbang action:<bind|settings|log|…> [value]
// LINE: the webhook gets every group message. Answers go out with the free reply token (one reply,
// up to 5 messages, within about a minute). Paid "push" messages are OFF unless the owner turns on
// LINE_ALLOW_PUSH, so Hanbang never spends LINE message quota on its own.

import { L, langOf } from "./i18n.js";
import { ENC, now, safeEq, chunk, getSetting, setSetting, audit, saveMsg, ownerKey, newClaimCode, tryClaim, decideApproval, TG_COMMANDS, tgCall } from "./core.js";
import { activeAIs } from "./ais.js";
import { createLoginLink } from "./settings.js";

const DAPI = "https://discord.com/api/v10";
const LAPI = "https://api.line.me/v2/bot";
const LINE_START_LIMIT = 30; // seconds after the message: start no new AI call later than this (reply token ~60 s)

// ---------- shared commands (Discord and LINE) ----------

async function commonCommand(env, pf, action, value, c) {
  const s = L(c.lang);
  const owner = await getSetting(env, ownerKey(pf));
  const isOwner = !!owner && owner === c.userId;
  const ownerOnly = ["bind", "unbind", "settings", "log", "data_on", "data_off", "lang"];
  switch (action) {
    case "help": return { text: s.help(activeAIs(env).map((x) => x.label).join(", ")), private: true };
    case "whoami": return { text: s.whoami({ who: c.who, id: c.userId, chat: c.chatId, owner: isOwner }), private: true };
    case "claim": {
      if (pf === "ln" && !c.isPrivate) return { text: s.claim_private };
      const r = await tryClaim(env, pf, c.userId, (value || "").trim());
      return { text: s[r], private: true };
    }
    case "feedback": {
      const t = (value || "").trim().slice(0, 1500);
      if (!t) return { text: s.fb_usage, private: true };
      await audit(env, c.chatId, c.who, "feedback", t);
      const base = env.FEEDBACK_URL || "https://github.com/microgrooveo/hanbang/issues/new";
      const q = `?labels=feedback&title=${encodeURIComponent("[feedback] " + t.slice(0, 60))}&body=${encodeURIComponent(`${t}\n\n---\nplatform: ${pf}`)}`;
      return { text: s.fb_saved(base.includes("github.com") ? base + q : base), private: true };
    }
    case "agent": return { text: s.agent_on_page, private: true };
  }
  if (!ownerOnly.includes(action)) return { text: s.help(activeAIs(env).map((x) => x.label).join(", ")), private: true };
  if (!isOwner) return { text: s.owner_only, private: true };
  if (action === "settings") {
    if (pf === "ln" && !c.isPrivate) return { text: s.settings_private };
    const origin = await getSetting(env, "origin");
    return { text: s.settings_dm(await createLoginLink(env, origin, c.lang)), private: true };
  }
  if (action === "bind") {
    if (pf === "ln" && c.isPrivate) return { text: s.bind_in_group };
    await env.DB.prepare("INSERT OR REPLACE INTO chats (chat_id, title, bound_at, lang) VALUES (?, ?, ?, ?)").bind(c.chatId, c.title || "", now(), c.lang).run();
    await audit(env, c.chatId, c.who, "bind", c.title || "");
    return { text: s.bound(activeAIs(env).map((x) => x.label).join(", ")) };
  }
  if (!c.chat) return { text: s.bind_first, private: true };
  if (action === "unbind") {
    await env.DB.prepare("DELETE FROM chats WHERE chat_id = ?").bind(c.chatId).run();
    await env.DB.prepare("UPDATE agents SET revoked = 1 WHERE chat_id = ?").bind(c.chatId).run();
    await audit(env, c.chatId, c.who, "unbind", "");
    return { text: s.unbound };
  }
  if (action === "log") {
    const rows = await env.DB.prepare("SELECT actor, action, detail, ts FROM audit WHERE chat_id = ? AND action != 'round' ORDER BY id DESC LIMIT 20").bind(c.chatId).all();
    const lines = (rows.results || []).reverse().map((r) => `${new Date(r.ts * 1000).toISOString().slice(5, 16).replace("T", " ")} ${r.actor} · ${r.action}${r.detail ? ` · ${r.detail.slice(0, 120)}` : ""}`);
    return { text: lines.length ? `${s.log_head}\n${lines.join("\n")}` : s.log_none, private: true };
  }
  if (action === "data_on" || action === "data_off") {
    const on = action === "data_on";
    await env.DB.prepare("UPDATE chats SET data_on = ? WHERE chat_id = ?").bind(on ? 1 : 0, c.chatId).run();
    await audit(env, c.chatId, c.who, action, "");
    const src = [env.NOTION_TOKEN && "Notion", env.GDRIVE_SA_JSON && "Google Drive"].filter(Boolean).join(", ");
    return { text: on ? s.data_on(src) : s.data_off };
  }
  if (action === "lang") {
    const l = (value || "").toLowerCase();
    if (!["en", "ja", "ko"].includes(l)) return { text: s.lang_usage, private: true };
    await env.DB.prepare("UPDATE chats SET lang = ? WHERE chat_id = ?").bind(l, c.chatId).run();
    return { text: L(l).lang_set };
  }
  return { text: s.help(""), private: true };
}

// ---------- Discord ----------

function hex(h) { return new Uint8Array((h.match(/../g) || []).map((b) => parseInt(b, 16))); }
async function discordVerify(req, body, publicKey) {
  const sig = req.headers.get("x-signature-ed25519") || "", ts = req.headers.get("x-signature-timestamp") || "";
  if (!sig || !ts || !/^[0-9a-f]{64}$/i.test(publicKey || "")) return false;
  if (Math.abs(now() - Number(ts)) > 300) return false; // replay protection
  for (const alg of [{ name: "Ed25519" }, { name: "NODE-ED25519", namedCurve: "NODE-ED25519" }]) {
    try {
      const key = await crypto.subtle.importKey("raw", hex(publicKey), alg, false, ["verify"]);
      return await crypto.subtle.verify(alg.name, key, hex(sig), ENC.encode(ts + body));
    } catch { /* try the older name */ }
  }
  return false;
}

export async function handleDiscord(req, env, ctx, api) {
  const body = await req.text();
  if (!(await discordVerify(req, body, env.DISCORD_PUBLIC_KEY))) return new Response("invalid request signature", { status: 401 });
  const i = JSON.parse(body);
  if (i.type === 1) return api.json({ type: 1 }); // PING
  const user = (i.member && i.member.user) || i.user || {};
  const uid = String(user.id || "");
  const who = (user.global_name || user.username || "user").slice(0, 40);
  const channelId = i.channel_id || (i.channel && i.channel.id);
  const chatId = `dc:${channelId}`;
  const chat = await env.DB.prepare("SELECT chat_id, lang, data_on FROM chats WHERE chat_id = ?").bind(chatId).first();
  const lang = chat ? chat.lang : langOf({ locale: i.locale });
  const s = L(lang);
  const reply = (content, priv) => api.json({ type: 4, data: { content: String(content).slice(0, 1990), flags: priv ? 64 : 0, allowed_mentions: { parse: [] } } });

  if (i.type === 3) { // button
    const m = String((i.data && i.data.custom_id) || "").match(/^apv:(\d+):(y|n)$/);
    if (!m) return reply("?", true);
    if ((await getSetting(env, ownerKey("dc"))) !== uid) return reply(s.apv_owner_only, true);
    const status = m[2] === "y" ? "approved" : "rejected";
    const d = await decideApproval(env, m[1], status, who, chatId);
    if (d.error) return reply(s.apv_closed, true);
    return api.json({ type: 7, data: { content: `${s.apv_request({ id: d.a.id, agent: d.a.agent, action: d.a.action })}\n\n${s.apv_done({ status, by: who })}`.slice(0, 1990), components: [] } });
  }
  if (i.type !== 2) return reply("?", true);
  const name = i.data && i.data.name;
  const opt = Object.fromEntries(((i.data && i.data.options) || []).map((o) => [o.name, o.value]));

  if (name === "hanbang") {
    const r = await commonCommand(env, "dc", opt.action, opt.value, { lang, userId: uid, who, chatId, chat, title: i.channel && i.channel.name ? `#${i.channel.name}` : "", isPrivate: !i.guild_id });
    return reply(r.text, r.private);
  }
  if (name === "ask") {
    if (!chat) return reply(s.bind_first, true);
    const text = String(opt.text || "").trim().slice(0, 4000);
    if (!text) return reply(s.help(api.aiList(env)), true);
    const active = api.activeProviders(env);
    if (!active.length) return reply(s.no_ai, true);
    let called = opt.to === "everyone" ? active : opt.to ? active.filter((p) => p.id === opt.to) : api.whoIsCalled(env, text);
    if (!called.length) called = [active[0]]; // no name given: one AI answers (cheapest)
    await saveMsg(env, chatId, who, text, "tg", null);
    const owner = await getSetting(env, ownerKey("dc"));
    ctx.waitUntil(api.startRun(env, chatId, called, null, lang, { body: text, isOwner: owner === uid, dataOn: !!chat.data_on, who, userKey: `dc:${uid}` }));
    return reply(`**${who}**: ${text}`.slice(0, 1990), false);
  }
  return reply("?", true);
}

async function dfetch(env, path, init = {}) {
  const r = await fetch(`${DAPI}${path}`, { ...init, headers: { authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "content-type": "application/json", ...(init.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, d };
}
export async function discordSend(env, channelId, text, opts = {}) {
  const ids = [];
  const head = opts.sender ? `**${opts.sender}**\n` : "";
  for (const part of chunk(head + text, 1900)) {
    // allowed_mentions: none — an AI answer can never ping @everyone or users.
    const r = await dfetch(env, `/channels/${channelId}/messages`, { method: "POST", body: JSON.stringify({ content: part, allowed_mentions: { parse: [] } }) });
    if (r.ok) ids.push(r.d.id);
  }
  return ids;
}
export async function discordTyping(env, channelId) { await dfetch(env, `/channels/${channelId}/typing`, { method: "POST" }); }
export async function discordApprovalMessage(env, channelId, id, s, agent, action) {
  await dfetch(env, `/channels/${channelId}/messages`, { method: "POST", body: JSON.stringify({
    content: s.apv_request({ id, agent, action }).slice(0, 1990), allowed_mentions: { parse: [] },
    components: [{ type: 1, components: [{ type: 2, style: 3, label: s.apv_yes, custom_id: `apv:${id}:y` }, { type: 2, style: 4, label: s.apv_no, custom_id: `apv:${id}:n` }] }],
  }) });
}
export async function discordRegister(env) {
  if (!env.DISCORD_APP_ID || !env.DISCORD_BOT_TOKEN) return { ok: false, error: "Discord app id and bot token needed" };
  const ais = activeAIs(env).slice(0, 24);
  const actions = ["help", "bind", "unbind", "settings", "log", "data_on", "data_off", "lang", "claim", "feedback", "whoami", "agent"];
  const cmds = [
    { name: "ask", description: "Ask the AIs in this channel", options: [
      { type: 3, name: "text", description: "Your question", required: true },
      { type: 3, name: "to", description: "Who answers (default: the AI named in your text, else one AI)", required: false,
        choices: [{ name: "Everyone (leader splits the work)", value: "everyone" }, ...ais.map((a) => ({ name: a.label, value: a.id }))] },
    ] },
    { name: "hanbang", description: "Hanbang settings and tools", options: [
      { type: 3, name: "action", description: "What to do", required: true, choices: actions.map((a) => ({ name: a, value: a })) },
      { type: 3, name: "value", description: "Claim code, feedback text or language (en/ja/ko)", required: false },
    ] },
  ];
  const r = await dfetch(env, `/applications/${env.DISCORD_APP_ID}/commands`, { method: "PUT", body: JSON.stringify(cmds) });
  return r.ok ? { ok: true, commands: cmds.length } : { ok: false, error: `Discord HTTP ${r.status}: ${(r.d && r.d.message) || ""}` };
}

// ---------- LINE ----------

async function lineVerify(body, sig, secret) {
  if (!sig || !secret) return false;
  const key = await crypto.subtle.importKey("raw", ENC.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, ENC.encode(body)));
  return safeEq(btoa(String.fromCharCode(...mac)), sig);
}
async function lfetch(env, path, body, method = "POST") {
  const r = await fetch(`${path.startsWith("http") ? "" : LAPI}${path}`, { method, headers: { authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, d };
}
function lineMsg(text, opts = {}) {
  const m = { type: "text", text: String(text).slice(0, 4900) };
  if (opts.sender) m.sender = { name: opts.sender.replace(/\s*·.*/, "").slice(0, 20) };
  if (opts.sender && / · /.test(opts.sender)) m.text = `(${opts.sender.split(" · ")[1]})\n${m.text}`;
  return m;
}
// Everything said into a LINE chat during one round is collected and sent as ONE free reply.
export function lineQueue(env, chatId, text, opts = {}) {
  const l = env.__line;
  if (!l || l.chatId !== chatId || l.used) {
    if (env.LINE_ALLOW_PUSH === "1") return linePush(env, chatId.slice(3), [lineMsg(text, opts)]).then(() => []);
    if (l && l.chatId === chatId) l.skipped = [...(l.skipped || []), opts.sender || "…"];
    return [];
  }
  if (l.out.length < 5) l.out.push(lineMsg(text, opts));
  else { const last = l.out[4]; last.text = `${last.text}\n\n${opts.sender ? `[${opts.sender}] ` : ""}${text}`.slice(0, 4900); }
  return [];
}
export function lineTimeUp(env) { const l = env.__line; return !!l && (l.used || now() - l.ts > LINE_START_LIMIT); }
export async function flushLine(env) {
  const l = env.__line;
  if (!l || l.used) return;
  if (l.skipped && l.skipped.length) {
    const note = L(l.lang).line_skipped([...new Set(l.skipped)].join(", "));
    if (l.out.length < 5) l.out.push(lineMsg(note)); else l.out[4].text = `${l.out[4].text}\n\n${note}`.slice(0, 4900);
  }
  if (!l.out.length) return;
  l.used = true;
  await lfetch(env, "/message/reply", { replyToken: l.replyToken, messages: l.out });
}
async function linePush(env, to, messages) {
  if (env.LINE_ALLOW_PUSH !== "1") return; // paid quota: off unless the owner turns it on
  await lfetch(env, "/message/push", { to, messages });
}
export async function linePushApproval(env, to, id, s, agent, action) {
  if (env.LINE_ALLOW_PUSH !== "1") return; // the owner sees pending approvals on the setup page instead
  await linePush(env, to, [{ type: "template", altText: s.apv_request({ id, agent, action }).slice(0, 380), template: { type: "confirm", text: s.apv_request({ id, agent, action }).slice(0, 240),
    actions: [{ type: "postback", label: s.apv_yes.slice(0, 20), data: `apv:${id}:y` }, { type: "postback", label: s.apv_no.slice(0, 20), data: `apv:${id}:n` }] } }]);
}
async function lineName(env, src) {
  const path = src.groupId ? `/group/${src.groupId}/member/${src.userId}` : src.roomId ? `/room/${src.roomId}/member/${src.userId}` : `/profile/${src.userId}`;
  const r = await lfetch(env, path, null, "GET").catch(() => null);
  return ((r && r.ok && r.d.displayName) || "LINE user").slice(0, 40);
}
const LINE_CMD = { start: "help", help: "help", whoami: "whoami", claim: "claim", bind: "bind", unbind: "unbind", settings: "settings", log: "log", lang: "lang", feedback: "feedback", agent: "agent", agents: "agent", revoke: "agent" };

export async function handleLine(req, env, ctx, api) {
  const body = await req.text();
  if (!(await lineVerify(body, req.headers.get("x-line-signature") || "", env.LINE_CHANNEL_SECRET))) return new Response("bad signature", { status: 401 });
  const events = (JSON.parse(body).events) || [];
  for (const ev of events) {
    if (ev.webhookEventId) {
      const ins = await env.DB.prepare("INSERT OR IGNORE INTO seen_events (id, ts) VALUES (?, ?)").bind(ev.webhookEventId, now()).run();
      if (ins.meta && ins.meta.changes === 0) continue; // LINE redelivery
    }
    const src = ev.source || {};
    const chatId = `ln:${src.groupId || src.roomId || src.userId}`;
    const isPrivate = src.type === "user";
    const chat = await env.DB.prepare("SELECT chat_id, lang, data_on FROM chats WHERE chat_id = ?").bind(chatId).first();
    const lang = chat ? chat.lang : (env.LINE_LANG || "ja");
    const s = L(lang);
    const e2 = { ...env, __line: { chatId, replyToken: ev.replyToken, ts: Math.floor((ev.timestamp || Date.now()) / 1000), out: [], lang } };
    const userId = String(src.userId || "");

    if (ev.type === "join") { lineQueue(e2, chatId, s.help(api.aiList(env))); await flushLine(e2); continue; }
    if (ev.type === "postback") {
      const m = String((ev.postback && ev.postback.data) || "").match(/^apv:(\d+):(y|n)$/);
      if (!m) continue;
      if ((await getSetting(env, ownerKey("ln"))) !== userId) { lineQueue(e2, chatId, s.apv_owner_only); await flushLine(e2); continue; }
      const who = await lineName(env, src);
      const d = await decideApproval(env, m[1], m[2] === "y" ? "approved" : "rejected", who, chatId);
      lineQueue(e2, chatId, d.error ? s.apv_closed : s.apv_done({ status: d.status, by: who }));
      await flushLine(e2);
      continue;
    }
    if (ev.type !== "message" || !ev.message || ev.message.type !== "text") continue;
    const text = String(ev.message.text || "").trim();
    const cm = text.match(/^\/([a-z]+)(?:\s+([\s\S]*))?$/i);
    if (cm && LINE_CMD[cm[1].toLowerCase()] !== undefined) {
      const who = await lineName(env, src);
      let action = LINE_CMD[cm[1].toLowerCase()], value = (cm[2] || "").trim();
      if (cm[1].toLowerCase() === "data") action = value === "on" ? "data_on" : "data_off";
      const r = await commonCommand(e2, "ln", action, value, { lang, userId, who, chatId, chat, title: "LINE", isPrivate });
      lineQueue(e2, chatId, r.text);
      await flushLine(e2);
      continue;
    }
    if (/^\/data\s+(on|off)$/i.test(text)) {
      const who = await lineName(env, src);
      const r = await commonCommand(e2, "ln", /on$/i.test(text) ? "data_on" : "data_off", "", { lang, userId, who, chatId, chat, isPrivate });
      lineQueue(e2, chatId, r.text); await flushLine(e2); continue;
    }
    if (!chat) continue; // closed by default
    const who = await lineName(env, src);
    await saveMsg(env, chatId, who, text, "tg", null);
    const called = api.whoIsCalled(env, text);
    if (!called.length) continue;
    const owner = await getSetting(env, ownerKey("ln"));
    ctx.waitUntil((async () => {
      await api.startRun(e2, chatId, called, null, lang, { body: text, isOwner: owner === userId, dataOn: !!chat.data_on, who, userKey: `ln:${userId}` });
      if (!e2.__line.handedOff) await flushLine(e2);
    })());
  }
  return new Response("ok");
}

// ---------- activation from the setup page ----------

export async function activatePlatform(env, pf, origin) {
  if (pf === "tg") {
    const tok = String(env.TG_TOKEN || "").trim();
    if (!tok) return { ok: false, error: "Paste the bot token from @BotFather first" };
    const me = await tgCall(tok, "getMe");
    if (!me.ok) return { ok: false, error: "Telegram rejected the token. Copy it again from @BotFather." };
    const w = await tgCall(tok, "setWebhook", { url: `${origin}/tg`, secret_token: env.TG_WEBHOOK_SECRET,
      allowed_updates: ["message", "callback_query", "my_chat_member"], drop_pending_updates: true });
    if (!w.ok) return { ok: false, error: `Telegram: ${w.description || "setWebhook failed"}` };
    await tgCall(tok, "setMyCommands", { commands: TG_COMMANDS });
    const u = me.result.username;
    await setSetting(env, "bot_username", u);
    const owner = await getSetting(env, ownerKey("tg"));
    const code = owner ? null : await newClaimCode(env, "tg");
    return { ok: true, bot: `@${u}`, privacy_ok: !!me.result.can_read_all_group_messages,
      claim_url: code ? `https://t.me/${u}?start=claim_${code}` : null, claim: code ? `/claim ${code}` : null,
      group_url: `https://t.me/${u}?startgroup=hanbang` };
  }
  if (pf === "dc") {
    if (!env.DISCORD_APP_ID || !env.DISCORD_PUBLIC_KEY || !env.DISCORD_BOT_TOKEN) return { ok: false, error: "Fill in Application ID, Public Key and Bot Token first" };
    const r = await discordRegister(env);
    if (!r.ok) return r;
    const owner = await getSetting(env, ownerKey("dc"));
    return { ok: true, interactions_url: `${origin}/discord`,
      invite_url: `https://discord.com/oauth2/authorize?client_id=${env.DISCORD_APP_ID}&scope=bot+applications.commands&permissions=68608`,
      claim: owner ? null : `/hanbang action:claim value:${await newClaimCode(env, "dc")}` };
  }
  if (pf === "ln") {
    if (!env.LINE_CHANNEL_SECRET || !env.LINE_CHANNEL_TOKEN) return { ok: false, error: "Fill in Channel secret and Channel access token first" };
    const w = await lfetch(env, "/channel/webhook/endpoint", { endpoint: `${origin}/line` }, "PUT");
    if (!w.ok) return { ok: false, error: `LINE HTTP ${w.status}: ${(w.d && w.d.message) || ""}` };
    const info = await lfetch(env, "/info", null, "GET");
    const owner = await getSetting(env, ownerKey("ln"));
    return { ok: true, webhook_url: `${origin}/line`, bot: info.ok ? `${info.d.displayName || ""} ${info.d.basicId || ""}`.trim() : "",
      claim: owner ? null : `/claim ${await newClaimCode(env, "ln")}` };
  }
  if (pf === "sk") {
    if (!env.SLACK_BOT_TOKEN || !env.SLACK_SIGNING_SECRET) return { ok: false, error: "Paste the Bot User OAuth Token and the Signing Secret first" };
    const a = await sfetch(env, "auth.test", {});
    if (!a.ok) return { ok: false, error: `Slack rejected the token (${a.error || "?"}). Copy the Bot User OAuth Token (xoxb-…) again.` };
    await setSetting(env, "sk_bot_user", a.user_id);
    const owner = await getSetting(env, ownerKey("sk"));
    return { ok: true, bot: `${a.user || "Hanbang"} · ${a.team || ""}`.trim(), slack: true,
      claim: owner ? null : `claim ${await newClaimCode(env, "sk")}` };
  }
  return { ok: false, error: "unknown platform" };
}

// ---------- Slack ----------
// Events API over HTTP (no socket): every message in a channel the bot is in arrives at /slack.
// People talk normally ("claude, …", "everyone, …"). Commands start with "hanbang", e.g. "hanbang bind",
// because Slack keeps "/…" for its own slash commands. Each AI posts under its own name (chat:write.customize).

const SAPI = "https://slack.com/api";
const SLACK_ICON = { claude: ":large_orange_diamond:", gemini: ":large_blue_diamond:", gpt: ":white_circle:", grok: ":black_circle:", deepseek: ":droplet:" };

export function slackManifest(origin) {
  return {
    display_information: { name: "Hanbang", description: "All your AI assistants in one channel", background_color: "#5b3fd6" },
    features: { bot_user: { display_name: "Hanbang", always_online: true } },
    oauth_config: { scopes: { bot: ["app_mentions:read", "channels:history", "groups:history", "im:history", "mpim:history", "chat:write", "chat:write.customize", "users:read"] } },
    settings: {
      event_subscriptions: { request_url: `${origin}/slack`, bot_events: ["message.channels", "message.groups", "message.im", "message.mpim", "member_joined_channel"] },
      interactivity: { is_enabled: true, request_url: `${origin}/slack` },
      org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false,
    },
  };
}
export function slackCreateUrl(origin) { return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(origin)))}`; }

async function slackVerify(req, body, secret) {
  const ts = req.headers.get("x-slack-request-timestamp") || "";
  const sig = req.headers.get("x-slack-signature") || "";
  if (!secret || !ts || Math.abs(now() - Number(ts)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", ENC.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, ENC.encode(`v0:${ts}:${body}`)));
  return safeEq(sig, "v0=" + [...mac].map((b) => b.toString(16).padStart(2, "0")).join(""));
}
async function sfetch(env, method, payload) {
  const r = await fetch(`${SAPI}/${method}`, { method: "POST", headers: { authorization: `Bearer ${env.SLACK_BOT_TOKEN}`, "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(payload || {}) });
  return r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
}
// Slack bold is *x*, not **x**; links stay as they are.
function toSlack(md) { return String(md).replace(/\*\*([^*\n]+)\*\*/g, "*$1*").replace(/^#{1,6}\s+(.+)$/gm, "*$1*"); }
export async function slackSend(env, channel, text, opts = {}) {
  const ids = [];
  const ai = opts.sender ? activeAIs(env).find((p) => opts.sender.startsWith(p.label)) : null;
  for (const part of chunk(toSlack(text), 3500)) {
    const payload = { channel, text: part, unfurl_links: false, unfurl_media: false, ...(opts.blocks && !ids.length ? { blocks: opts.blocks } : {}) };
    if (opts.sender) { payload.username = opts.sender.slice(0, 80); payload.icon_emoji = (ai && SLACK_ICON[ai.id]) || ":robot_face:"; }
    const r = await sfetch(env, "chat.postMessage", payload);
    if (r.ok) ids.push(r.ts);
  }
  return ids;
}
export async function slackApprovalMessage(env, channel, id, s, agent, action) {
  const text = s.apv_request({ id, agent, action });
  await slackSend(env, channel, text, { blocks: [
    { type: "section", text: { type: "mrkdwn", text: text.slice(0, 2900) } },
    { type: "actions", elements: [
      { type: "button", style: "primary", text: { type: "plain_text", text: s.apv_yes.slice(0, 70) }, action_id: "apv_y", value: String(id) },
      { type: "button", style: "danger", text: { type: "plain_text", text: s.apv_no.slice(0, 70) }, action_id: "apv_n", value: String(id) },
    ] },
  ] });
}
async function slackName(env, uid) {
  const k = `sk_name:${uid}`;
  const c = await getSetting(env, k);
  if (c) return c;
  const r = await sfetch(env, "users.info", { user: uid });
  const n = (r.ok && r.user && ((r.user.profile && (r.user.profile.display_name || r.user.profile.real_name)) || r.user.name)) || "user";
  await setSetting(env, k, String(n).slice(0, 40));
  return String(n).slice(0, 40);
}
const SLACK_CMD = { help: "help", whoami: "whoami", claim: "claim", bind: "bind", unbind: "unbind", settings: "settings", log: "log", lang: "lang", feedback: "feedback" };

export async function handleSlack(req, env, ctx, api) {
  const body = await req.text();
  const ctype = req.headers.get("content-type") || "";
  let j = null;
  if (ctype.includes("application/json")) j = JSON.parse(body || "{}");
  // Slack checks the address once when the app is created, before the signing secret is pasted in.
  if (j && j.type === "url_verification") return new Response(String(j.challenge || ""), { headers: { "content-type": "text/plain" } });
  if (!(await slackVerify(req, body, env.SLACK_SIGNING_SECRET))) return new Response("bad signature", { status: 401 });
  if (req.headers.get("x-slack-retry-num")) return new Response("ok"); // already handled the first delivery

  if (!j) { // interactivity: approve / reject buttons
    const p = JSON.parse(new URLSearchParams(body).get("payload") || "{}");
    const act = p.actions && p.actions[0];
    if (p.type !== "block_actions" || !act || !/^apv_[yn]$/.test(act.action_id)) return new Response("");
    const chatId = `sk:${(p.channel && p.channel.id) || ""}`;
    const chat = await env.DB.prepare("SELECT lang FROM chats WHERE chat_id = ?").bind(chatId).first();
    const s = L(chat ? chat.lang : "en");
    const uid = (p.user && p.user.id) || "";
    const say = (text, replace) => fetch(p.response_url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, replace_original: !!replace, response_type: "ephemeral" }) });
    if ((await getSetting(env, ownerKey("sk"))) !== uid) { ctx.waitUntil(say(s.apv_owner_only)); return new Response(""); }
    const who = await slackName(env, uid);
    const status = act.action_id === "apv_y" ? "approved" : "rejected";
    const d = await decideApproval(env, act.value, status, who, chatId);
    ctx.waitUntil(say(d.error ? s.apv_closed : `${s.apv_request({ id: d.a.id, agent: d.a.agent, action: d.a.action })}\n\n${s.apv_done({ status, by: who })}`, !d.error));
    return new Response("");
  }
  if (j.type !== "event_callback" || !j.event) return new Response("ok");
  if (j.event_id) {
    const ins = await env.DB.prepare("INSERT OR IGNORE INTO seen_events (id, ts) VALUES (?, ?)").bind(`sk:${j.event_id}`, now()).run();
    if (ins.meta && ins.meta.changes === 0) return new Response("ok");
  }
  ctx.waitUntil(slackEvent(env, ctx, api, j.event).catch((e) => console.log("slack event", e && e.message)));
  return new Response("ok"); // answer within Slack's 3 seconds; the work goes on in the background
}

async function slackEvent(env, ctx, api, ev) {
  const me = await getSetting(env, "sk_bot_user");
  const chatId = `sk:${ev.channel}`;
  const chat = await env.DB.prepare("SELECT chat_id, lang, data_on FROM chats WHERE chat_id = ?").bind(chatId).first();
  const lang = chat ? chat.lang : (env.SLACK_LANG || "en");
  const s = L(lang);
  const owner = await getSetting(env, ownerKey("sk"));
  // The owner invites the bot into a channel → it connects by itself. Anyone else → the owner is asked.
  if (ev.type === "member_joined_channel") {
    if (ev.user !== me || chat) return;
    if (owner && ev.inviter === owner) {
      await env.DB.prepare("INSERT OR REPLACE INTO chats (chat_id, title, bound_at, lang) VALUES (?, ?, ?, ?)").bind(chatId, "Slack", now(), lang).run();
      await audit(env, chatId, "owner", "bind", "Slack (invited by owner)");
      await slackSend(env, ev.channel, s.bound(activeAIs(env).map((x) => x.label).join(", ")));
    } else await slackSend(env, ev.channel, s.sk_bind_hint);
    return;
  }
  if (ev.type !== "message" || ev.subtype || ev.bot_id || !ev.user || ev.user === me) return;
  const text = String(ev.text || "").replace(/<@[A-Z0-9]+>\s*/g, "").trim();
  if (!text) return;
  const isPrivate = ev.channel_type === "im";
  const cm = text.match(/^(?:hanbang|한방)[\s,:]+([a-z_]+)(?:\s+([\s\S]*))?$/i) || (isPrivate ? text.match(/^(claim)\s+(\S+)$/i) : null);
  if (cm && SLACK_CMD[cm[1].toLowerCase()] || (cm && /^data$/i.test(cm[1]))) {
    let action = SLACK_CMD[cm[1].toLowerCase()], value = (cm[2] || "").trim();
    if (/^data$/i.test(cm[1])) action = /^on/i.test(value) ? "data_on" : "data_off";
    const who = await slackName(env, ev.user);
    const r = await commonCommand(env, "sk", action, value, { lang, userId: ev.user, who, chatId, chat, title: "Slack", isPrivate });
    if (r.private && !isPrivate) await sfetch(env, "chat.postEphemeral", { channel: ev.channel, user: ev.user, text: toSlack(r.text) });
    else await slackSend(env, ev.channel, r.text);
    return;
  }
  if (!chat) return; // closed by default
  const who = await slackName(env, ev.user);
  await saveMsg(env, chatId, who, text, "tg", null);
  if (api.isSaveRequest(text)) { await slackSend(env, ev.channel, await api.saveToNotion(env, chatId, owner === ev.user, lang)); return; }
  const called = api.whoIsCalled(env, text);
  if (!called.length) {
    const off = api.offCalled(env, text);
    if (off.length) await slackSend(env, ev.channel, off[0] === "*" ? s.no_ai : s.off_ai.replace("{n}", off.join(", ")));
    return;
  }
  await api.startRun(env, chatId, called, null, lang, { body: text, isOwner: owner === ev.user, dataOn: !!chat.data_on, who, userKey: `sk:${ev.user}` });
}
