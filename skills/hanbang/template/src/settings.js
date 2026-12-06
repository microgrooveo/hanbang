// ai-room setup wizard (/admin): the owner picks AI characters, pastes API keys, connects groups and data — step by step.
// Keys are encrypted (AES-GCM, key derived from the ADMIN_KEY secret) and stored in the owner's own D1.
// Sign-in: the owner sends /settings to the bot → one-time link (15 min) in a 1:1 chat → 2-hour session cookie.

import { CATALOG, CUSTOM_SLOTS, catalogFields, preferredModel } from "./ais.js";
import { avatarSvg, ROLES, EXAMPLES } from "./avatars.js";

const ENC = new TextEncoder();
const DEC = new TextDecoder();
const LOGIN_TTL = 15 * 60;
const SESSION_TTL = 2 * 3600;
const CACHE_MS = 30 * 1000;

export const FIELDS = [
  ...catalogFields(),
  { k: "NOTION_TOKEN", kind: "secret", test: "notion" },
  { k: "GDRIVE_SA_JSON", kind: "secret", test: "drive", multiline: true },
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
  cache = { at: Date.now(), base: env, cfg };
  return cfg;
}

async function aesKey(env) {
  const raw = await crypto.subtle.digest("SHA-256", ENC.encode(`ai-room-secrets:${env.ADMIN_KEY}`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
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
    .bind(await sha256(t), lang === "en" ? "en" : "ko", now() + LOGIN_TTL).run();
  await env.DB.prepare("DELETE FROM sessions WHERE exp < ?").bind(now() - 86400).run();
  return `${origin}/admin/login?t=${t}`;
}

async function session(env, req) {
  const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)air_s=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const row = await env.DB.prepare("SELECT lang, exp FROM sessions WHERE token_hash = ? AND kind = 'session'").bind(await sha256(m[1])).first();
  if (!row || row.exp < now()) return null;
  return { token: m[1], lang: row.lang, csrf: (await sha256(`csrf:${m[1]}`)).slice(0, 32) };
}

// ---------- routes ----------

export async function handleAdmin(req, env, url) {
  const p = url.pathname.replace(/\/+$/, "");
  if (p === "/admin/login" && req.method === "GET") {
    const h = await sha256(url.searchParams.get("t") || "");
    const row = await env.DB.prepare("SELECT lang, exp, used FROM sessions WHERE token_hash = ? AND kind = 'login'").bind(h).first();
    if (!row || row.used || row.exp < now()) return notice("expired", 403);
    await env.DB.prepare("UPDATE sessions SET used = 1 WHERE token_hash = ?").bind(h).run();
    const s = rand(24);
    await env.DB.prepare("INSERT INTO sessions (token_hash, kind, lang, exp, used) VALUES (?, 'session', ?, ?, 0)")
      .bind(await sha256(s), row.lang, now() + SESSION_TTL).run();
    return new Response(null, { status: 302, headers: {
      location: "/admin", "cache-control": "no-store",
      "set-cookie": `air_s=${s}; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL}`,
    } });
  }
  const sess = await session(env, req);
  if (!sess) return notice("need_login", 401);
  if (p === "/admin" && req.method === "GET") return html(renderPage(sess, await state(env)));
  if (req.method === "POST") {
    if (req.headers.get("origin") !== url.origin || req.headers.get("x-csrf") !== sess.csrf) return json({ error: "forbidden" }, 403);
    const body = await req.json().catch(() => ({}));
    if (p === "/admin/state") return json(await state(env));
    if (p === "/admin/save") return json(await save(env, body));
    if (p === "/admin/test") return json(await testField(env, body.k, body.v, body.base));
    if (p === "/admin/lang") {
      await env.DB.prepare("UPDATE sessions SET lang = ? WHERE token_hash = ?").bind(body.lang === "en" ? "en" : "ko", await sha256(sess.token)).run();
      return json({ ok: true });
    }
    if (p === "/admin/logout") {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(sess.token)).run();
      return json({ ok: true });
    }
  }
  return json({ error: "not_found" }, 404);
}

async function state(env) {
  const saved = Object.fromEntries(((await env.DB.prepare("SELECT k, hint FROM secrets").all()).results || []).map((r) => [r.k, r.hint]));
  const cfg = await withConfig(env);
  const fields = {};
  for (const f of FIELDS) {
    if (f.kind === "plain") fields[f.k] = { value: cfg[f.k] || "" };
    else fields[f.k] = saved[f.k] ? { set: true, from: "page", hint: saved[f.k] } : env[f.k] ? { set: true, from: "file", hint: f.k === "GDRIVE_SA_JSON" ? "service account" : mask(env[f.k]) } : { set: false };
  }
  const groups = ((await env.DB.prepare("SELECT title, data_on FROM chats ORDER BY bound_at").all()).results || []);
  const agents = ((await env.DB.prepare("SELECT name, role FROM agents WHERE revoked = 0 ORDER BY created_at").all()).results || []);
  const get = async (k) => { const r = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(k).first(); return r ? r.v : null; };
  return { fields, groups, agents, bot: await get("bot_username"), owner: !!(await get("owner_id")) };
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
    if (cfg[a.modelField] || !cfg[a.keyField]) continue;
    const t = await testField(env, a.keyField);
    if (t.ok && t.models && t.models.length) {
      await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind(`cfg:${a.modelField}`, a.model && t.models.includes(a.model) ? a.model : preferredModel(a.id, t.models)).run();
      invalidateConfig();
    }
  }
  if (changed.length) {
    await env.DB.prepare("INSERT INTO audit (chat_id, actor, action, detail, ts) VALUES ('-', 'owner', 'settings_save', ?, ?)").bind(changed.join(","), now()).run();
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
    const r = await fetch(u, { headers });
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
    steps: ["시작", "AI 고르기", "그룹에 넣기", "AI별 봇", "내 자료", "앱 연결"],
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
    s3_steps: ["@BotFather → /setprivacy → 내 봇 선택 → Disable (이름만 불러도 듣게)", "텔레그램 단톡방에 봇 추가(이미 있었다면 빼고 다시 추가)", "단톡방에 /bind 보내기", "\"클로드 안녕\" 또는 \"다들 자기소개 해 줘\"로 확인"],
    s4_h: "AI마다 따로 보이게", s4_p: "AI마다 텔레그램 봇을 하나씩 더 만들면, 단톡방에서 각자 다른 멤버로 보여요. 봇 이름과 사진은 직접 정해요.",
    s4_steps: ["@BotFather → /newbot → 원하는 이름(예: Claude)", "받은 토큰을 아래에 넣고 저장", "그 봇도 단톡방에 추가", "사진을 바꾸려면 @BotFather → /setuserpic → 직접 고른 이미지"],
    s4_none: "먼저 2단계에서 AI를 골라 주세요.", png: "사진 받기", bot_token: "이 AI의 봇 토큰",
    s5_h: "내 자료를 참고하게", s5_p: "내 노션·구글 드라이브를 읽기 전용으로 연결해요. 내가 공유한 페이지·폴더만 보이고, 주인 질문에만 쓰여요. 단톡방에서 /data on 을 해야 켜져요.",
    s6_h: "키 없이 붙는 앱", s6_p: "API 키가 없는 앱은 단톡방에서 /agent 이름 으로 만든 링크로 붙어요. 방을 확인할 때 답하고, 위험한 일은 승인 버튼을 거쳐요.",
    s6_agents: "연결된 앱·에이전트", finish: "다 됐어요! 단톡방으로 돌아가 AI들을 불러 보세요.", logout: "로그아웃", lang: "English",
    need_login: "로그인이 필요해요. 텔레그램에서 봇에게 1:1로 /settings 를 보내면 15분짜리 로그인 링크가 와요.",
    expired: "링크가 만료됐거나 이미 사용됐어요. 텔레그램에서 /settings 를 다시 보내 주세요.",
  },
  en: {
    title: "Hanbang setup", sub: "Follow the steps and your group gets an AI team. Keys are encrypted in your own cloud and never shown again.",
    hero_tag: "One group, many AIs", hero_h: "The AIs you used one by one,<br>now in one group chat.", hero_p: "Call them by name and they answer in turn.<br>No more pasting the same request into five apps.",
    ex_btn: "See example", ex_h: "How it answers", ex_note: "Example only. Add a key and the real AI answers.", you: "me",
    steps: ["Start", "Pick AIs", "Add to group", "Bot per AI", "Your data", "Apps"],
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
    s3_steps: ["@BotFather → /setprivacy → your bot → Disable (so it hears names)", "Add the bot to your Telegram group (remove and re-add if it was there)", "Send /bind in the group", "Try \"claude, hi\" or \"everyone, introduce yourselves\""],
    s4_h: "Each AI as its own member", s4_p: "Make one more Telegram bot per AI and each shows up as its own member. You choose the bot's name and picture.",
    s4_steps: ["@BotFather → /newbot → any name (e.g. Claude)", "Paste the token below and save", "Add that bot to the group too", "To set a picture: @BotFather → /setuserpic → an image you choose"],
    s4_none: "Pick an AI in step 2 first.", png: "Download picture", bot_token: "This AI's bot token",
    s5_h: "Let them read your docs", s5_p: "Connect your own Notion and Google Drive, read only. Only pages and folders you share are visible, only for your questions, and only after /data on in the group.",
    s6_h: "Apps without a key", s6_p: "Apps with no API key join through a link made with /agent name in the group. They answer when they check the room; risky actions need your approve button.",
    s6_agents: "Connected apps and agents", finish: "All set! Go back to your group and call your AIs.", logout: "Sign out", lang: "한국어",
    need_login: "Please sign in: send /settings to the bot in a 1:1 chat and open the 15-minute link it sends.",
    expired: "This link expired or was already used. Send /settings to the bot again.",
  },
};

const DATA_CARDS = {
  NOTION_TOKEN: { label: "Notion", url: "https://www.notion.so/profile/integrations",
    ko: ["New integration → Internal → 기능은 '콘텐츠 읽기'만", "Internal Integration Secret(ntn_…) 복사해 아래에 넣기", "허용할 페이지마다 ••• → 연결 → 이 통합 추가"],
    en: ["New integration → Internal → capability: Read content only", "Copy the Internal Integration Secret (ntn_…) here", "On each allowed page: ••• → Connections → add it"] },
  GDRIVE_SA_JSON: { label: "Google Drive", url: "https://console.cloud.google.com/iam-admin/serviceaccounts",
    ko: ["Google Cloud 프로젝트에서 'Google Drive API' 사용 설정", "서비스 계정 → 키 → JSON 키 다운로드", "JSON 내용을 통째로 아래에 붙여넣기", "허용할 폴더만 서비스 계정 이메일에 '뷰어'로 공유"],
    en: ["Enable 'Google Drive API' in a Google Cloud project", "Service account → Keys → download a JSON key", "Paste the whole JSON below", "Share only allowed folders with the service-account email as Viewer"] },
};

function renderPage(sess, st) {
  const lang = sess.lang;
  const t = TXT[lang] || TXT.ko;
  const ais = CATALOG.map((a) => ({
    id: a.id, label: a.label, maker: a.maker, kind: a.kind, keyField: a.keyField, modelField: a.modelField, base: a.base || "",
    prefix: a.prefix || "", keyUrl: a.keyUrl || "", free: !!a.free, web: !!a.web, steps: a[lang] || a.ko,
    nick: "", role: ROLES[a.id] ? ROLES[a.id][lang] : "",
    ex: EXAMPLES[a.id] ? { q: EXAMPLES[a.id].q[lang], a: EXAMPLES[a.id].a[lang] } : null,
    svg: avatarSvg(a.kind === "app" ? "app" : a.id, 64, a.label),
  }));
  const data = {
    t, lang, csrf: sess.csrf, st, ais, customSlots: CUSTOM_SLOTS, customSvg: avatarSvg("custom", 64),
    heroSvg: ["claude", "gemini", "gpt", "solar"].map((id) => avatarSvg(id, 72)),
    dataCards: Object.fromEntries(Object.entries(DATA_CARDS).map(([k, v]) => [k, { label: v.label, url: v.url, steps: v[lang] || v.ko }])),
  };
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${t.title}</title><style>${CSS}</style></head><body>
<header><div class="brand">${lang === "en" ? "Hanbang" : `한방 <span class=mut style="font-weight:500">Hanbang</span>`}</div><div class="hb"><button id="lg" class="ghost">${t.lang}</button><button id="lo" class="ghost">${t.logout}</button></div></header>
<main><div id="intro"><h1>${t.title}</h1><p class="sub">${t.sub}</p></div><ol id="stepper"></ol><section id="panel"></section>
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
a{color:var(--acc)}.check{display:flex;gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line)}.check:last-child{border:0}.dot{width:22px;height:22px;border-radius:50%;background:var(--okb);color:var(--ok);display:grid;place-items:center;font-size:13px;flex:none}
.nav{position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:space-between;gap:10px;padding:12px 16px;background:linear-gradient(transparent,var(--bg) 30%);max-width:760px;margin:0 auto}
.sheet{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:flex-end;justify-content:center;z-index:9}.sheet[hidden]{display:none}
.sheet-in{background:var(--card);width:100%;max-width:620px;max-height:90vh;overflow:auto;border-radius:20px 20px 0 0;padding:18px 18px 26px}
.hero{display:flex;gap:14px;align-items:center}.hero svg{border-radius:18px}.box{border:1px solid var(--line);border-radius:14px;padding:12px;margin-top:10px}
details summary{cursor:pointer;color:var(--mut);font-size:13px;margin-top:10px}code{font-size:12.5px;background:var(--bg);padding:1px 5px;border-radius:6px;word-break:break-all}
`;

// Client script: builds the wizard from D. All user-provided text goes through esc() or textContent.
const JS = `
const T=D.t;let step=0,S=D.st;const $=s=>document.querySelector(s);
const esc=x=>String(x==null?"":x).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function api(p,b){const r=await fetch(p,{method:"POST",headers:{"content-type":"application/json","x-csrf":D.csrf},body:JSON.stringify(b||{})});return r.json()}
const F=k=>S.fields[k]||{};const on=a=>a.kind!=="app"&&F(a.keyField).set&&F("OFF_"+a.id.toUpperCase()).value!=="1";
const customOn=i=>F("CUSTOM"+i+"_KEY").set&&F("CUSTOM"+i+"_NAME").value&&F("OFF_CUSTOM"+i).value!=="1";
const anyAI=()=>D.ais.some(on)||[...Array(D.customSlots)].some((_,i)=>customOn(i+1));
const done=[()=>true,anyAI,()=>S.groups.length>0,()=>D.ais.some(a=>on(a)&&F("TG_TOKEN_"+a.id.toUpperCase()).set),()=>F("NOTION_TOKEN").set||F("GDRIVE_SA_JSON").set,()=>S.agents.length>0];
function stepper(){$("#stepper").innerHTML=T.steps.map((s,i)=>'<li class="'+(i===step?"on ":"")+(done[i]()&&i!==step?"ok":"")+'" data-i="'+i+'">'+(i+1)+". "+esc(s)+"</li>").join("");
for(const li of document.querySelectorAll("#stepper li"))li.onclick=()=>go(+li.dataset.i);
$("#prev").style.visibility=step?"visible":"hidden";$("#next").textContent=step===T.steps.length-1?T.done:T.next}
function go(i){step=Math.max(0,Math.min(T.steps.length-1,i));$("#intro").hidden=step>0;stepper();render();scrollTo(0,0)}
$("#prev").onclick=()=>go(step-1);$("#next").onclick=()=>{if(step===T.steps.length-1){$("#panel").innerHTML="<h2>🎉 "+esc(T.finish)+"</h2>";return}go(step+1)};
$("#lo").onclick=async()=>{await api("/admin/logout");location.reload()};$("#lg").onclick=async()=>{await api("/admin/lang",{lang:D.lang==="en"?"ko":"en"});location.reload()};
const badge=a=>a.kind==="app"?'<span class="tag">'+esc(a.steps[a.steps.length-1])+"</span>":(on(a)?'<span class="tag ok">✓ '+T.badge_on+"</span>":F(a.keyField).set?'<span class="tag">'+T.badge_off+"</span>":'<span class="tag">'+T.badge_key+"</span>")+(a.free?'<span class="tag">'+T.badge_free+"</span>":'<span class="tag pay">'+T.badge_paid+"</span>")+(a.web?'<span class="tag">'+T.badge_web+"</span>":"");
function card(a){return '<button class="ai'+(on(a)?" sel":"")+'" data-id="'+a.id+'">'+a.svg+"<div><b>"+esc(a.label)+'</b><span class="nick">'+esc(a.maker)+'</span><div class="role">'+esc(a.role)+"</div>"+badge(a)+(a.ex?'<span class="tag ex">▶ '+T.ex_btn+"</span>":"")+"</div></button>"}
function render(){const P=$("#panel");
if(step===0){P.innerHTML='<div class="hero2"><span class="pill">'+T.hero_tag+"</span><h1>"+T.hero_h+"</h1><p>"+T.hero_p+'</p><div class="faces">'+D.heroSvg.map((x,i)=>'<span style="transform:rotate('+[-6,3,-2,5][i]+'deg)">'+x+"</span>").join("")+'</div></div><h2 style="margin-top:18px">'+T.s1_h+"</h2>"+'<div class="check"><span class="dot">✓</span><div>'+T.s1_bot+" <b>@"+esc(S.bot||"")+'</b></div></div><div class="check"><span class="dot">✓</span><div>'+T.s1_owner+" · "+T.s1_ok+"</div></div><p style=margin-top:12px>"+T.s1_p+'</p><button class="pri" id="g2">'+T.s1_go+"</button>";$("#g2").onclick=()=>go(1)}
if(step===1){P.innerHTML="<h2>"+T.s2_h+'</h2><p class="mut">'+T.s2_p+'</p><details class="box cost"'+(anyAI()?"":" open")+'><summary><b>'+T.cost_h+'</b></summary><ul class="steps">'+T.cost.map(x=>"<li>"+esc(x)+"</li>").join("")+'</ul></details><div class="grid">'+D.ais.filter(a=>a.kind!=="app").map(card).join("")+"</div><h3>"+T.custom_h+'</h3><p class="mut">'+T.custom_p+'</p><div class="grid">'+[...Array(D.customSlots)].map((_,i)=>{const n=i+1,nm=F("CUSTOM"+n+"_NAME").value;return '<button class="ai'+(customOn(n)?" sel":"")+'" data-custom="'+n+'">'+D.customSvg+"<div><b>"+esc(nm||("+ "+T.custom_h))+'</b><div class="role">OpenAI-compatible</div>'+(customOn(n)?'<span class="tag ok">✓ '+T.badge_on+"</span>":"")+"</div></button>"}).join("")+"</div>";
for(const b of P.querySelectorAll("[data-id]"))b.onclick=()=>openAI(D.ais.find(a=>a.id===b.dataset.id));for(const b of P.querySelectorAll("[data-custom]"))b.onclick=()=>openCustom(+b.dataset.custom)}
if(step===2){P.innerHTML="<h2>"+T.s3_h+'</h2><ol class="steps">'+T.s3_steps.map(s=>"<li>"+esc(s)+"</li>").join("")+"</ol><h3>"+T.s3_list+"</h3>"+(S.groups.length?S.groups.map(g=>'<div class="check"><span class="dot">✓</span><div>'+esc(g.title||"(group)")+(g.data_on?' <span class="tag">/data on</span>':"")+"</div></div>").join(""):'<p class="mut">'+T.s3_none+"</p>")+'<button id="rc">'+T.s3_check+"</button>";$("#rc").onclick=refresh}
if(step===3){const act=D.ais.filter(on);P.innerHTML="<h2>"+T.s4_h+'</h2><p class="mut">'+T.s4_p+'</p><ol class="steps">'+T.s4_steps.map(s=>"<li>"+esc(s)+"</li>").join("")+"</ol>"+(act.length?act.map(a=>{const k="TG_TOKEN_"+a.id.toUpperCase(),f=F(k);return '<div class="box"><div class="hero">'+a.svg+"<div><b>"+esc(a.label)+"</b> · "+esc(a.maker)+"<br>"+(f.set?'<span class="tag ok">✓ '+esc(f.hint)+"</span>":"")+'</div></div><label>'+T.bot_token+'<input type="password" id="v-'+k+'" placeholder="123456:AA…" autocomplete="off"></label><div class="row"><button data-t="'+k+'">'+T.test+'</button><button class="pri" data-s="'+k+'">'+T.save+'</button><span class="r" id="r-'+k+'"></span></div></div>'}).join(""):'<p class="mut">'+T.s4_none+"</p>");wire(P)}
if(step===4){P.innerHTML="<h2>"+T.s5_h+'</h2><p class="mut">'+T.s5_p+"</p>"+Object.entries(D.dataCards).map(([k,c])=>{const f=F(k);return '<div class="box"><b>'+esc(c.label)+"</b> "+(f.set?'<span class="tag ok">✓ '+esc(f.hint)+"</span>":"")+'<br><a href="'+c.url+'" target="_blank" rel="noopener">'+T.where+' ↗</a><ol class="steps">'+c.steps.map(s=>"<li>"+esc(s)+"</li>").join("")+"</ol>"+(k==="GDRIVE_SA_JSON"?'<textarea id="v-'+k+'" rows="4" placeholder="{ &quot;type&quot;: &quot;service_account&quot;, … }"></textarea>':'<input type="password" id="v-'+k+'" placeholder="ntn_…" autocomplete="off">')+'<div class="row"><button data-t="'+k+'">'+T.test+'</button><button class="pri" data-s="'+k+'">'+T.save+"</button>"+(f.from==="page"?'<button data-c="'+k+'">'+T.clear+"</button>":"")+'<span class="r" id="r-'+k+'"></span></div></div>'}).join("");wire(P)}
if(step===5){P.innerHTML="<h2>"+T.s6_h+'</h2><p class="mut">'+T.s6_p+'</p><div class="grid">'+D.ais.filter(a=>a.kind==="app").map(a=>'<div class="ai" style="cursor:default">'+a.svg+"<div><b>"+esc(a.label)+'</b><ol class="steps" style="margin:4px 0 0">'+a.steps.map(s=>"<li>"+esc(s)+"</li>").join("")+"</ol></div></div>").join("")+"</div><h3>"+T.s6_agents+"</h3>"+(S.agents.length?S.agents.map(g=>'<div class="check"><span class="dot">✓</span><div>'+esc(g.name)+' <span class="tag">'+esc(g.role)+"</span></div></div>").join(""):'<p class="mut">—</p>')}}
function sheet(h){$("#sheet-in").innerHTML=h+'<div class="row" style="justify-content:flex-end"><button id="cl">'+T.close+"</button></div>";$("#sheet").hidden=false;$("#cl").onclick=closeSheet;wire($("#sheet-in"))}
function closeSheet(){$("#sheet").hidden=true;render();stepper()}
$("#sheet").onclick=e=>{if(e.target.id==="sheet")closeSheet()};
function openAI(a){const ID=a.id.toUpperCase(),f=F(a.keyField),paused=F("OFF_"+ID).value==="1";
sheet('<div class="hero">'+a.svg+"<div><h2>"+esc(a.label)+' <span class="mut" style="font-size:14px">'+esc(a.maker)+'</span></h2><div class="mut">'+esc(a.role)+"</div>"+(f.set?'<span class="tag ok">✓ '+(f.from==="file"?T.set_file:T.set_page)+" · "+esc(f.hint)+"</span>":"")+'</div></div>'+(a.ex?'<h3>'+T.ex_h+'</h3><div class="chat"><div class="me"><small>'+T.you+"</small>"+esc(a.ex.q)+'</div><div class="bot">'+a.svg.replace(/width="64" height="64"/,'width="28" height="28"')+"<div><small>"+esc(a.label)+"</small>"+esc(a.ex.a)+'</div></div><p class="mut" style="font-size:12px;margin:6px 0 0">'+T.ex_note+"</p></div>":"")+'<p class="box cost" style="font-size:13px">💳 '+T.cost_card+'</p><h3>'+T.how+'</h3><a href="'+a.keyUrl+'" target="_blank" rel="noopener">'+T.where+": "+esc(a.keyUrl.replace("https://",""))+' ↗</a><ol class="steps">'+a.steps.map(s=>"<li>"+esc(s)+"</li>").join("")+"</ol><label>"+T.key+'<input type="password" id="v-'+a.keyField+'" placeholder="'+esc(a.prefix)+'…" autocomplete="off" spellcheck="false"></label><label>'+T.model+'<input id="v-'+a.modelField+'" list="ml-'+a.modelField+'" value="'+esc(F(a.modelField).value)+'"><datalist id="ml-'+a.modelField+'"></datalist></label>'+(a.kind==="chat"?'<details><summary>'+T.adv+"</summary><label>"+T.base+'<input id="v-BASE_'+ID+'" value="'+esc(F("BASE_"+ID).value)+'" placeholder="'+esc(a.base)+'"></label></details>':"")+'<div class="row"><button data-t="'+a.keyField+'" data-m="'+a.modelField+'" data-b="BASE_'+ID+'">'+T.test+'</button><button class="pri" data-s="'+a.keyField+'" data-also="'+a.modelField+(a.kind==="chat"?",BASE_"+ID:"")+'">'+T.save+"</button>"+(f.set?'<button data-pause="'+ID+'">'+(paused?T.resume:T.pause)+"</button>":"")+(f.from==="page"?'<button data-c="'+a.keyField+'">'+T.clear+"</button>":"")+'<span class="r" id="r-'+a.keyField+'"></span></div>')}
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
function notice(key, status) {
  return html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>한방 Hanbang</title><body style="font:16px/1.6 system-ui;max-width:560px;margin:48px auto;padding:0 18px">${avatarSvg("app", 72)}<p>${TXT.ko[key]}</p><p style="color:#888">${TXT.en[key]}</p></body>`, status);
}
function json(o, status = 200) { return new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }); }
