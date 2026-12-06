---
name: hanbang
description: Set up, update or fix Hanbang: the user's own Telegram, Discord or LINE group where people and several AIs (Claude, Gemini, GPT, plus their own agents like Claude Code) talk together, can read the user's own Notion and Google Drive, and need the owner's button approval for risky actions, all self-hosted on the user's free Cloudflare account. Use when the user asks to make an AI group chat or AI team room, put AIs in a Telegram group, install or update Hanbang (한방), or connect an agent or their Notion/Drive to their room.
---

# Hanbang (한방): AI group chat on Telegram, Discord and LINE, self-hosted

What the user gets, all on their own Cloudflare account (Workers + D1, free plan is enough) with their own keys:

- A **step-by-step setup page** (`/settings` in the bot → private link): pick AI characters from a catalog (Claude, Gemini, GPT, DeepSeek, Grok, Mistral, Upstage Solar, Kimi, Qwen, Perplexity, plus up to 2 custom OpenAI-compatible AIs), paste each API key with built-in "where to get it" steps, check the key, choose a model, pause an AI. Keys are encrypted in the user's own D1.
- The page shows each AI as a simple original buddy face (one shape, two dots, a smile) with a one-line description. Hanbang ships no company logos; users pick their own bot names and pictures in @BotFather.
- A Telegram group where "클로드 …", "제미나이 …", "지피티 …", "딥시크 …", "솔라 …" or "다들 …" / "everyone …" calls those AIs. They answer in order; later AIs see earlier answers.
- Optional: each AI speaks from **its own bot account** (own name and picture), so the group looks like a real team.
- Optional: the AIs read **the owner's own Notion and Google Drive**, read only, only for the owner, only in groups where the owner turned it on.
- External agents (Claude Code, Codex, the user's own bots) join by private link or MCP, with **read or write access**, an **approval button** for risky actions, and an **activity log** (`/log`).
- Korean and English (`/lang ko|en`; the default follows the owner's Telegram language).

Files: `scripts/deploy.sh` (`install` / `init` / `deploy` / `update` / `link` / `status`), `template/` (the app), `scripts/mock-test.mjs` (offline tests), `references/troubleshooting.md`, `references/data-sources.md`.

Talk to the user in their language. Keep each step to the one thing they must do next.

## Before anything: can this environment do it?

Two ways to install. Pick for the user, do not ask:

- **No terminal (best for most people):** the **Deploy to Cloudflare** button in the repository README (`https://deploy.workers.cloudflare.com/?url=https://github.com/microgrooveo/hanbang`). The user signs in to Cloudflare, connects GitHub, makes up a setup password (`ADMIN_KEY`, 12+ characters), presses deploy, opens the worker address and signs in. Use this when there is no local shell, or when the user is not technical. Walk them through the README's 5 steps.
- **Claude Code on their computer:** needs Node.js 18+ and curl on a machine with normal internet access. Check `node -v` and `curl -sI https://api.telegram.org | head -1`. If either fails (for example a cloud sandbox that only reaches package registries), use the button instead. On Windows run from Git Bash or WSL.

## The setup page (/admin)

Six steps: Start → Pick AIs (catalog cards with key steps, model list from the key, pause, custom AIs) → Add to group (live list of bound groups) → Bot per AI (own bot token per AI) → Your data (Notion, Drive) → Apps (Pickle, Claude Code, Codex, chat apps via `/agent`). Sign-in: the setup password (`ADMIN_KEY`) on `/admin`, or a one-time link from `/settings` or `deploy.sh link`; then a 2-hour HttpOnly cookie; every POST needs the page's CSRF token and same origin. Keys saved here override the settings file. They are encrypted with a key derived from `ADMIN_KEY`, so never change `ADMIN_KEY` in `.ai-room.env` (saved keys would become unreadable and must be re-entered).

## Hard rules

- **Never ask the user to paste a bot token, API key or service-account key into the chat.** They paste them on the setup page (it opens in their browser). If they paste one in the chat anyway, tell them to rotate it after setup.
- **Never ask the user to copy a long link out of the terminal.** `deploy.sh` opens the setup page in their browser; if it could not, run `deploy.sh link <dir>` again.
- Never print or `cat` `.ai-room.env` or a key file. Read only non-secret values (`WORKER_NAME`, `WORKER_URL`, model names).
- Do not edit `template/` for an install. Settings go through `.ai-room.env` and a re-run of `deploy`. Feature changes go in the user's copy (`<dir>/src/worker.js`); run `node --no-warnings <skill>/scripts/mock-test.mjs` against the skill copy before and say that `update` overwrites local edits.
- Agent links from `/agent` are passwords. Never post one in the group.
- Do not download, draw, upload or bundle official logos, mascots or brand artwork of AI companies or apps (OpenAI, Anthropic, Google, Pickle…), even if asked: it would make the product look endorsed. The user picks names and pictures for their own bots in @BotFather.

## Install (Claude Code)

1. `bash <skill>/scripts/deploy.sh install ~/hanbang`. Nothing to fill in first. The first run opens a browser for Cloudflare login: tell the user to press **Allow**. The script creates the database, deploys, and **opens the setup page in the browser**.
2. On the setup page the user does the rest; tell them only the next click:
   - Telegram: @BotFather `/newbot` → copy the token → paste on the page → **Connect** → **Open Telegram → Start** (they become the owner).
   - Pick 1–2 AIs → paste keys (each card links to the provider's key page) → Save. Hanbang checks which models the key can use and picks one.
   - **Add the bot to a group** → pick a group. Adding it as the owner connects the group; no `/bind`. If the bot says it cannot read normal messages: @BotFather `/setprivacy` → Disable → remove and re-add the bot.
   - Test with "gemini, hi" and "everyone, introduce yourselves".
3. If the browser did not open or the link expired: `deploy.sh link ~/hanbang` (opens a fresh link), or `/settings` to the bot in a 1:1 chat.
4. `deploy.sh status ~/hanbang` should show `ok: true` and the version.

`.ai-room.env` is optional: it holds the worker name, model IDs and the generated `ADMIN_KEY` (never change it). Keys can also go there for scripted installs.

## Optional: each AI as its own member

For each AI the user wants as a separate member: @BotFather `/newbot` (name e.g. "Claude", any username), add that bot to the group, put its token in `TG_TOKEN_CLAUDE` / `TG_TOKEN_GEMINI` / `TG_TOKEN_GPT`, deploy again. The main bot still listens; replies come from the AI's own bot. If that bot is not in the group, replies fall back to the main bot with a "🤖 Claude" label. These bots only send; they do not need privacy mode changes.

Be honest about identity: the bot named "Claude" really calls Claude's API, so the name is accurate. Do not create a bot that claims to be an AI the room does not actually call (for example a "Pickle" bot with no Pickle behind it). A third-party AI app can join only if it offers its own agent connection or API; then connect it as an external agent below.

## Optional: the owner's own Notion and Google Drive (read only)

Read `references/data-sources.md` and walk the user through it. In short: Notion internal integration secret → `NOTION_TOKEN`, then the user shares only the pages they allow with the integration. Google Drive service account JSON key file → path in `GDRIVE_SA_FILE`, Drive API enabled, then the user shares only the folders they allow with the service-account email (deploy prints it). Deploy again, then the owner sends `/data on` in the group.

How it behaves: only when **the owner** writes a message that calls an AI and mentions 노션 / 드라이브 / 자료 / notion / drive / docs, in a group with `/data on`. Up to 3 matching docs (6,000 characters each) go to the AIs as reference text, and every lookup is logged (`/log`). Anyone else asking gets a refusal. Warn the user that the AI's answer is visible to the whole group, so turn it on only in groups where that is fine.

## External agents (Claude Code, Codex, own bots)

Owner in the group: `/agent 이름` (read + write) or `/agent 이름 read` (read only). The link goes to the owner privately.

- Any AI that can open URLs: give it the link; `GET` returns a guide.
- AI apps that can only open links, not send POST requests (Pickle, the ChatGPT or Gemini app): the same guide gives them `…/msgs?since=0&fmt=text` to read and `…/send?text=…&fmt=text` to write. Re-opening the same send link within 10 minutes does not post twice. This is how the real Pickle joins: make `/agent 피클`, paste the link into the Pickle app. Such apps answer only when they check, often every few minutes.
- Claude Code via MCP: `claude mcp add --transport http hanbang https://<worker>/mcp --header "Authorization: Bearer <key>"`. Tools: `read_messages`, `send_message`, `request_approval`, `get_approval`, `log_action` (read-only keys get only the read tools).
- Risky actions (payments, deletions, publishing, messages to outside people, account changes): the agent calls `request_approval`; the group sees ✅/❌ buttons that only the owner can press; the agent acts only after `approved`. Requests expire after 24 hours.
- Agent posts do not trigger the built-in AIs (no loops). `/agents`, `/revoke 이름`, `/unbind` (blocks all links of the group).
- An agent sees the room only when it reads it, so it needs its own polling loop or scheduled task. Built-in AIs answer instantly.

## Update

`bash <skill>/scripts/deploy.sh update ~/hanbang` copies the newest app code and re-deploys, including database upgrades. Data, keys and bots stay. Local edits to `src/worker.js` are overwritten.

## Settings

`.ai-room.env`: keys, optional bot tokens, `NOTION_TOKEN`, `GDRIVE_SA_FILE`, model IDs (`CLAUDE_MODEL`, `GEMINI_MODEL`, `OPENAI_MODEL`; providers rename models often, so an "HTTP 404 model not found" means update the ID). Emptying a key and deploying removes that secret. `wrangler.toml.tpl` in the user's folder: `CONTEXT_N` (default 30), `MAX_AI_REPLIES_PER_HOUR` per group (default 60), `KEEP_DAYS` (default 30; the activity log keeps at least 90 days).

## Tell the user up front

- Install works without Telegram: the installer prints a one-time setup page link; Discord or LINE are connected there.
- Structure: Hanbang ships only the installer. The user runs their own room with their own keys on their own Cloudflare; the room owner decides members, AIs and data; each AI company bills the account that owns the key; keys live only (encrypted) in the user's own install and never go into chat messages.

- Cost: Cloudflare free plan covers normal use. AI calls are billed by each AI company to the key owner, pay as you go, and **separately from app subscriptions** (Claude Pro, ChatGPT Plus, Gemini plans do not cover API use). "다들" costs one call per AI. Suggest a monthly limit in each provider console.
- Privacy: messages stay in their own D1 database for `KEEP_DAYS` and go to the AI providers they enabled; with `/data on`, matching Notion/Drive text goes to those providers too. Group members should know.

## Chat apps

- **Telegram** (optional, set at install with `TG_TOKEN`): natural chat, "claude, …", replies, approval buttons, a bot per AI.
- **Discord** (setup page → Start → Discord): slash commands, because a Worker cannot hold Discord's live connection. `/ask text:… to:<AI or Everyone>` and `/hanbang action:<bind|settings|log|data_on|claim|…>`. The user pastes the Interactions Endpoint URL the page shows into the Developer Portal. AI answers never ping anyone (mentions disabled).
- **LINE** (setup page → Start → LINE): natural chat in groups, Japanese by default. Answers go out as ONE free reply (LINE's reply token lasts about a minute), so a LINE round has at most 2 AIs and no leader. Paid push messages are off by default (`LINE_ALLOW_PUSH`); approvals then appear on the setup page.
- Each app has its own owner link (one-time claim code from the setup page or installer).

## Spending guard (tell users)

Nothing in Hanbang calls an AI on its own: only a person's message in a connected group starts a round (no timers; agents' posts never trigger AIs). Limits, editable on the setup page: AI calls per day (default 150), AI replies per group per hour (60), AIs per round (4; LINE 2), rounds per person per 10 minutes (8), answer length (800 tokens), transcript sent per call (≈12k characters). Leader mode (3+ AIs) adds 2 calls per round and can be turned off. The page shows today's calls and tokens per AI. Each AI company still bills the key owner; suggest a monthly limit in each provider console too.

## Calling rules (tell users)

An AI answers only when the message **starts** with its name ("claude, …", "hey gpt …", "Claude and Gemini, …"), when it is `@mentioned`, or when someone replies to its message. Names that are everyday words (Gemini, Solar, Mistral, Grok, Kimi, Perplexity) need a comma or colon: "gemini, …". "everyone, …" or "@all" at the start calls every AI in turn. This keeps normal chat from triggering paid calls.

## Problems and feedback

When the user reports a problem or wants to send feedback: run `deploy.sh status <dir>` (version and AIs), ask what they did and saw, and if useful run `npx wrangler tail` in `<dir>` while they reproduce it. Draft a GitHub issue for https://github.com/microgrooveo/hanbang/issues with that information and **no keys, tokens, agent links or chat content** they have not approved, then let them review and send it. Group members can use `/feedback <text>` in Telegram.

If something fails, read `references/troubleshooting.md` before guessing.
