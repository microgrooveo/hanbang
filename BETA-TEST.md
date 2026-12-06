# Beta test report — Hanbang 0.5.0 (2026-12-06)

Done in a sandbox without access to Cloudflare or Telegram: the app ran against fake Telegram, AI, Notion and Google APIs (64 automated tests), plus a review of every setup screen in English and of Cloudflare's published Worker limits. **A real install on a real bot has not been done yet**; that is the next step before going public.

## Found and fixed

| # | Severity | Problem | Fix |
|---|---|---|---|
| 1 | 🔴 Blocker | "Hi everyone!" called **all** AIs (8 paid calls); "My friend Claude…", "solar panels", "my sign is gemini" also called AIs | Address-only calling: name at the start, `@name`, or reply to the AI. Everyday-word names need a comma |
| 2 | 🔴 Blocker | An "everyone" round ran all AIs in one invocation; the free plan stops background work 30 s after the response, so later AIs were cut off | One AI per invocation via a self service binding; 25 s timeout per AI call |
| 3 | 🟠 High | First install would fail: the config bound the Worker to itself before it existed | Installer deploys once without the binding, then with it |
| 4 | 🟠 High | No way for users to report problems | `/feedback`, issue templates, FEEDBACK.md, prefilled issue links |
| 5 | 🟡 Medium | AI Markdown (`**bold**`, code) showed raw asterisks in Telegram | Converted to Telegram HTML, plain-text fallback |
| 6 | 🟡 Medium | No sign that an AI was working during 5–20 s waits | "typing…" indicator |
| 7 | 🟡 Medium | Couldn't follow up with one AI without retyping its name | Replying to its message calls it |
| 8 | 🟡 Medium | Admin key sent in a URL query (can end up in logs) | Sent as a header |
| 9 | 🟢 Low | Setup page repeated the intro on every step; cost notice pushed AI cards below the fold; Korean brand on the English page; old "ai-room" name in the Claude Code command | Fixed |
| 10 | 🟢 Low | External agents were told they were "called" by any message containing "everyone" | Same address-only rule as the AIs |

## Still open (ranked)

1. **Real install test** on a fresh Cloudflare account + Telegram bot (installer output parsing, service binding, webhook). Do this before making the repo public.
2. **Feedback link points to a private repo** (404 for users). Make the repo public, or set `FEEDBACK_URL` to a form.
3. **Install friction for non-developers**: needs Claude Code / a terminal and a Cloudflare account. A 2-minute video and a paid "we install it for you" option.
4. **Leader mode**: in "everyone" rounds, one AI should split the work and close with a conclusion (Settok has this).
5. **Discord** (Western priority) and **LINE + Japanese** (second priority) adapters.
6. Reasoning-heavy models can exceed the 25 s per-call limit; suggest fast models in the setup page.
7. Photos/files are ignored (text only).
8. "Kimi" in Japanese chat: written in Latin letters it needs a comma; check again when Japanese is added.
