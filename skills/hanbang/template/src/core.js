// Shared helpers used by the worker, the platforms (Telegram, Discord, LINE) and the setup page.
import { L } from "./i18n.js";

export const ENC = new TextEncoder();
export const APPROVAL_TTL = 24 * 3600;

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
export function platformOf(chatId) { const c = String(chatId); return c.startsWith("dc:") ? "dc" : c.startsWith("ln:") ? "ln" : "tg"; }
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
  return r.meta ? r.meta.last_row_id : null;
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
