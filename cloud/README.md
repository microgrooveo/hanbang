# Hanbang Cloud

The hosted version of Hanbang: open a link, sign in (Google, or just a name), make a chat, invite friends,
talk with the AI in the same chat. No install.

- `core/core.js`: Worker `hanbang-cloud-core`, one Durable Object per chat room (messages, live WebSockets,
  AI answers streamed to everyone). No public address.
- `front/`: Cloudflare Pages project (advanced mode `_worker.js`): sign-in, rooms, invites, the app page.
  Bindings: `DB` (D1 `hanbang-cloud-db`), `ROOMS` (the Room namespace).
- Secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (Pages, turn on Google sign-in);
  `GEMINI_API_KEY` (core Worker, Gemini answers; without it the free Workers AI model answers).

Build: `node build.mjs` → `dist/_worker.js`. Test: `node --no-warnings test/test.mjs`.
