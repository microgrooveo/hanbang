# Beta test report — Hanbang 0.6.0 (2026-12-06)

Simulated beta: 90 automated tests against fake Telegram, Discord, LINE, AI, Notion and Google APIs; a code audit of every path that can cost money; attack tests; a review of the setup page in English and Japanese. **No real install on real accounts yet**: that remains the gate before going public.

## 1. Ease of use

| Check | Result |
|---|---|
| Start without Telegram | ✅ installer prints a setup page link; Discord/LINE connected there |
| Find where to get each API key | ✅ every AI card links to the key page with steps, "Check key" lists models |
| Call an AI without learning commands | ✅ Telegram/LINE: start with the name ("claude, …", "claude、…"); Discord: `/ask` |
| Normal chat does not trigger AIs | ✅ "Hi everyone", "my friend Claude", "solar panels" stay chat |
| Japanese users | ✅ bot + setup page in Japanese, 「、」 punctuation works (bug found and fixed in this test) |
| LINE "everyone" with many AIs | ⚠️ fixed: was silently skipping later AIs; now capped at 2 per round with a clear note |
| Discord setup | ⚠️ needs ~5 steps in the Developer Portal (inherent); the page shows each step and the exact URL to paste |
| Setup page texts per step | ✅ fixed: step title vs. page title mismatch, duplicated "·", provider ids shown instead of names |

## 2. Security

| Surface | Protection | Test |
|---|---|---|
| Telegram webhook | secret token header | ✅ |
| Discord interactions | Ed25519 signature + 5-min timestamp window | ✅ bad signature / old timestamp refused |
| LINE webhook | HMAC-SHA256 signature, redelivery dedupe | ✅ |
| Setup page | one-time login link, HttpOnly cookie, CSRF token + same-origin, strict CSP | ✅ forged cookie/CSRF refused |
| Internal chain endpoint | key derived from ADMIN_KEY | ✅ forged key refused |
| Owner actions on every app | per-app owner via one-time claim code | ✅ non-owner bind/approve refused (Telegram, Discord, LINE) |
| Stored keys | AES-GCM in the owner's D1, never shown again | ✅ |
| Agent links | random 32-byte keys, stored as hashes, revocable, scoped to one group | ✅ |
| Script injection | channel names / user text escaped on the setup page | ✅ `<img onerror>` in a Discord channel name stays inert |
| AI output abuse | Telegram HTML escaped; Discord mentions disabled; LINE plain text | ✅ |
| Prompt injection | system prompt marks chat and documents as data; AIs have no tools | by design |

## 3. Automatic charges — audit result

Every path that can cost money was traced in the code:

- **AI provider calls** start only from `startRun`, which is called from exactly three places: a person's Telegram message, a person's Discord `/ask`, a person's LINE message, each through an authenticated webhook. The scheduled job only deletes old data. Agent posts never trigger AIs (tested). The setup page only calls free model-list endpoints.
- **Limits before every call**: daily cap, per-group hourly cap, per-person cap, AIs per round, answer length, transcript length (all tested).
- **LINE**: only free reply messages; paid push is off unless the owner turns it on.
- **Cloudflare**: the free plan has hard limits and no overage billing.
- **What Hanbang cannot control**: the price each AI company charges per call. The page shows calls and tokens per AI; owners should also set a monthly limit in each provider console.

## Still open

1. Real install test on real Cloudflare + Telegram/Discord/LINE accounts.
2. Feedback link points to a private repo (404 for users) until the repo is public or `FEEDBACK_URL` is set.
3. AI key steps on the setup page are English for the newer AIs when the page is in Japanese (Claude/Gemini/GPT and all page texts are translated).
4. Discord answers come from one bot (labelled per AI); per-AI Discord identities would need webhooks permission.
5. Photos and files are ignored (text only).
