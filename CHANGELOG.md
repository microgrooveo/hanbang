# Changelog

## 0.12.0

- **Answers stream in, word by word,** in the web room (Claude, Gemini, GPT, OpenAI-compatible AIs and Bangi), like a chat app. The first words show within about a second instead of waiting for the whole answer.
- **＋ button** in the room header (owner) to make a new room in one tap.

## 0.11.0

- **Bangi, a free AI with no key.** Runs on Cloudflare Workers AI in your own account (free daily allowance). A new install chats right away; Bangi rests by itself when you add another AI (or keep it always on).
- **Passkeys.** Sign in with Face ID, a fingerprint or your screen lock. Passkeys sync to your other devices (iCloud Keychain, Google Password Manager). Checked by your own Worker, no outside service.
- **Smarter long answers.** For reports, "in detail" and team conclusions, Gemini uses its stronger model (with a time limit; the fast model answers if it is slow).
- **Update notice** on the setup page when a new Hanbang is out.
- Tests now verify the push-notification signature (VAPID) and a full passkey sign-in with a simulated authenticator.

## 0.10.0

- **Rooms.** Make as many web rooms as you like; invite one person for a 1:1 room. Guests see only their room.
- **Photos** (shrunk on the phone before sending), **search** in a room, **download a chat** as text.
- **Phone notifications** (web push, Android, desktop and iPhone home-screen app). Nothing of the message goes through the push service.
- **Instant messages** with long polling: one waiting request instead of polling every few seconds (far fewer requests, well under the free limit).
- **Another device:** the owner makes a one-time sign-in link; password sign-in now lasts 30 days.
- **Full answers on request** ("report", "in detail", "step by step", 자세히…), up to 3× longer; a cut answer says so. Setting: auto / always short / always long.
- **Recovery code** for saved keys: change a forgotten setup password and unlock the keys with the code.
- **Auto-update** for Deploy-button installs (weekly GitHub Action; tests run before anything is pushed).
- **Clear warnings:** Gemini free-tier training, Slack admin approval for company workspaces.
- **Anonymous install stats** (country and version, once a day; can be turned off) go to a neutral address.

- **Slack.** One click creates a pre-filled Slack app; paste two values and connect. Each AI posts under its own name. Inviting the bot to a channel connects it. Approve buttons work in Slack.
- **Faster.** The Worker runs next to the user again; only AI calls refused for their location go through a small US Durable Object. Gemini defaults to the fast flash-lite model and thinks "low" for chat.
- **Web room.** Your message shows the moment you send it; answers are fetched quickly for 45 s after you send. A big "Turn on an AI" button when none is on; "Open chat room" on the setup page.
- **Sign-in and invite links** keep their code in the path and survive link previews (opening shows a button).
- **Clear notices** when you call an AI that is off; busy AI models are retried, then another model is tried.
- **Team mode from one key.** "team, …" runs plan → research → review → conclusion; with one or two AIs the same AI takes the missing roles. A "team" chip in the web room.
- **Approve buttons in the web room** for agents (Claude Code, Codex, your bots).
- **CI** runs the full offline test suite on every push.

## 0.8.0: web chat room (works on phones)
- **Web room:** open your Hanbang address and chat with all your AIs in the browser. No Telegram, Discord or LINE needed. Same calling rules ("claude, …", "everyone, …"), leader mode and spending guards.
- **Phones:** mobile-first layout; iPhone Safari → Share → Add to Home Screen, Android Chrome → Install app. Runs full screen like an app.
- **Invite people:** the owner makes a link per person; it keeps working inside their home-screen app; the owner can revoke it any time.
- Name chips to call an AI or everyone with one tap; "… is thinking" indicator.
- **Save to Notion:** the owner says "save to notion" (or 노션에 저장 / Notionに保存) and the latest AI answers become a new page in their own Notion.

## 0.7.0: easy install (found in the first real install)
- **No-terminal install:** a "Deploy to Cloudflare" button. Cloudflare creates the database and deploys; the user makes up a setup password and signs in. No Git, Node.js, terminal or files.
- **No file editing:** the Telegram bot token is pasted on the setup page (Connect). The settings file is optional.
- **No copying links from a terminal:** the installer opens the setup page in the browser (`deploy.sh install`, `deploy.sh link`).
- **One tap to become the owner:** "Open Telegram → Start" (a `t.me/<bot>?start=claim_…` link) instead of typing `/claim <code>`.
- **No `/bind`:** when the owner adds the bot to a group (button on the setup page), the group connects by itself. Anyone else adding the bot gets a "not connected" note.
- **Privacy-mode check:** if the bot cannot read normal group messages, the group and the page say exactly how to fix it.
- **Model self-repair:** a saved key keeps its model only if the key can use it; a "model not found" answer switches once to a working model and remembers it.
- Setup page sign-in with the setup password (rate-limited, 12+ characters required); `/` opens setup; tables are created on first use.
- MIT license and a disclaimer in the README.

## 0.6.0 — Discord, LINE, Japanese, leader mode, spending guard
- **Discord**: slash commands `/ask` and `/hanbang`, signed interactions (Ed25519 + 5-minute replay window), approval buttons, AI answers can never @mention anyone.
- **LINE**: signed webhook (HMAC), natural chat in groups, every round answered in ONE free reply with each AI's name as the sender; paid push off by default; at most 2 AIs per LINE round so answers fit the free reply window.
- **Japanese** for the bot and the setup page (English is the default; Korean kept).
- **Leader mode**: with 3+ AIs, the leader splits the work, the others answer their part, the leader concludes (+2 calls; can be turned off).
- **Spending guard**: daily call limit (150), per-person limit (8 per 10 min), AIs per round (4), answer length cap (800 tokens), transcript cap (~12k characters); usage per AI (calls, tokens) on the setup page.
- **Setup page**: connect chat apps, create agent links for any group, approve agent requests, three languages.
- **Install without Telegram**: the installer prints a one-time setup page link.
- Japanese punctuation (「、」) works when calling several AIs.

## 0.5.0 — beta-test fixes
- **AIs no longer answer normal chat.** Before: "Hi everyone!" called every AI (paid), "My friend Claude…" called Claude. Now an AI answers only when the message starts with its name ("claude, …", "hey gpt …", "Claude and Gemini, …"), with `@name`, or when you reply to its message. Names that are everyday words (Gemini, Solar, Mistral, Grok, Kimi, Perplexity) need a comma: "gemini, …". "Everyone" works only at the start ("everyone, …", "@all").
- **"Everyone" rounds no longer get cut off.** Each AI now runs in its own short Worker invocation (free plan allows 30 s of work after a response and 50 outside requests per invocation). Each AI call times out at 25 s with a clear message.
- Reply to an AI's message to ask it a follow-up.
- "typing…" shows while an AI is thinking.
- AI answers keep their formatting (bold, code, links) in Telegram, with a plain-text fallback.
- `/feedback` command, GitHub issue templates, FEEDBACK.md.
- English is the default unless the user's Telegram is Korean.
- Setup page: intro only on the first step, cost notice folds away once an AI is added, English header.
- Installer: first deploy without the self-binding (a Worker can't bind to itself before it exists); admin key sent as a header, not in the URL.

## 0.4.0
Setup wizard, AI catalog (10 + 2 custom), encrypted keys in D1, characters, cost notices.
