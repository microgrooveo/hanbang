// Web chat rooms (/admin/room): people and AIs together in the browser, no chat app needed.
// Works on phones: mobile-first layout plus a web app manifest, so iPhone (Safari → Share → Add to Home Screen)
// and Android (Chrome → Install app) open it full screen like an app, with push notifications.
// Who can enter: the owner (signed in to the setup page) and people the owner invited with a link.
// The owner can make several rooms (a room with one invited person is a 1:1 room). Invite links are reusable by
// that person for 30 days (a home-screen app does not share Safari's cookies), and the owner can revoke them.
// Only hashes of tokens are stored. New messages arrive by long polling: one request waits up to 20 s,
// so an open room costs a few thousand requests a day instead of tens of thousands.

import { now, randomKey, sha256, saveMsg, audit, decideApproval, vapidPublicKey } from "./core.js";
import { session } from "./settings.js";
import { bangiIconSvg } from "./avatars.js";
import { iconPng } from "./icons.js";
import { PASSKEY_CLIENT } from "./passkey.js";

const MAIN = "wb:main";
const GUEST_TTL = 30 * 86400;
const MAX_TEXT = 4000;
const MAX_PHOTO_B64 = 1_400_000; // about 1 MB of image after base64; the browser shrinks photos before sending
const roomOk = (r) => typeof r === "string" && /^wb:[A-Za-z0-9_-]{1,24}$/.test(r);

const TX = {
  en: { title: "Hanbang room", ph: "Message (start with a name)", send: "Send", invite: "Invite", invite_name: "Their name", invite_go: "Make link", invite_note: "Send this link to them. They can add the page to their home screen. You can revoke it below.", revoke: "Revoke", people: "Invited", settings: "Settings", thinking: "is thinking…", empty: "Say hi. Tap a name below to call an AI, or \"everyone\" to call them all.", no_ai: "No AI is on yet. Open Settings and add a key.", turn_on: "Turn on an AI →", off_ai: "{n} is not turned on yet. The room owner can add its key in Settings.", everyone: "everyone", add_home: "On your phone: Share → Add to Home Screen to use this like an app.", denied: "This link is not valid. Ask the room owner for a new one.", copied: "Copied", share: "Share", name_need: "Type a name first", approve: "Approve", reject: "Reject", team: "team", team_tip: "Plan, research, review and a conclusion. Works with one AI (about 4 calls)." , passkey: "Passkey (Face ID, fingerprint)", passkey_note: "Sign in without the password. The passkey syncs to your other devices through iCloud Keychain or Google Password Manager.", passkey_add: "Add a passkey on this device", passkey_ok: "Passkey added. Next time choose \"Sign in with a passkey\".", passkey_fail: "Could not add the passkey.", passkey_del: "Remove this passkey?", rooms: "Rooms", main_room: "Main room", new_room: "New room", new_room_note: "A room for a topic or a team. Invite one person to make it a 1:1 room.", room_name: "Room name", create: "Create", del_room: "Delete room", del_confirm: "Delete this room and all its messages and photos? This cannot be undone.", search: "Search", search_ph: "Search this room, then press Enter", no_results: "Nothing found", export: "Download this chat (.txt)", photo: "Photo", photo_big: "That photo is too big. Try a smaller one.", photo_bad: "Could not read that picture.", sending: "sending…", notify: "Notifications", notify_on: "Turn on notifications", notify_off: "Notifications are on (tap to turn off)", notify_ok: "Notifications are on for this device.", notify_fail: "Could not turn on notifications.", notify_denied: "Notifications are blocked. Allow them in your browser or phone settings.", notify_ios: "On iPhone, first add this page to your Home Screen (Share → Add to Home Screen), open it from there, then tap 🔔.", other_device: "Use on another device", other_device_note: "Makes a one-time sign-in link (15 minutes). Open it on your phone or another computer.", other_device_go: "Make a sign-in link", invite_room: "They will join this room only.", },
  ko: { title: "한방 채팅방", ph: "메시지 (AI 이름부터)", send: "보내기", invite: "초대", invite_name: "초대할 사람 이름", invite_go: "링크 만들기", invite_note: "이 링크를 그 사람에게 보내세요. 폰 홈 화면에 추가해 앱처럼 쓸 수 있어요. 아래에서 언제든 막을 수 있어요.", revoke: "막기", people: "초대한 사람", settings: "설정", thinking: "답하는 중…", empty: "인사해 보세요. 아래 이름을 누르면 그 AI를 부르고, \"다들\"을 누르면 모두 불러요.", no_ai: "켜진 AI가 없어요. 설정에서 키를 넣어 주세요.", turn_on: "AI 켜러 가기 →", off_ai: "{n}은(는) 아직 꺼져 있어요. 방장이 설정에서 키를 넣으면 켜져요.", everyone: "다들", add_home: "폰에서는 공유 → 홈 화면에 추가 하면 앱처럼 쓸 수 있어요.", denied: "쓸 수 없는 링크예요. 방장에게 새 링크를 받아 주세요.", copied: "복사됨", share: "공유", name_need: "이름을 먼저 적어 주세요", approve: "승인", reject: "거절", team: "팀", team_tip: "계획 → 조사 → 검토 → 결론. AI 하나로도 돼요(호출 약 4번)." , passkey: "패스키 (Face ID·지문)", passkey_note: "비밀번호 없이 로그인해요. 패스키는 iCloud 키체인이나 구글 비밀번호 관리자로 다른 기기에도 따라가요.", passkey_add: "이 기기에 패스키 추가", passkey_ok: "패스키를 추가했어요. 다음부터 \"패스키로 로그인\"을 누르세요.", passkey_fail: "패스키를 추가하지 못했어요.", passkey_del: "이 패스키를 지울까요?", rooms: "방 목록", main_room: "기본 방", new_room: "새 방 만들기", new_room_note: "주제나 팀별로 방을 나눠요. 한 사람만 초대하면 1:1 방이 돼요.", room_name: "방 이름", create: "만들기", del_room: "방 삭제", del_confirm: "이 방과 모든 메시지·사진을 지울까요? 되돌릴 수 없어요.", search: "검색", search_ph: "이 방에서 찾을 말을 적고 Enter", no_results: "찾는 내용이 없어요", export: "대화 내려받기 (.txt)", photo: "사진", photo_big: "사진이 너무 커요. 더 작은 사진으로 해 주세요.", photo_bad: "사진을 읽지 못했어요.", sending: "보내는 중…", notify: "알림", notify_on: "알림 켜기", notify_off: "알림이 켜져 있어요 (누르면 끄기)", notify_ok: "이 기기에서 알림이 켜졌어요.", notify_fail: "알림을 켜지 못했어요.", notify_denied: "알림이 차단돼 있어요. 브라우저나 폰 설정에서 허용해 주세요.", notify_ios: "아이폰은 먼저 이 페이지를 홈 화면에 추가하고(공유 → 홈 화면에 추가), 홈 화면에서 연 다음 🔔을 눌러 주세요.", other_device: "다른 기기에서 쓰기", other_device_note: "15분짜리 일회용 로그인 링크를 만들어요. 폰이나 다른 컴퓨터에서 여세요.", other_device_go: "로그인 링크 만들기", invite_room: "이 방에만 들어올 수 있어요.", },
  ja: { title: "Hanbang ルーム", ph: "メッセージ(AIの名前から)", send: "送信", invite: "招待", invite_name: "招待する人の名前", invite_go: "リンクを作る", invite_note: "このリンクを相手に送ってください。ホーム画面に追加するとアプリのように使えます。下でいつでも無効にできます。", revoke: "無効にする", people: "招待した人", settings: "設定", thinking: "考え中…", empty: "あいさつしてみましょう。下の名前を押すとそのAIを、「みんな」で全員を呼びます。", no_ai: "AIがまだオンになっていません。設定でキーを入れてください。", turn_on: "AIをオンにする →", off_ai: "{n} はまだオフです。オーナーが設定でキーを入れるとオンになります。", everyone: "みんな", add_home: "スマホでは 共有 → ホーム画面に追加 でアプリのように使えます。", denied: "このリンクは使えません。オーナーに新しいリンクをもらってください。", copied: "コピーしました", share: "共有", name_need: "名前を入力してください", approve: "承認", reject: "却下", team: "チーム", team_tip: "計画 → 調査 → レビュー → まとめ。AI 1つでも動きます(約4回の呼び出し)。" , passkey: "パスキー(Face ID・指紋)", passkey_note: "パスワードなしでログインできます。パスキーは iCloud キーチェーンや Google パスワードマネージャーで他の端末にも同期されます。", passkey_add: "この端末にパスキーを追加", passkey_ok: "パスキーを追加しました。次からは「パスキーでログイン」を選んでください。", passkey_fail: "パスキーを追加できませんでした。", passkey_del: "このパスキーを削除しますか?", rooms: "ルーム一覧", main_room: "メインルーム", new_room: "新しいルーム", new_room_note: "話題やチームごとにルームを分けられます。1人だけ招待すると1対1のルームになります。", room_name: "ルーム名", create: "作成", del_room: "ルームを削除", del_confirm: "このルームとすべてのメッセージ・写真を削除しますか?元に戻せません。", search: "検索", search_ph: "このルームを検索して Enter", no_results: "見つかりませんでした", export: "会話をダウンロード (.txt)", photo: "写真", photo_big: "写真が大きすぎます。小さい写真にしてください。", photo_bad: "写真を読み込めませんでした。", sending: "送信中…", notify: "通知", notify_on: "通知をオン", notify_off: "通知はオンです(タップでオフ)", notify_ok: "この端末で通知がオンになりました。", notify_fail: "通知をオンにできませんでした。", notify_denied: "通知がブロックされています。ブラウザや端末の設定で許可してください。", notify_ios: "iPhone ではまずこのページをホーム画面に追加し(共有 → ホーム画面に追加)、ホーム画面から開いて 🔔 を押してください。", other_device: "別の端末で使う", other_device_note: "15分間有効な1回限りのログインリンクを作ります。スマホや別のPCで開いてください。", other_device_go: "ログインリンクを作る", invite_room: "このルームにだけ入れます。", },
};

const pickLang = (req, l) => (TX[l] ? l : (() => { const a = (req.headers.get("accept-language") || "").toLowerCase(); return a.startsWith("ko") ? "ko" : a.startsWith("ja") ? "ja" : "en"; })());
const SEC = {
  "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const html = (b, status = 200) => new Response(b, { status, headers: { "content-type": "text/html; charset=utf-8", ...SEC } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Who is asking: the owner (setup-page session) or an invited guest (one room).
async function whoAmI(env, req) {
  const own = await session(env, req);
  if (own) return { kind: "owner", name: "Owner", lang: own.lang, csrf: own.csrf };
  const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)hb_g=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const row = await env.DB.prepare("SELECT name, chat_id, exp FROM people WHERE token_hash = ? AND kind = 'guest' AND used = 0").bind(await sha256(m[1])).first();
  if (!row || row.exp < now()) return null;
  return { kind: "guest", name: row.name, chatId: row.chat_id, lang: null, csrf: (await sha256(`csrf:${m[1]}`)).slice(0, 32) };
}
async function ensureMain(env, lang) {
  await env.DB.prepare("INSERT OR IGNORE INTO chats (chat_id, title, bound_at, lang) VALUES (?, ?, ?, ?)").bind(MAIN, "", now(), lang || "en").run();
}
// The room a request is about: guests only ever get their own room.
async function pickRoom(env, me, want) {
  if (me.kind === "guest") return me.chatId;
  if (roomOk(want) && want !== MAIN) {
    const r = await env.DB.prepare("SELECT chat_id FROM chats WHERE chat_id = ?").bind(want).first();
    if (r) return want;
  }
  return MAIN;
}
async function roomInfo(env, id) {
  return await env.DB.prepare("SELECT chat_id, title, lang, data_on FROM chats WHERE chat_id = ?").bind(id).first();
}
const roomTitle = (r, t) => (r && r.title) || t.main_room;
async function canSeeRoom(env, me, id) { return me.kind === "owner" ? !!(await roomInfo(env, id)) : me.chatId === id; }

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
  // Service worker for push notifications. It shows a notice and opens the room when tapped.
  if (p === "/admin/room/sw.js") return new Response(SW, { headers: { "content-type": "text/javascript; charset=utf-8", "service-worker-allowed": "/admin/", "cache-control": "no-cache" } });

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
  if (!me) {
    if (p === "/admin/room/push-latest") return json({ title: "Hanbang", body: "", url: "/admin/room" });
    return signIn(req, "/admin/room");
  }
  await ensureMain(env, me.lang);

  if (req.method === "GET") {
    if (p === "/admin/room") {
      const room = await pickRoom(env, me, url.searchParams.get("r"));
      const info = await roomInfo(env, room);
      const lang = me.lang || (info && info.lang) || pickLang(req);
      const t = url.searchParams.get("t");
      const ais = api.activeProviders(env).map((x) => ({ id: x.id, label: x.label }));
      return html(page(lang, roomBody(lang, me, ais, room, roomTitle(info, TX[lang] || TX.en), await vapidPublicKey(env)), t && /^[A-Za-z0-9_-]{20,80}$/.test(t) ? t : ""));
    }
    const ph = p.match(/^\/admin\/room\/photo\/(\d+)$/);
    if (ph) {
      const row = await env.DB.prepare("SELECT chat_id, mime, data FROM photos WHERE id = ?").bind(Number(ph[1])).first();
      if (!row || !(await canSeeRoom(env, me, row.chat_id))) return new Response("not found", { status: 404 });
      const bin = atob(row.data), out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return new Response(out, { headers: { "content-type": row.mime, "cache-control": "private, max-age=604800", "x-content-type-options": "nosniff" } });
    }
    if (p === "/admin/room/export") {
      const room = await pickRoom(env, me, url.searchParams.get("r"));
      const info = await roomInfo(env, room);
      const rows = await env.DB.prepare("SELECT who, text, source, ts FROM messages WHERE chat_id = ? ORDER BY id").bind(room).all();
      const lines = (rows.results || []).map((m) => `[${new Date(m.ts * 1000).toISOString().replace("T", " ").slice(0, 16)}] ${m.who}${m.source === "ai" ? " (AI)" : ""}: ${String(m.text).replace(/^\[photo:\d+\]/, "[photo]")}`);
      const name = (roomTitle(info, TX.en) || "room").replace(/[^\p{L}\p{N} _-]/gu, "").trim().replace(/\s+/g, "-") || "room";
      return new Response(`Hanbang · ${roomTitle(info, TX.en)}\n\n${lines.join("\n")}\n`, { headers: { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename*=UTF-8''hanbang-${encodeURIComponent(name)}.txt`, "cache-control": "no-store" } });
    }
    // For the service worker: what to show in a push notification (newest message the person did not write).
    if (p === "/admin/room/push-latest") {
      const m = me.kind === "owner"
        ? await env.DB.prepare("SELECT chat_id, who, text FROM messages WHERE chat_id LIKE 'wb:%' AND who != 'Owner' ORDER BY id DESC LIMIT 1").first()
        : await env.DB.prepare("SELECT chat_id, who, text FROM messages WHERE chat_id = ? AND who != ? ORDER BY id DESC LIMIT 1").bind(me.chatId, me.name).first();
      if (!m) return json({ title: "Hanbang", body: "", url: "/admin/room" });
      const info = await roomInfo(env, m.chat_id);
      const t = TX[(info && info.lang) || "en"] || TX.en;
      return json({ title: roomTitle(info, t), body: `${m.who}: ${String(m.text).replace(/^\[photo:\d+\]\s*/, "📷 ").slice(0, 140)}`, url: me.kind === "owner" ? `/admin/room?r=${encodeURIComponent(m.chat_id)}` : "/admin/room" });
    }
    return json({ error: "not_found" }, 404);
  }

  if (req.method !== "POST") return json({ error: "not_found" }, 404);
  if (req.headers.get("origin") !== url.origin || req.headers.get("x-csrf") !== me.csrf) return json({ error: "forbidden" }, 403);
  const body = await req.json().catch(() => ({}));
  const room = await pickRoom(env, me, body.room);
  const chat = await roomInfo(env, room);
  const lang = me.lang || chat.lang || pickLang(req);
  const t = TX[lang] || TX.en;
  const who = me.kind === "owner" ? (body.name && String(body.name).slice(0, 30)) || "Owner" : me.name;

  if (p === "/admin/room/msgs") {
    const since = Math.max(0, Number(body.since) || 0);
    // Someone with the room open gets no push notification for it (see notifyRoom in core.js).
    await env.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)").bind(`seen:${me.kind === "owner" ? "Owner" : me.name}`, String(now())).run();
    // Long poll: with "wait", hold the request until something new arrives (at most ~20 s).
    const until = Date.now() + (body.wait && since ? 20000 : 0);
    const readTyping = async () => {
      const ty = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(`typing:${room}`).first();
      if (!ty) return null;
      const [w, ts] = String(ty.v).split("|");
      if (now() - Number(ts) >= 40) return null;
      const lastAi = await env.DB.prepare("SELECT who, ts FROM messages WHERE chat_id = ? AND source = 'ai' ORDER BY id DESC LIMIT 1").bind(room).first();
      return lastAi && lastAi.ts >= Number(ts) && String(lastAi.who).startsWith(w) ? null : w;
    };
    // An answer being written right now (streaming): sent as it grows, checked 4 times a second while it lasts.
    const readLive = async () => { const r = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(`live:${room}`).first(); if (!r) return null; try { const x = JSON.parse(r.v); return now() - x.ts < 60 ? x : null; } catch { return null; } };
    const sig = (x) => (x ? `${x.who}|${x.text.length}` : "");
    let typing = await readTyping();
    let live = await readLive();
    while (Date.now() < until && sig(live) === String(body.lv || "")) {
      const n = await env.DB.prepare("SELECT id FROM messages WHERE chat_id = ? AND id > ? LIMIT 1").bind(room, since).first();
      if (n) break;
      const ty = await readTyping();
      if (ty !== (body.typing || null)) { typing = ty; break; }
      await sleep(live || ty ? 250 : 1000);
      live = await readLive();
    }
    const rows = since
      ? await env.DB.prepare("SELECT id, who, text, source, ts FROM messages WHERE chat_id = ? AND id > ? ORDER BY id LIMIT 100").bind(room, since).all()
      : await env.DB.prepare("SELECT * FROM (SELECT id, who, text, source, ts FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 60) ORDER BY id").bind(room).all();
    if ((rows.results || []).length) { typing = await readTyping(); live = await readLive(); }
    return json({ msgs: rows.results || [], typing, live: live ? { who: live.who, text: live.text } : null, lv: sig(live) });
  }

  if (p === "/admin/room/send") {
    const text = String(body.text || "").trim().slice(0, MAX_TEXT);
    if (!text) return json({ ok: true });
    await saveMsg(env, room, who, text, "tg", null);
    if (api.isSaveRequest(text)) { await saveMsg(env, room, "Hanbang", await api.saveToNotion(env, room, me.kind === "owner", lang), "sys", null); return json({ ok: true, called: [] }); }
    const called = api.whoIsCalled(env, text);
    if (!called.length) {
      const off = api.offCalled(env, text);
      if (off.length) await saveMsg(env, room, "Hanbang", off[0] === "*" ? t.no_ai : t.off_ai.replace("{n}", off.join(", ")), "sys", null);
    }
    if (called.length) ctx.waitUntil(api.startRun(env, room, called, null, lang, { body: text, isOwner: me.kind === "owner", dataOn: !!chat.data_on, who, userKey: `wb:${who}` }));
    return json({ ok: true, called: called.map((x) => x.label) });
  }

  if (p === "/admin/room/photo") {
    const m = String(body.data || "").match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return json({ error: "bad_image" }, 400);
    if (m[2].length > MAX_PHOTO_B64) return json({ error: "too_big", msg: t.photo_big }, 413);
    const r = await env.DB.prepare("INSERT INTO photos (chat_id, mime, data, who, ts) VALUES (?, ?, ?, ?, ?)").bind(room, m[1], m[2], who, now()).run();
    const caption = String(body.caption || "").trim().slice(0, 500);
    await saveMsg(env, room, who, `[photo:${r.meta.last_row_id}]${caption ? "\n" + caption : ""}`, "tg", null);
    // A caption that calls an AI ("claude, what is this?") asks the AIs that can see pictures.
    const called = caption ? api.whoIsCalled(env, caption) : [];
    if (called.length) ctx.waitUntil(api.startRun(env, room, called, null, lang, { body: caption, isOwner: me.kind === "owner", dataOn: !!chat.data_on, who, userKey: `wb:${who}` }));
    return json({ ok: true, id: r.meta.last_row_id, called: called.map((x) => x.label) });
  }

  if (p === "/admin/room/search") {
    const q = String(body.q || "").trim().slice(0, 100);
    if (q.length < 1) return json({ msgs: [] });
    const like = "%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
    const r = await env.DB.prepare("SELECT id, who, text, source, ts FROM messages WHERE chat_id = ? AND text LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 50").bind(room, like).all();
    return json({ msgs: r.results || [] });
  }

  if (p === "/admin/room/push") {
    const s = body.sub || {};
    if (typeof s.endpoint !== "string" || !/^https:\/\//.test(s.endpoint) || s.endpoint.length > 1000) return json({ error: "bad_subscription" }, 400);
    await env.DB.prepare("INSERT OR REPLACE INTO push_subs (endpoint, chat_id, who, ts) VALUES (?, ?, ?, ?)").bind(s.endpoint, me.kind === "owner" ? "*" : me.chatId, me.kind === "owner" ? "Owner" : me.name, now()).run();
    return json({ ok: true });
  }
  if (p === "/admin/room/unpush") {
    await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(String((body.sub && body.sub.endpoint) || body.endpoint || "")).run();
    return json({ ok: true });
  }

  if (p === "/admin/room/rooms") {
    if (me.kind !== "owner") return json({ rooms: [{ id: room, title: roomTitle(chat, t) }] });
    const r = await env.DB.prepare("SELECT c.chat_id AS id, c.title, (SELECT MAX(id) FROM messages m WHERE m.chat_id = c.chat_id) AS last FROM chats c WHERE c.chat_id LIKE 'wb:%' ORDER BY (c.chat_id = ?) DESC, last DESC").bind(MAIN).all();
    return json({ rooms: (r.results || []).map((x) => ({ id: x.id, title: x.title || t.main_room })) });
  }

  if (me.kind !== "owner") return json({ error: "owner_only" }, 403);

  if (p === "/admin/room/create") {
    const title = String(body.title || "").trim().slice(0, 40);
    if (!title) return json({ error: "name" }, 400);
    const id = `wb:${randomKey(6).replace(/[^A-Za-z0-9]/g, "x")}`;
    await env.DB.prepare("INSERT INTO chats (chat_id, title, bound_at, lang) VALUES (?, ?, ?, ?)").bind(id, title, now(), lang).run();
    await audit(env, id, "owner", "room_create", title);
    return json({ ok: true, id });
  }
  if (p === "/admin/room/delete") {
    if (room === MAIN) return json({ error: "main_room" }, 400);
    for (const q of ["DELETE FROM messages WHERE chat_id = ?", "DELETE FROM photos WHERE chat_id = ?", "DELETE FROM people WHERE chat_id = ?", "DELETE FROM chats WHERE chat_id = ?"]) await env.DB.prepare(q).bind(room).run();
    await audit(env, room, "owner", "room_delete", "");
    return json({ ok: true });
  }
  if (p === "/admin/room/device") { // one-time sign-in link to open the owner's rooms on another device
    const tk = randomKey(24);
    await env.DB.prepare("INSERT INTO sessions (token_hash, kind, lang, exp, used) VALUES (?, 'login', ?, ?, 0)").bind(await sha256(tk), lang, now() + 900).run();
    return json({ link: `${url.origin}/admin/login/${tk}` });
  }
  if (p === "/admin/room/approve") {
    const id = parseInt(body.id, 10);
    const status = body.ok ? "approved" : "rejected";
    const d = id ? await decideApproval(env, id, status, "Owner", null) : { error: "missing_id" };
    if (d.error) return json({ error: d.error }, 409);
    await saveMsg(env, d.a.chat_id, "Hanbang", `#${id} ${status === "approved" ? "✅" : "❌"} ${status} by Owner`, "sys", null);
    return json({ ok: true, status });
  }
  if (p === "/admin/room/invite") {
    const name = String(body.name || "").trim().slice(0, 30);
    if (!name) return json({ error: "name" }, 400);
    const tk = randomKey(24);
    await env.DB.prepare("INSERT INTO people (token_hash, kind, chat_id, name, exp, used) VALUES (?, 'invite', ?, ?, ?, 0)").bind(await sha256(tk), room, name, now() + GUEST_TTL).run();
    await audit(env, room, "owner", "room_invite", name);
    return json({ link: `${url.origin}/admin/join/${tk}` }); // token in the path: some apps drop "?…" from links
  }
  if (p === "/admin/room/people") {
    const r = await env.DB.prepare("SELECT name, exp FROM people WHERE chat_id = ? AND kind = 'invite' AND used = 0 AND exp > ? ORDER BY exp DESC").bind(room, now()).all();
    return json({ people: [...new Map((r.results || []).map((x) => [x.name, x])).values()] });
  }
  if (p === "/admin/room/revoke") {
    const name = String(body.name || "").slice(0, 30);
    await env.DB.prepare("UPDATE people SET used = 1 WHERE chat_id = ? AND name = ?").bind(room, name).run(); // blocks the link and every device it opened
    await env.DB.prepare("DELETE FROM push_subs WHERE chat_id = ? AND who = ?").bind(room, name).run();
    await audit(env, room, "owner", "room_revoke", name);
    return json({ ok: true });
  }
  return json({ error: "not_found" }, 404);
}

const SW = `self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("push",e=>e.waitUntil((async()=>{
  let d={title:"Hanbang",body:"",url:"/admin/room"};
  try{const r=await fetch("/admin/room/push-latest",{credentials:"include"});if(r.ok)d=await r.json()}catch(x){}
  await self.registration.showNotification(d.title||"Hanbang",{body:d.body||"New message",tag:"hanbang",renotify:true,data:{url:d.url||"/admin/room"},icon:"/admin/room/icon-180.png",badge:"/admin/room/icon-180.png"});
})()));
self.addEventListener("notificationclick",e=>{e.notification.close();e.waitUntil((async()=>{const u=(e.notification.data&&e.notification.data.url)||"/admin/room";const cs=await self.clients.matchAll({type:"window"});for(const c of cs){if("focus" in c){c.navigate(u);return c.focus()}}return self.clients.openWindow(u)})())});
`;

function page(lang, body, inviteToken) {
  const t = TX[lang] || TX.en;
  const man = `/admin/room/manifest.webmanifest${inviteToken ? `?t=${inviteToken}` : ""}`;
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<meta name="theme-color" content="#5b3fd6"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="apple-mobile-web-app-title" content="Hanbang">
<link rel="manifest" href="${man}"><link rel="apple-touch-icon" href="/admin/room/icon-180.png"><link rel="icon" type="image/svg+xml" href="/admin/room/icon.svg"><title>${t.title}</title>
<style>
:root{--bg:#f7f6f3;--card:#fff;--fg:#1f1d24;--mut:#6f6b78;--line:#e6e3ec;--acc:#5b3fd6;--me:#ece6ff;--ai:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#15141a;--card:#1f1d26;--fg:#eceaf2;--mut:#a29eae;--line:#2e2b38;--me:#2f2754;--ai:#1f1d26}}
*{box-sizing:border-box}html,body{height:100%;margin:0}body{font:16px/1.5 system-ui,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;background:var(--bg);color:var(--fg);display:flex;flex-direction:column}
header{display:flex;align-items:center;gap:4px;padding:calc(env(safe-area-inset-top) + 8px) 8px 8px 12px;border-bottom:1px solid var(--line);background:var(--card)}
#rt{flex:1;min-width:0;font:inherit;font-size:17px;font-weight:700;text-align:left;background:none;border:0;color:var(--fg);padding:6px 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
.ib{font:inherit;font-size:14px;font-weight:600;color:var(--acc);background:none;border:0;padding:8px 7px;min-height:40px;text-decoration:none;cursor:pointer;white-space:nowrap}
#log{flex:1;overflow-y:auto;padding:14px 12px;-webkit-overflow-scrolling:touch}
.m{max-width:88%;margin:0 0 10px;padding:9px 12px;border-radius:16px;white-space:pre-wrap;word-wrap:break-word;border:1px solid var(--line);background:var(--ai)}
.m.me{margin-left:auto;background:var(--me);border-color:transparent}.m.sys{max-width:100%;background:none;border:0;color:var(--mut);font-size:13px;text-align:center}
.m img.ph{display:block;max-width:100%;max-height:360px;border-radius:12px;margin:2px 0 4px;cursor:zoom-in}
.who{font-size:12px;color:var(--mut);margin-bottom:2px}.cur{animation:bl 1s steps(2) infinite;color:var(--acc)}@keyframes bl{50%{opacity:0}}.m code{font-family:ui-monospace,monospace;background:rgba(127,127,127,.15);padding:1px 4px;border-radius:5px}.m pre{white-space:pre-wrap;background:rgba(127,127,127,.12);padding:8px;border-radius:8px;margin:6px 0}
.ty{color:var(--mut);font-size:13px;padding:0 14px 6px;min-height:20px}.empty{color:var(--mut);text-align:center;padding:30px 20px;font-size:14px}.empty .go{display:inline-block;margin-top:6px;background:var(--acc);color:#fff;text-decoration:none;font-weight:600;font-size:16px;padding:12px 20px;border-radius:12px}
.chips{display:flex;gap:6px;overflow-x:auto;padding:6px 10px 0}.chips button{flex:none;font:inherit;font-size:13px;padding:6px 11px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--fg)}
form#f{display:flex;gap:6px;align-items:flex-end;padding:8px 10px calc(env(safe-area-inset-bottom) + 8px);background:var(--card);border-top:1px solid var(--line);margin-top:6px}
#pick{font-size:20px;line-height:1;border:0;background:none;padding:0 6px;min-height:44px;cursor:pointer}
textarea{flex:1;font:inherit;font-size:16px;resize:none;max-height:140px;padding:10px 12px;border:1px solid var(--line);border-radius:18px;background:var(--bg);color:var(--fg)}
form#f button.send{font:inherit;font-weight:600;border:0;border-radius:18px;padding:0 16px;min-height:44px;background:var(--acc);color:#fff}
dialog{border:0;border-radius:16px;padding:18px;width:min(92vw,440px);max-height:85vh;overflow:auto;background:var(--card);color:var(--fg)}dialog input{width:100%;font:inherit;font-size:16px;padding:10px;border:1px solid var(--line);border-radius:10px;margin:8px 0;background:var(--bg);color:var(--fg)}
dialog button{font:inherit;padding:8px 14px;min-height:40px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);cursor:pointer}dialog .pri{background:var(--acc);border-color:var(--acc);color:#fff}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.li{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--line)}.li a{color:var(--fg);text-decoration:none;flex:1}
.link{word-break:break-all;font-size:13px;background:var(--bg);padding:8px;border-radius:8px;margin:8px 0}.hint{font-size:12px;color:var(--mut);text-align:center;padding:4px 10px 0}.note{font-size:13px;color:var(--mut)}
.sr{padding:8px 0;border-bottom:1px solid var(--line);font-size:14px}.sr .who{margin:0}
</style></head><body>${body}</body></html>`;
}

function roomBody(lang, me, ais, room, title, vapid) {
  const t = TX[lang] || TX.en;
  const D = JSON.stringify({ t, ais, owner: me.kind === "owner", me: me.kind === "owner" ? "Owner" : me.name, csrf: me.csrf, room, vapid }).replace(/</g, "\\u003c");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return `<header><button id="rt" aria-label="${t.rooms}">${esc(title)} ▾</button>${me.kind === "owner" ? `<button class="ib" id="nr" title="${t.new_room}" aria-label="${t.new_room}">＋</button>` : ""}<button class="ib" id="sq" aria-label="${t.search}">🔍</button><button class="ib" id="nt" aria-label="${t.notify}" hidden>🔔</button>${me.kind === "owner" ? `<button class="ib" id="inv">${t.invite}</button><a class="ib" href="/admin" aria-label="${t.settings}">⚙︎</a>` : ""}</header>
<div id="log"></div><div class="ty" id="ty"></div><div class="chips" id="chips"></div><div class="hint" id="hint"></div>
<form id="f"><button type="button" id="pick" aria-label="${t.photo}">📷</button><input type="file" id="file" accept="image/*" hidden><textarea id="tx" rows="1" placeholder="${t.ph}" autocomplete="off"></textarea><button class="send">${t.send}</button></form>
<dialog id="dlg"><b>${t.invite}</b><p class="note">${t.invite_room}</p><input id="nm" placeholder="${t.invite_name}" maxlength="30"><div class="row"><button class="pri" id="mk">${t.invite_go}</button> <button id="cl">✕</button></div><div id="out"></div><p><b>${t.people}</b></p><div id="ppl"></div></dialog>
<dialog id="rd"><div class="row" style="justify-content:space-between"><b>${t.rooms}</b><button data-close="rd">✕</button></div><div id="rl"></div><div id="rown"></div></dialog>
<dialog id="sd"><div class="row" style="justify-content:space-between"><b>${t.search}</b><button data-close="sd">✕</button></div><input id="sqi" placeholder="${t.search_ph}" enterkeyhint="search"><div id="sres"></div><p><a id="exp" class="ib" style="padding-left:0" href="#">⬇︎ ${t.export}</a></p></dialog>
<script>
const D=${D};
${me.kind === "owner" ? PASSKEY_CLIENT : ""}
${CLIENT}
</script>`;
}

const CLIENT = String.raw`
const T=D.t,$=s=>document.querySelector(s);let last=0,busy=false,typingNow=null;
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const md=s=>esc(s).replace(/\x60\x60\x60[a-z0-9_-]*\n?([\s\S]*?)\x60\x60\x60/gi,"<pre>$1</pre>").replace(/\x60([^\x60\n]+)\x60/g,"<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g,"<b>$1</b>").replace(/(https?:\/\/[^\s<]+)/g,'<a href="$1" target="_blank" rel="noopener">$1</a>');
async function api(p,b){const r=await fetch(p,{method:"POST",headers:{"content-type":"application/json","x-csrf":D.csrf},body:JSON.stringify(Object.assign({room:D.room},b||{}))});if(r.status===401||r.status===403){location.reload();return{}}return r.json()}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function body(m){const ph=/^\[photo:(\d+)\]\n?/.exec(m.text);const ap=m.source==="sys"&&/\[approval:(\d+)\]\s*$/.exec(m.text);let txt=m.text;if(ph)txt=txt.slice(ph[0].length);if(ap)txt=txt.replace(/\n?\[approval:\d+\]\s*$/,"");
 return (ph?'<img class="ph" loading="lazy" alt="'+esc(T.photo)+'" src="/admin/room/photo/'+ph[1]+'">':"")+md(txt)+(ap&&D.owner?'<div style="margin-top:6px"><button data-apv="'+ap[1]+'" data-ok="1" style="font:inherit;font-weight:600;padding:8px 14px;border-radius:10px;border:0;background:var(--acc);color:#fff">✅ '+esc(T.approve)+'</button> <button data-apv="'+ap[1]+'" style="font:inherit;padding:8px 14px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg)">'+esc(T.reject)+"</button></div>":"")}
function add(m){const log=$("#log");if(!m.pending&&m.source==="tg"&&m.who===D.me){const p=[...log.querySelectorAll("[data-p]")].find(x=>x.dataset.p===m.text);if(p){p.removeAttribute("data-p");p.style.opacity="";p.innerHTML=body(m);return}}
 const e=$(".empty");if(e)e.remove();const d=document.createElement("div");const mine=m.source==="tg"&&m.who===D.me;d.className="m"+(mine?" me":"")+(m.source==="sys"?" sys":"");if(m.pending){d.dataset.p=m.text;d.style.opacity=".6"}
 d.innerHTML=(mine||m.source==="sys"?"":'<div class="who">'+esc(m.who)+(m.source==="ai"?" · AI":"")+"</div>")+body(m);
 for(const b of d.querySelectorAll("[data-apv]"))b.onclick=async()=>{for(const x of d.querySelectorAll("[data-apv]"))x.disabled=true;await api("/admin/room/approve",{id:b.dataset.apv,ok:!!b.dataset.ok})};
 for(const i of d.querySelectorAll("img.ph"))i.onclick=()=>window.open(i.src,"_blank");
 log.appendChild(d)}
let lvNow="";
function showLive(x){let el=$("#live");if(!x){if(el)el.remove();return}if(!el){el=document.createElement("div");el.id="live";el.className="m"}$("#log").appendChild(el);el.innerHTML='<div class="who">'+esc(x.who)+' · AI</div>'+md(x.text)+'<span class="cur">▍</span>'}
async function poll(wait){if(busy)return;busy=true;try{const r=await api("/admin/room/msgs",{since:last,wait:!!wait,typing:typingNow,lv:lvNow});const log=$("#log");const near=log.scrollHeight-log.scrollTop-log.clientHeight<160;for(const m of r.msgs||[]){add(m);last=Math.max(last,m.id)}lvNow=r.lv||"";showLive(r.live);
 if(!last&&!$(".empty")&&!log.children.length)log.innerHTML='<div class="empty">'+esc(D.ais.length?T.empty:T.no_ai)+(!D.ais.length&&D.owner?'<p><a class="go" href="/admin">'+esc(T.turn_on)+"</a></p>":"")+"</div>";
 typingNow=r.typing||null;$("#ty").textContent=r.typing&&!r.live?r.typing+" "+T.thinking:"";if(near||(r.msgs||[]).length)log.scrollTop=log.scrollHeight}catch(e){await sleep(3000)}busy=false}
(async function loop(){await poll(false);for(;;){if(document.hidden){await sleep(1500);continue}await poll(true)}})();
document.addEventListener("visibilitychange",()=>{if(!document.hidden)poll(false)});
$("#chips").innerHTML=D.ais.map(a=>'<button data-n="'+esc(a.label)+'">'+esc(a.label)+"</button>").join("")+(D.ais.length>1?'<button data-n="'+esc(T.everyone)+'">'+esc(T.everyone)+"</button>":"")+(D.ais.length?'<button data-n="'+esc(T.team)+'" title="'+esc(T.team_tip)+'">👥 '+esc(T.team)+"</button>":"");
for(const b of document.querySelectorAll("#chips button"))b.onclick=()=>{const x=$("#tx");x.value=b.dataset.n+", "+x.value.replace(/^\S+,\s*/,"");x.focus()};
const ios=/iphone|ipad/i.test(navigator.userAgent),standalone=matchMedia("(display-mode: standalone)").matches||navigator.standalone;
if(!standalone&&/iphone|ipad|android/i.test(navigator.userAgent))$("#hint").textContent=T.add_home;
const tx=$("#tx");tx.oninput=()=>{tx.style.height="auto";tx.style.height=Math.min(tx.scrollHeight,140)+"px"};
tx.onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&!/iphone|android/i.test(navigator.userAgent)){e.preventDefault();$("#f").requestSubmit()}};
$("#f").onsubmit=async e=>{e.preventDefault();const v=tx.value.trim();if(!v)return;tx.value="";tx.style.height="auto";add({who:D.me,source:"tg",text:v,pending:1});$("#log").scrollTop=$("#log").scrollHeight;await api("/admin/room/send",{text:v})};
// Photos: shrink in the browser (max 1600 px, JPEG) so they stay small, then send with the typed text as caption.
$("#pick").onclick=()=>$("#file").click();
$("#file").onchange=async()=>{const f=$("#file").files[0];$("#file").value="";if(!f)return;try{
 const img=await createImageBitmap(f);const k=Math.min(1,1600/Math.max(img.width,img.height));const c=document.createElement("canvas");c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);c.getContext("2d").drawImage(img,0,0,c.width,c.height);
 let q=.85,data=c.toDataURL("image/jpeg",q);while(data.length>1300000&&q>.4){q-=.15;data=c.toDataURL("image/jpeg",q)}
 const cap=tx.value.trim();tx.value="";add({who:D.me,source:"tg",text:"📷 "+T.sending,pending:1});const r=await api("/admin/room/photo",{data,caption:cap});
 const p=[...document.querySelectorAll("[data-p]")].find(x=>x.dataset.p==="📷 "+T.sending);if(p)p.remove();if(r.error)alert(r.msg||T.photo_big)}catch(e){alert(T.photo_bad)}};
// Rooms
const close=id=>$("#"+id).close();for(const b of document.querySelectorAll("[data-close]"))b.onclick=()=>close(b.dataset.close);
$("#rt").onclick=async()=>{const r=await api("/admin/room/rooms");$("#rl").innerHTML=(r.rooms||[]).map(x=>'<div class="li"><a href="/admin/room?r='+encodeURIComponent(x.id)+'">'+(x.id===D.room?"● ":"")+esc(x.title)+"</a>"+(D.owner&&x.id!=="wb:main"?'<button data-del="'+esc(x.id)+'" aria-label="'+esc(T.del_room)+'">🗑</button>':"")+"</div>").join("");
 if(D.owner){$("#rown").innerHTML='<p><b>'+esc(T.new_room)+'</b></p><p class="note">'+esc(T.new_room_note)+'</p><input id="rn" maxlength="40" placeholder="'+esc(T.room_name)+'"><div class="row"><button class="pri" id="rc">'+esc(T.create)+'</button></div><p style="margin-top:16px"><b>'+esc(T.other_device)+'</b></p><p class="note">'+esc(T.other_device_note)+'</p><button id="dv">'+esc(T.other_device_go)+'</button><div id="dvo"></div>'+(window.PublicKeyCredential?'<p style="margin-top:16px"><b>🔑 '+esc(T.passkey)+'</b></p><p class="note">'+esc(T.passkey_note)+'</p><button id="pka">'+esc(T.passkey_add)+'</button><div id="pkl"></div>':"");
  const pkList=async()=>{const r=await api("/admin/passkey/list");const el=$("#pkl");if(!el)return;el.innerHTML=(r.passkeys||[]).map(k=>'<div class="li"><span>'+esc(k.name)+'</span><button data-pkd="'+esc(k.id)+'" aria-label="'+esc(T.del_room)+'">🗑</button></div>').join("");for(const b of el.querySelectorAll("[data-pkd]"))b.onclick=async()=>{if(!confirm(T.passkey_del))return;await api("/admin/passkey/delete",{id:b.dataset.pkd});pkList()}};
  if($("#pka")){pkList();$("#pka").onclick=async()=>{try{const nm=(/iphone|ipad/i.test(navigator.userAgent)?"iPhone":/android/i.test(navigator.userAgent)?"Android":/mac/i.test(navigator.userAgent)?"Mac":/win/i.test(navigator.userAgent)?"Windows":"Device")+" · "+new Date().toLocaleDateString();const r=await pkRegister({"x-csrf":D.csrf},nm);if(r.ok){alert(T.passkey_ok);pkList()}else alert(T.passkey_fail+" "+(r.msg||""))}catch(e){if(e&&e.name!=="NotAllowedError")alert(T.passkey_fail+" "+(e&&e.message||""))}}}
  $("#rc").onclick=async()=>{const n=$("#rn").value.trim();if(!n)return;const c=await api("/admin/room/create",{title:n});if(c.id)location.href="/admin/room?r="+encodeURIComponent(c.id)};
  $("#dv").onclick=async()=>{const c=await api("/admin/room/device");if(!c.link)return;$("#dvo").innerHTML='<div class="link">'+esc(c.link)+'</div><button id="dvs">'+(navigator.share?esc(T.share):"Copy")+"</button>";$("#dvs").onclick=async()=>{try{if(navigator.share)await navigator.share({title:"Hanbang",url:c.link});else{await navigator.clipboard.writeText(c.link);$("#dvs").textContent=T.copied}}catch(e){}}}}
 for(const b of document.querySelectorAll("[data-del]"))b.onclick=async()=>{if(!confirm(T.del_confirm))return;await fetch("/admin/room/delete",{method:"POST",headers:{"content-type":"application/json","x-csrf":D.csrf},body:JSON.stringify({room:b.dataset.del})});if(b.dataset.del===D.room)location.href="/admin/room";else $("#rt").onclick()};
 $("#rd").showModal()};
if($("#nr"))$("#nr").onclick=async()=>{await $("#rt").onclick();const n=$("#rn");if(n){n.scrollIntoView({block:"center"});n.focus()}};
// Search and export
$("#sq").onclick=()=>{$("#sres").innerHTML="";$("#exp").href="/admin/room/export?r="+encodeURIComponent(D.room);$("#sd").showModal();$("#sqi").focus()};
$("#sqi").onkeydown=async e=>{if(e.key!=="Enter"||e.isComposing)return;e.preventDefault();const r=await api("/admin/room/search",{q:$("#sqi").value});$("#sres").innerHTML=(r.msgs||[]).map(m=>'<div class="sr"><div class="who">'+esc(m.who)+" · "+new Date(m.ts*1000).toLocaleString()+"</div>"+md(m.text.replace(/^\[photo:\d+\]\n?/,"📷 "))+"</div>").join("")||'<p class="note">'+esc(T.no_results)+"</p>"};
// Push notifications (Android, desktop, and iPhone once added to the home screen)
const b64u=s=>{const p="=".repeat((4-s.length%4)%4);const r=atob((s+p).replace(/-/g,"+").replace(/_/g,"/"));return Uint8Array.from([...r].map(c=>c.charCodeAt(0)))};
if("serviceWorker" in navigator&&"PushManager" in window&&D.vapid){const nb=$("#nt");nb.hidden=false;
 const state=async()=>{try{const reg=await navigator.serviceWorker.getRegistration("/admin/");const s=reg&&await reg.pushManager.getSubscription();nb.textContent=s?"🔔":"🔕";nb.title=s?T.notify_off:T.notify_on;return s}catch(e){return null}};state();
 nb.onclick=async()=>{try{const cur=await state();if(cur){await api("/admin/room/unpush",{sub:cur.toJSON()});await cur.unsubscribe();state();return}
  if(Notification.permission!=="granted"&&await Notification.requestPermission()!=="granted")return alert(T.notify_denied);
  const reg=await navigator.serviceWorker.register("/admin/room/sw.js",{scope:"/admin/"});await navigator.serviceWorker.ready;
  const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64u(D.vapid)});await api("/admin/room/push",{sub:sub.toJSON()});state();alert(T.notify_ok)}catch(e){alert(T.notify_fail+" "+(e&&e.message||""))}}}
else if(ios&&!standalone){const nb=$("#nt");nb.hidden=false;nb.textContent="🔕";nb.onclick=()=>alert(T.notify_ios)}
if(D.owner){const dlg=$("#dlg");const ppl=async()=>{const r=await api("/admin/room/people");$("#ppl").innerHTML=(r.people||[]).map(p=>'<div class="li">'+esc(p.name)+' <button data-rv="'+esc(p.name)+'">'+T.revoke+"</button></div>").join("")||"—";for(const b of document.querySelectorAll("[data-rv]"))b.onclick=async()=>{await api("/admin/room/revoke",{name:b.dataset.rv});ppl()}};
 $("#inv").onclick=()=>{$("#out").innerHTML="";dlg.showModal();ppl()};$("#cl").onclick=()=>dlg.close();
 $("#mk").onclick=async()=>{const n=$("#nm").value.trim();if(!n){$("#out").textContent=T.name_need;return}const r=await api("/admin/room/invite",{name:n});if(!r.link)return;$("#out").innerHTML='<div class="link">'+esc(r.link)+'</div><p style="font-size:13px">'+T.invite_note+'</p><button id="cp">'+(navigator.share?T.share:"Copy")+"</button>";$("#cp").onclick=async()=>{try{if(navigator.share)await navigator.share({title:"Hanbang",url:r.link});else{await navigator.clipboard.writeText(r.link);$("#cp").textContent=T.copied}}catch(e){}};ppl()}}
`;
