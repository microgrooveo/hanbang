// Passkeys (WebAuthn) for the owner: sign in with Face ID, a fingerprint or the phone's screen lock instead of
// typing the setup password. Passkeys sync through iCloud Keychain / Google Password Manager, so one passkey
// works on all of the owner's devices. No outside service is involved: this Worker checks the signatures itself.
const ENC = new TextEncoder();
export const b64u = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
const sha = async (u8) => new Uint8Array(await crypto.subtle.digest("SHA-256", u8));
const now = () => Math.floor(Date.now() / 1000);

// Just enough CBOR for WebAuthn attestation objects and COSE keys.
export function cbor(u8) {
  let i = 0;
  const len = (ai) => {
    if (ai < 24) return ai;
    if (ai === 24) return u8[i++];
    if (ai === 25) { const v = (u8[i] << 8) | u8[i + 1]; i += 2; return v; }
    if (ai === 26) { const v = ((u8[i] << 24) >>> 0) + (u8[i + 1] << 16) + (u8[i + 2] << 8) + u8[i + 3]; i += 4; return v; }
    throw new Error("cbor: length too big");
  };
  const item = () => {
    const b = u8[i++], mt = b >> 5, ai = b & 31;
    if (mt === 0) return len(ai);
    if (mt === 1) return -1 - len(ai);
    if (mt === 2) { const n = len(ai); const v = u8.slice(i, i + n); i += n; return v; }
    if (mt === 3) { const n = len(ai); const v = new TextDecoder().decode(u8.slice(i, i + n)); i += n; return v; }
    if (mt === 4) { const n = len(ai); const a = []; for (let k = 0; k < n; k++) a.push(item()); return a; }
    if (mt === 5) { const n = len(ai); const m = new Map(); for (let k = 0; k < n; k++) { const key = item(); m.set(key, item()); } return m; }
    if (mt === 7) { if (ai === 20) return false; if (ai === 21) return true; if (ai === 22) return null; }
    throw new Error("cbor: unsupported type " + mt);
  };
  const v = item();
  return { value: v, end: i };
}

function parseAuthData(a) {
  const out = { rpIdHash: a.slice(0, 32), flags: a[32], count: ((a[33] << 24) >>> 0) + (a[34] << 16) + (a[35] << 8) + a[36] };
  if (out.flags & 0x40) {
    const idLen = (a[53] << 8) | a[54];
    out.credId = a.slice(55, 55 + idLen);
    out.cose = cbor(a.slice(55 + idLen)).value;
  }
  return out;
}

function coseToJwk(m) {
  const kty = m.get(1), alg = m.get(3);
  if (kty === 2 && m.get(-1) === 1) return { alg: -7, jwk: { kty: "EC", crv: "P-256", x: b64u(m.get(-2)), y: b64u(m.get(-3)), ext: true } };
  if (kty === 3) return { alg: -257, jwk: { kty: "RSA", n: b64u(m.get(-1)), e: b64u(m.get(-2)), alg: "RS256", ext: true } };
  throw new Error("unsupported key type " + kty + "/" + alg);
}

// ECDSA signatures in WebAuthn are DER; WebCrypto wants the raw 64-byte form.
function derToRaw(der) {
  let p = 2;
  if (der[1] & 0x80) p += der[1] & 0x7f;
  const read = () => { p++; const n = der[p++]; let v = der.slice(p, p + n); p += n; while (v.length > 32 && v[0] === 0) v = v.slice(1); const o = new Uint8Array(32); o.set(v, 32 - v.length); return o; };
  const r = read(), s = read();
  const out = new Uint8Array(64); out.set(r); out.set(s, 32);
  return out;
}

async function newChallenge(env, kind) {
  const c = b64u(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare("INSERT INTO settings (k, v) VALUES (?, ?)").bind(`pkc:${kind}:${c}`, String(now() + 300)).run();
  await env.DB.prepare("DELETE FROM settings WHERE k LIKE 'pkc:%' AND CAST(v AS INTEGER) < ?").bind(now()).run();
  return c;
}
async function useChallenge(env, kind, c) {
  const k = `pkc:${kind}:${c}`;
  const r = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(k).first();
  if (!r) return false;
  await env.DB.prepare("DELETE FROM settings WHERE k = ?").bind(k).run();
  return Number(r.v) >= now();
}
async function checkClient(env, kind, clientDataB64, origin) {
  const raw = unb64u(clientDataB64);
  const cd = JSON.parse(new TextDecoder().decode(raw));
  if (cd.type !== (kind === "reg" ? "webauthn.create" : "webauthn.get")) throw new Error("wrong type");
  if (cd.origin !== origin) throw new Error("wrong origin");
  if (!(await useChallenge(env, kind, cd.challenge))) throw new Error("challenge expired");
  return raw;
}

export async function registerOptions(env, url) {
  return { challenge: await newChallenge(env, "reg"), rp: { id: url.hostname, name: "Hanbang" }, user: { id: b64u(ENC.encode("hanbang-owner")), name: "Hanbang owner", displayName: "Hanbang owner" },
    exclude: ((await env.DB.prepare("SELECT id FROM passkeys").all()).results || []).map((r) => r.id) };
}
export async function register(env, url, body) {
  await checkClient(env, "reg", body.clientDataJSON, url.origin);
  const att = cbor(unb64u(body.attestationObject)).value;
  const ad = parseAuthData(att.get("authData"));
  if (b64u(ad.rpIdHash) !== b64u(await sha(ENC.encode(url.hostname)))) throw new Error("wrong site");
  if (!(ad.flags & 0x01) || !ad.credId) throw new Error("no user presence");
  const { alg, jwk } = coseToJwk(ad.cose);
  const name = String(body.name || "").replace(/[^\p{L}\p{N} ._()-]/gu, "").slice(0, 40) || "Passkey";
  await env.DB.prepare("INSERT OR REPLACE INTO passkeys (id, name, alg, jwk, counter, ts, last_used) VALUES (?, ?, ?, ?, ?, ?, 0)")
    .bind(b64u(ad.credId), name, alg, JSON.stringify(jwk), ad.count, now()).run();
  return { ok: true };
}
export async function loginOptions(env, url) {
  const has = await env.DB.prepare("SELECT COUNT(*) AS n FROM passkeys").first();
  return { challenge: await newChallenge(env, "get"), rpId: url.hostname, any: !!(has && has.n) };
}
export async function verifyLogin(env, url, body) {
  const row = await env.DB.prepare("SELECT id, alg, jwk, counter FROM passkeys WHERE id = ?").bind(String(body.id || "")).first();
  if (!row) throw new Error("unknown passkey");
  const cdRaw = await checkClient(env, "get", body.clientDataJSON, url.origin);
  const auth = unb64u(body.authenticatorData);
  const ad = parseAuthData(auth);
  if (b64u(ad.rpIdHash) !== b64u(await sha(ENC.encode(url.hostname)))) throw new Error("wrong site");
  if (!(ad.flags & 0x01)) throw new Error("no user presence");
  if (ad.count && row.counter && ad.count <= row.counter) throw new Error("passkey counter went back (copied key?)");
  const signed = new Uint8Array(auth.length + 32); signed.set(auth); signed.set(await sha(cdRaw), auth.length);
  const jwk = JSON.parse(row.jwk);
  let ok;
  if (row.alg === -7) {
    const k = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, k, derToRaw(unb64u(body.signature)), signed);
  } else {
    const k = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", k, unb64u(body.signature), signed);
  }
  if (!ok) throw new Error("bad signature");
  await env.DB.prepare("UPDATE passkeys SET counter = ?, last_used = ? WHERE id = ?").bind(ad.count, now(), row.id).run();
  return { ok: true };
}
export async function listPasskeys(env) {
  return ((await env.DB.prepare("SELECT id, name, ts, last_used FROM passkeys ORDER BY ts").all()).results || []);
}

// Browser side, shared by the sign-in page and the room. No backticks or ${ } inside: it is placed in templates.
export const PASSKEY_CLIENT = String.raw`
const pkB=u=>btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const pkU=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"===".slice((s.length+3)%4)),c=>c.charCodeAt(0));
async function pkPost(p,b,h){const r=await fetch(p,{method:"POST",headers:Object.assign({"content-type":"application/json"},h||{}),body:JSON.stringify(b||{})});return r.json()}
async function pkLogin(next){const o=await pkPost("/admin/passkey/options-login");const c=await navigator.credentials.get({publicKey:{challenge:pkU(o.challenge),rpId:o.rpId,userVerification:"preferred",timeout:60000}});
 const r=await pkPost("/admin/passkey/login",{id:pkB(c.rawId),clientDataJSON:pkB(c.response.clientDataJSON),authenticatorData:pkB(c.response.authenticatorData),signature:pkB(c.response.signature)});if(r.ok)location.href=next||"/admin";return r}
async function pkRegister(h,name){const o=await pkPost("/admin/passkey/options-register",{},h);const c=await navigator.credentials.create({publicKey:{challenge:pkU(o.challenge),rp:o.rp,user:{id:pkU(o.user.id),name:o.user.name,displayName:o.user.displayName},pubKeyCredParams:[{type:"public-key",alg:-7},{type:"public-key",alg:-257}],authenticatorSelection:{residentKey:"required",userVerification:"preferred"},excludeCredentials:o.exclude.map(id=>({type:"public-key",id:pkU(id)})),timeout:60000}});
 return pkPost("/admin/passkey/register",{clientDataJSON:pkB(c.response.clientDataJSON),attestationObject:pkB(c.response.attestationObject),name:name},h)}
`;
