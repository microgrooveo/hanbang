// Web chat room (/admin/room): people and AIs in one room in the browser, no chat app needed.
// Works on phones: mobile-first layout plus a web app manifest, so iPhone (Safari → Share → Add to Home Screen)
// and Android (Chrome → Install app) can open it full screen like an app.
// Who can enter: the owner (signed in to the setup page) and people the owner invited with a link.
// Invite links are reusable by that person for 30 days (needed because a home-screen app does not share
// Safari's cookies), and the owner can revoke them. Only hashes of tokens are stored.

import { now, randomKey, sha256, saveMsg, audit, decideApproval } from "./core.js";
import { session, withConfig } from "./settings.js";
import { avatarSvg, bangiIconSvg } from "./avatars.js";
import { iconPng } from "./icons.js";

const ROOM = "wb:main";
const GUEST_TTL = 30 * 86400;
const MAX_TEXT = 4000;

const TX = {
  en: { title: "Hanbang room", ph: "Message (start with a name)", send: "Send", invite: "Invite", invite_name: "Their name", invite_go: "Make link", invite_note: "Send this link to them. They can add the page to their home screen. You can revoke it below.", revoke: "Revoke", people: "Invited", settings: "Settings", thinking: "is thinking…", empty: "Say hi. Tap a name below to call an AI, or \"everyone\" to call them all.", no_ai: "No AI is on yet. Open Settings and add a key.", turn_on: "Turn on an AI →", off_ai: "{n} is not turned on yet. The room owner can add its key in Settings.", everyone: "everyone", add_home: "On your phone: Share → Add to Home Screen to use this like an app.", denied: "This link is not valid. Ask the room owner for a new one.", copied: "Copied", share: "Share", name_need: "Type a name first", approve: "Approve", reject: "Reject", team: "team", team_tip: "Plan, research, review and a conclusion. Works with one AI (about 4 calls)." },
  ko: { title: "한방 채팅방", ph: "메시지 (AI 이름부터)", send: "보내기", invite: "초대", invite_name: "초대할 사람 이름", invite_go: "링크 만들기", invite_note: "이 링크를 그 사람에게 보내세요. 폰 홈 화면에 추가해 앱처럼 쓸 수 있어요. 아래에서 언제든 막을 수 있어요.", revoke: "막기", people: "초대한 사람", settings: "설정", thinking: "답하는 중…", empty: "인사해 보세요. 아래 이름을 누르면 그 AI를 부르고, \"다들\"을 누르면 모두 불러요.", no_ai: "켜진 AI가 없어요. 설정에서 키를 넣어 주세요.", turn_on: "AI 켜러 가기 →", off_ai: "{n}은(는) 아직 꺼져 있어요. 방장이 설정에서 키를 넣으면 켜져요.", everyone: "다들", add_home: "폰에서는 공유 → 홈 화면에 추가 하면 앱처럼 쓸 수 있어요.", denied: "쓸 수 없는 링크예요. 방장에게 새 링크를 받아 주세요.", copied: "복사됨", share: "공유", name_need: "이름을 먼저 적어 주세요", approve: "승인", reject: "거절", team: "팀", team_tip: "계획 → 조사 → 검토 → 결론. AI 하나로도 돼요(호출 약 4번)." },
  ja: { title: "Hanbang ルーム", ph: "メッセージ(AIの名前から)", send: "送信", invite: "招待", invite_name: "招待する人の名前", invite_go: "リンクを作る", invite_note: "このリンクを相手に送ってください。ホーム画面に追加するとアプリのように使えます。下でいつでも無効にできます。", revoke: "無効にする", people: "招待した人", settings: "設定", thinking: "考え中…", empty: "あいさつしてみましょう。下の名前を押すとそのAIを、「みんな」で全員を呼びます。", no_ai: "AIがまだオンになっていません。設定でキーを入れてください。", turn_on: "AIをオンにする →", off_ai: "{n} はまだオフです。オーナーが設定でキーを入れるとオンになります。", everyone: "みんな", add_home: "スマホでは 共有 → ホーム画面に追加 でアプリのように使えます。", denied: "このリンクは使えません。オーナーに新しいリンクをもらってください。", copied: "コピーしました", share: "共有", name_need: "名前を入力してください", approve: "承認", reject: "却下", team: "チーム", team_tip: "計画 → 調査 → レビュー → まとめ。AI 1つでも動きます(約4回の呼び出し)。" },
};
const pickLang = (req, l) => (TX[l] ? l : (() => { const a = (req.headers.get("accept-language") || "").toLowerCase(); return a.startsWith("ko") ? "ko" : a.startsWith("ja") ? "ja" : "en"; })());

const SEC = {
  "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const html = (b, status = 200) => new Response(b, { status, headers: { "content-type": "text/html; charset=utf-8", ...SEC } });

// Who is asking: the owner (setup-page session) or an invited guest.
async function whoAmI(env, req) {
  const own = await session(env, req);
  if (own) return { kind: "owner", name: "Owner", lang: own.lang, csrf: own.csrf };
  const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)hb_g=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const row = await env.DB.prepare("SELECT name, chat_id, exp FROM people WHERE token_hash = ? AND kind = 'guest' AND used = 0").bind(await sha256(m[1])).first();
  if (!row || row.exp < now()) return null;
  return { kind: "guest", name: row.name, chatId: row.chat_id, lang: null, csrf: (await sha256(`csrf:${m[1]}`)).slice(0, 32) };
}

async function ensureRoom(env, lang) {
  await env.DB.prepare("INSERT OR IGNORE INTO chats (chat_id, title, bound_at, lang) VALUES (?, ?, ?, ?)").bind(ROOM, "Web room", now(), lang || "en").run();
  return await env.DB.prepare("SELECT chat_id, lang, data_on FROM chats WHERE chat_id = ?").bind(ROOM).first();
}

export async function handleRoom(req, cfg, url, ctx, api, signIn) {
  const env = cfg;
  const p = url.pathname.replace(/\/+$/, "");

  // Web app manifest. With ?t=<invite> the home-screen app opens that invite, so an invited person stays signed in
  // inside the installed app (iPhone home-screen apps do not share Safari's cookies).
  if (p === "/admin/room/manifest.webmanifest") {
    const t = url.searchParams.get("t");
    const start = t && /^[A-Za-z0-9_-]{20,80}$/.test(t) ? `/admin/join/${t}` : "/admin/room";
    return new Response(JSON.stringify({
      name: "Hanbang", short_name: "Hanbang", start_url: start, scope: "/admin/", display: "standalone",
      background_color: "#f7f6f3", theme_color: "#5b3fd6", icons: [{ src: "/admin/room/icon-180.png", sizes: "180x180", type: "image/png" }, { src: "/admin/room/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }, { src: "/admin/room/icon.svg", sizes: "any", type: "image/svg+xml" }],
    }), { headers: { "content-type": "application/manifest+json", "cache-control": "no-store" } });
  }
  if (p === "/admin/room/icon.svg") return new Response(bangiIconSvg(512), { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } });
  const pm = p.match(/^\/admin\/room\/icon-(180|512)\.png$/);
  if (pm) return new Response(iconPng(pm[1]), { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });

  // Opening an invite link: becomes a guest session (cookie) for this browser or home-screen app.
  if ((p === "/admin/join" || p.startsWith("/admin/join/")) && req.method === "GET") {
    const t = p.startsWith("/admin/join/") ? p.slice(12) : url.searchParams.get("t") || "";
    const inv = /^[A-Za-z0-9_-]{20,80}$/.test(t) ? await env.DB.prepare("SELECT name, chat_id, exp, used FROM people WHERE token_hash = ? AND kind = 'invite'").bind(await sha256(t)).first() : null;
    const l = pickLang(req);
    if (!inv || inv.used || inv.exp < now()) return html(page(l, `<p style="padding:24px">${TX[l].denied}</p>`, ""), 403);
    const g = randomKey(24);
    await env.DB.prepare("INSERT INTO people (token_hash, kind, chat_id, name, exp, used) VALUES (?, 'guest', ?, ?, ?, 0)").bind(await sha256(g), inv.chat_id, inv.name, inv.exp).run();
    return new Response(null, { status: 302, headers: { location: `/admin/room?t=${t}`, "cache-control": "no-store",
      "set-cookie": `hb_g=${g}; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.max(60, inv.exp - now())}` } });
  }

  const me = await whoAmI(env, req);
  if (!me) return signIn(req, "/admin/room");
  const chat = await ensureRoom(env, me.lang);
  const lang = me.lang || chat.lang || pickLang(req);

  if (p === "/admin/room" && req.method === "GET") {
    const t = url.searchParams.get("t");
    const ais = api.activeProviders(env).map((x) => ({ id: x.id, label: x.label }));
    return html(page(lang, roomBody(lang, me, ais), t && /^[A-Za-z0-9_-]{20,80}$/.test(t) ? t : ""));
  }

  if (req.method !== "POST") return json({ error: "not_found" }, 404);
  if (req.headers.get("origin") !== url.origin || req.headers.get("x-csrf") !== me.csrf) return json({ error: "forbidden" }, 403);
  const body = await req.json().catch(() => ({}));

  if (p === "/admin/room/msgs") {
    const since = Math.max(0, Number(body.since) || 0);
    const rows = since
      ? await env.DB.prepare("SELECT id, who, text, source, ts FROM messages WHERE chat_id = ? AND id > ? ORDER BY id LIMIT 100").bind(ROOM, since).all()
      : await env.DB.prepare("SELECT * FROM (SELECT id, who, text, source, ts FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 60) ORDER BY id").bind(ROOM).all();
    const ty = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(`typing:${ROOM}`).first();
    let typing = null;
    if (ty) { const [who, ts] = String(ty.v).split("|"); if (now() - Number(ts) < 40) typing = who; }
    const lastAi = await env.DB.prepare("SELECT who, ts FROM messages WHERE chat_id = ? AND source = 'ai' ORDER BY id DESC LIMIT 1").bind(ROOM).first();
    if (typing && lastAi && ty && lastAi.ts >= Number(String(ty.v).split("|")[1]) && String(lastAi.who).startsWith(typing)) typing = null;
    return json({ msgs: rows.results || [], typing });
  }

  if (p === "/admin/room/send") {
    const text = String(body.text || "").trim().slice(0, MAX_TEXT);
    if (!text) return json({ ok: true });
    const who = me.kind === "owner" ? (body.name && String(body.name).slice(0, 30)) || "Owner" : me.name;
    await saveMsg(env, ROOM, who, text, "tg", null);
    if (api.isSaveRequest(text)) { await saveMsg(env, ROOM, "Hanbang", await api.saveToNotion(env, ROOM, me.kind === "owner", lang), "sys", null); return json({ ok: true, called: [] }); }
    const called = api.whoIsCalled(env, text);
    if (!called.length) {
      const off = api.offCalled(env, text);
      if (off.length) await saveMsg(env, ROOM, "Hanbang", off[0] === "*" ? TX[lang].no_ai : TX[lang].off_ai.replace("{n}", off.join(", ")), "sys", null);
    }
    if (called.length) ctx.waitUntil(api.startRun(env, ROOM, called, null, lang, { body: text, isOwner: me.kind === "owner", dataOn: !!chat.data_on, who, userKey: `wb:${who}` }));
    return json({ ok: true, called: called.map((x) => x.label) });
  }

  if (me.kind !== "owner") return json({ error: "owner_only" }, 403);

  if (p === "/admin/room/invite") {
    const name = String(body.name || "").trim().slice(0, 30);
    if (!name) return json({ error: "name" }, 400);
    const t = randomKey(24);
    await env.DB.prepare("INSERT INTO people (token_hash, kind, chat_id, name, exp, used) VALUES (?, 'invite', ?, ?, ?, 0)").bind(await sha256(t), ROOM, name, now() + GUEST_TTL).run();
    await audit(env, ROOM, "owner", "room_invite", name);
    return json({ link: `${url.origin}/admin/join/${t}` }); // token in the path: some apps drop "?…" from links
  }
  if (p === "/admin/room/approve") {
    const id = parseInt(body.id, 10);
    const status = body.ok ? "approved" : "rejected";
    const d = id ? await decideApproval(env, id, status, "Owner", ROOM) : { error: "missing_id" };
    if (d.error) return json({ error: d.error }, 409);
    await saveMsg(env, ROOM, "Hanbang", `#${id} ${status === "approved" ? "✅" : "❌"} ${status} by Owner`, "sys", null);
    return json({ ok: true, status });
  }
  if (p === "/admin/room/people") {
    const r = await env.DB.prepare("SELECT name, exp FROM people WHERE chat_id = ? AND kind = 'invite' AND used = 0 AND exp > ? ORDER BY exp DESC").bind(ROOM, now()).all();
    return json({ people: [...new Map((r.results || []).map((x) => [x.name, x])).values()] });
  }
  if (p === "/admin/room/revoke") {
    const name = String(body.name || "").slice(0, 30);
    await env.DB.prepare("UPDATE people SET used = 1 WHERE chat_id = ? AND name = ?").bind(ROOM, name).run(); // blocks the link and every device it opened
    await audit(env, ROOM, "owner", "room_revoke", name);
    return json({ ok: true });
  }
  return json({ error: "not_found" }, 404);
}

function page(lang, body, inviteToken) {
  const t = TX[lang] || TX.en;
  const man = `/admin/room/manifest.webmanifest${inviteToken ? `?t=${inviteToken}` : ""}`;
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<meta name="theme-color" content="#5b3fd6"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="apple-mobile-web-app-title" content="Hanbang">
<link rel="manifest" href="${man}"><link rel="apple-touch-icon" href="/admin/room/icon-180.png"><link rel="icon" type="image/svg+xml" href="/admin/room/icon.svg"><title>${t.title}</title>
<style>
:root{--bg:#f7f6f3;--card:#fff;--fg:#1f1d24;--mut:#77737f;--line:#e6e3ec;--acc:#5b3fd6;--me:#ece6ff;--ai:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#15141a;--card:#1f1d26;--fg:#eceaf2;--mut:#9a96a6;--line:#2e2b38;--me:#2f2754;--ai:#1f1d26}}
*{box-sizing:border-box}html,body{height:100%;margin:0}body{font:16px/1.5 system-ui,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;background:var(--bg);color:var(--fg);display:flex;flex-direction:column}
header{display:flex;align-items:center;gap:10px;padding:calc(env(safe-area-inset-top) + 10px) 14px 10px;border-bottom:1px solid var(--line);background:var(--card)}
header h1{font-size:17px;margin:0;flex:1}header a,header a,header button{font-weight:600;}header button{font:inherit;font-size:14px;color:var(--acc);background:none;border:0;padding:6px 4px;text-decoration:none;cursor:pointer}
#log{flex:1;overflow-y:auto;padding:14px 12px;-webkit-overflow-scrolling:touch}
.m{max-width:88%;margin:0 0 10px;padding:9px 12px;border-radius:16px;white-space:pre-wrap;word-wrap:break-word;border:1px solid var(--line);background:var(--ai)}
.m.me{margin-left:auto;background:var(--me);border-color:transparent}.m.sys{max-width:100%;background:none;border:0;color:var(--mut);font-size:13px;text-align:center}
.who{font-size:12px;color:var(--mut);margin-bottom:2px}.m code{font-family:ui-monospace,monospace;background:rgba(127,127,127,.15);padding:1px 4px;border-radius:5px}.m pre{white-space:pre-wrap;background:rgba(127,127,127,.12);padding:8px;border-radius:8px;margin:6px 0}
.ty{color:var(--mut);font-size:13px;padding:0 14px 6px;min-height:20px}.empty{color:var(--mut);text-align:center;padding:30px 20px;font-size:14px}.empty .go{display:inline-block;margin-top:6px;background:var(--acc);color:#fff;text-decoration:none;font-weight:600;font-size:16px;padding:12px 20px;border-radius:12px}
.chips{display:flex;gap:6px;overflow-x:auto;padding:6px 10px 0}.chips button{flex:none;font:inherit;font-size:13px;padding:6px 11px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--fg)}
form{display:flex;gap:8px;padding:8px 10px calc(env(safe-area-inset-bottom) + 8px);background:var(--card);border-top:1px solid var(--line);margin-top:6px}
textarea{flex:1;font:inherit;font-size:16px;resize:none;max-height:140px;padding:10px 12px;border:1px solid var(--line);border-radius:18px;background:var(--bg);color:var(--fg)}
form button{font:inherit;font-weight:600;border:0;border-radius:18px;padding:0 16px;background:var(--acc);color:#fff}
dialog{border:0;border-radius:16px;padding:18px;width:min(92vw,420px);background:var(--card);color:var(--fg)}dialog input{width:100%;font:inherit;font-size:16px;padding:10px;border:1px solid var(--line);border-radius:10px;margin:8px 0;background:var(--bg);color:var(--fg)}
dialog button{font:inherit;padding:8px 14px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg)}dialog .pri{background:var(--acc);border-color:var(--acc);color:#fff}
.link{word-break:break-all;font-size:13px;background:var(--bg);padding:8px;border-radius:8px;margin:8px 0}.hint{font-size:12px;color:var(--mut);text-align:center;padding:4px 10px 0}
</style></head><body>${body}</body></html>`;
}

function roomBody(lang, me, ais) {
  const t = TX[lang] || TX.en;
  const D = JSON.stringify({ t, ais, owner: me.kind === "owner", me: me.kind === "owner" ? "Owner" : me.name, csrf: me.csrf }).replace(/</g, "\\u003c");
  return `<header><h1>${t.title}</h1>${me.kind === "owner" ? `<button id="inv">${t.invite}</button><a href="/admin">${t.settings}</a>` : ""}</header>
<div id="log"></div><div class="ty" id="ty"></div><div class="chips" id="chips"></div><div class="hint" id="hint"></div>
<form id="f"><textarea id="tx" rows="1" placeholder="${t.ph}" autocomplete="off"></textarea><button>${t.send}</button></form>
<dialog id="dlg"><b>${t.invite}</b><input id="nm" placeholder="${t.invite_name}" maxlength="30"><div class="row"><button class="pri" id="mk">${t.invite_go}</button> <button id="cl">✕</button></div><div id="out"></div><p><b>${t.people}</b></p><div id="ppl"></div></dialog>
<script>
const D=${D},T=D.t,$=s=>document.querySelector(s);let last=0,busy=false;
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const md=s=>esc(s).replace(/\`\`\`[a-z0-9_-]*\\n?([\\s\\S]*?)\`\`\`/gi,"<pre>$1</pre>").replace(/\`([^\`\\n]+)\`/g,"<code>$1</code>").replace(/\\*\\*([^*\\n]+)\\*\\*/g,"<b>$1</b>").replace(/(https?:\\/\\/[^\\s<]+)/g,'<a href="$1" target="_blank" rel="noopener">$1</a>');
async function api(p,b){const r=await fetch(p,{method:"POST",headers:{"content-type":"application/json","x-csrf":D.csrf},body:JSON.stringify(b||{})});if(r.status===401||r.status===403){location.reload();return{}}return r.json()}
function add(m){const log=$("#log");if(!m.pending&&m.source==="tg"&&m.who===D.me){const p=[...log.querySelectorAll("[data-p]")].find(x=>x.dataset.p===m.text);if(p){p.removeAttribute("data-p");p.style.opacity="";return}}const e=$(".empty");if(e)e.remove();const d=document.createElement("div");const mine=m.source==="tg"&&m.who===D.me;d.className="m"+(mine?" me":"")+(m.source==="sys"?" sys":"");if(m.pending){d.dataset.p=m.text;d.style.opacity=".6"}const ap=m.source==="sys"&&/\\[approval:(\\d+)\\]\\s*$/.exec(m.text);const txt=ap?m.text.replace(/\\n?\\[approval:\\d+\\]\\s*$/,""):m.text;d.innerHTML=(mine||m.source==="sys"?"":'<div class="who">'+esc(m.who)+(m.source==="ai"?" · AI":"")+"</div>")+md(txt)+(ap&&D.owner?'<div style="margin-top:6px"><button data-apv="'+ap[1]+'" data-ok="1" style="font:inherit;font-weight:600;padding:8px 14px;border-radius:10px;border:0;background:var(--acc);color:#fff">✅ '+esc(T.approve)+'</button> <button data-apv="'+ap[1]+'" style="font:inherit;padding:8px 14px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg)">'+esc(T.reject)+"</button></div>":"");if(ap)for(const b of d.querySelectorAll("[data-apv]"))b.onclick=async()=>{for(const x of d.querySelectorAll("[data-apv]"))x.disabled=true;await api("/admin/room/approve",{id:b.dataset.apv,ok:!!b.dataset.ok});poll()};log.appendChild(d)}
async function poll(){if(busy)return;busy=true;try{const r=await api("/admin/room/msgs",{since:last});const log=$("#log");const near=log.scrollHeight-log.scrollTop-log.clientHeight<120;for(const m of r.msgs||[]){add(m);last=Math.max(last,m.id)}if(!last&&!$(".empty")&&!log.children.length)log.innerHTML='<div class="empty">'+esc(D.ais.length?T.empty:T.no_ai)+(!D.ais.length&&D.owner?'<p><a class="go" href="/admin">'+esc(T.turn_on)+"</a></p>":"")+"</div>";$("#ty").textContent=r.typing?r.typing+" "+T.thinking:"";if(near||(r.msgs||[]).length)log.scrollTop=log.scrollHeight}catch(e){}busy=false}
$("#chips").innerHTML=D.ais.map(a=>'<button data-n="'+esc(a.label)+'">'+esc(a.label)+"</button>").join("")+(D.ais.length>1?'<button data-n="'+esc(T.everyone)+'">'+esc(T.everyone)+"</button>":"")+(D.ais.length?'<button data-n="'+esc(T.team)+'" title="'+esc(T.team_tip)+'">👥 '+esc(T.team)+"</button>":"");
for(const b of document.querySelectorAll("#chips button"))b.onclick=()=>{const x=$("#tx");x.value=b.dataset.n+", "+x.value.replace(/^\\S+,\\s*/,"");x.focus()};
if(!matchMedia("(display-mode: standalone)").matches&&!navigator.standalone&&/iphone|ipad|android/i.test(navigator.userAgent))$("#hint").textContent=T.add_home;
const tx=$("#tx");tx.oninput=()=>{tx.style.height="auto";tx.style.height=Math.min(tx.scrollHeight,140)+"px"};
tx.onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&!/iphone|android/i.test(navigator.userAgent)){e.preventDefault();$("#f").requestSubmit()}};
$("#f").onsubmit=async e=>{e.preventDefault();const v=tx.value.trim();if(!v)return;tx.value="";tx.style.height="auto";add({who:D.me,source:"tg",text:v,pending:1});$("#log").scrollTop=$("#log").scrollHeight;fastUntil=Date.now()+45000;await api("/admin/room/send",{text:v});poll()};
if(D.owner){const dlg=$("#dlg");const ppl=async()=>{const r=await api("/admin/room/people");$("#ppl").innerHTML=(r.people||[]).map(p=>'<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0">'+esc(p.name)+' <button data-rv="'+esc(p.name)+'">'+T.revoke+"</button></div>").join("")||"—";for(const b of document.querySelectorAll("[data-rv]"))b.onclick=async()=>{await api("/admin/room/revoke",{name:b.dataset.rv});ppl()}};
$("#inv").onclick=()=>{$("#out").innerHTML="";dlg.showModal();ppl()};$("#cl").onclick=()=>dlg.close();
$("#mk").onclick=async()=>{const n=$("#nm").value.trim();if(!n){$("#out").textContent=T.name_need;return}const r=await api("/admin/room/invite",{name:n});if(!r.link)return;$("#out").innerHTML='<div class="link">'+esc(r.link)+'</div><p style="font-size:13px">'+T.invite_note+'</p><button id="cp">'+(navigator.share?T.share:"Copy")+"</button>";$("#cp").onclick=async()=>{try{if(navigator.share)await navigator.share({title:"Hanbang",url:r.link});else{await navigator.clipboard.writeText(r.link);$("#cp").textContent=T.copied}}catch(e){}};ppl()}}
poll();let fastUntil=0;(function tick(){if(!document.hidden)poll();setTimeout(tick,Date.now()<fastUntil?700:2500)})();document.addEventListener("visibilitychange",()=>{if(!document.hidden)poll()});
</script>`;
}
