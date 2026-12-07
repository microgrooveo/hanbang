-- ai-room D1 schema (v0.6). Safe to re-run (IF NOT EXISTS).
-- Columns added after v0.1 are also added by deploy.sh with ALTER TABLE for existing installs.

CREATE TABLE IF NOT EXISTS settings (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chats (
  chat_id TEXT PRIMARY KEY,
  title TEXT,
  bound_at INTEGER NOT NULL,
  lang TEXT NOT NULL DEFAULT 'en',
  data_on INTEGER NOT NULL DEFAULT 0   -- owner's Notion/Drive lookup allowed in this group
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  who TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL,          -- 'tg' person | 'ai' built-in AI | 'agent' external agent | 'sys' room notice
  tg_msg_id INTEGER,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, id);

CREATE TABLE IF NOT EXISTS agents (
  key_hash TEXT PRIMARY KEY,     -- SHA-256 of the agent key; the key itself is never stored
  name TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'write'   -- 'read' | 'write'
);

CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | rejected | expired
  tg_msg_id INTEGER,
  decided_by TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_approvals_chat ON approvals(chat_id, id);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_chat ON audit(chat_id, id);

CREATE TABLE IF NOT EXISTS seen_updates (
  update_id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL
);

-- v0.4: keys entered on the /admin setup page (AES-GCM encrypted with a key derived from the ADMIN_KEY secret)
CREATE TABLE IF NOT EXISTS secrets (
  k TEXT PRIMARY KEY,
  iv TEXT NOT NULL,
  ct TEXT NOT NULL,
  hint TEXT,
  updated_at INTEGER NOT NULL
);

-- v0.4: one-time login links and 2-hour sessions for the setup page (only hashes are stored)
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,            -- 'login' | 'session'
  lang TEXT NOT NULL DEFAULT 'en',
  exp INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

-- v0.6: AI calls and tokens per day and AI (spending guard + usage shown on the setup page)
CREATE TABLE IF NOT EXISTS usage (
  day TEXT NOT NULL,
  provider TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  in_tok INTEGER NOT NULL DEFAULT 0,
  out_tok INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, provider)
);

-- v0.6: LINE webhook events already handled (LINE may redeliver)
CREATE TABLE IF NOT EXISTS seen_events (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL
);

-- v0.8: web chat room. Invite links (kind 'invite', single use) and guest sessions (kind 'guest'); only hashes are stored.
CREATE TABLE IF NOT EXISTS people (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  name TEXT NOT NULL,
  exp INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

-- Web room photos (shrunk in the browser, kept as base64) and push-notification subscriptions.
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  who TEXT,
  ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  who TEXT NOT NULL,
  ts INTEGER NOT NULL
);

-- Owner passkeys (Face ID, fingerprint, screen lock) for signing in without the password.
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  alg INTEGER NOT NULL,
  jwk TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  ts INTEGER NOT NULL,
  last_used INTEGER NOT NULL DEFAULT 0
);
