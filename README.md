# Hanbang (한방) — your AI team in one Telegram group, on your own cloud

[한국어](README.ko.md)

Say **"claude, …"**, **"gemini, …"**, **"gpt, …"** or **"everyone, …"** in a Telegram group and those AIs answer in turn, each building on the previous answer. Plug in your own agents (Claude Code, Codex, your bots), let the AIs read **your own Notion and Google Drive**, and keep risky actions behind an **approve button**.

Everything runs on **your** Cloudflare account (free plan) with **your** API keys. No middle server, no account with us.

| | |
|---|---|
| AI characters | Claude, Gemini, GPT; each can be its own group member with its own bot name and picture |
| Your data | Notion and Google Drive, read only, only what you share, only for the owner, only where `/data on` |
| Agents | private link or MCP, read or write access, approval buttons, activity log |
| Safety | closed by default (`/claim` owner, `/bind` groups), hourly AI budget, keys never in chat |
| Chat apps | Telegram, Discord (slash commands), LINE (free replies only) |
| Leader mode | with 3+ AIs, one splits the work and writes the conclusion |
| Spending guard | daily / hourly / per-person / per-round limits, answer and context caps, usage per AI on the setup page |
| Languages | English, Japanese, Korean (`/lang en|ja|ko`) |

## How it works

- **Hanbang ships only the installer.** Users create their own room (bot) on their own Cloudflare account and run it with their own API keys.
- **The room owner decides** who joins and which AIs and data (Notion, Drive) are connected.
- **Costs:** each AI company bills **the account that owns the key** used for a call. Hanbang (the distributor) bills nothing.
- **Keys** are stored encrypted only in the user's own Hanbang install (their Cloudflare), never on the distributor's servers. Keys go into the settings page, never into chat messages.

## Install with Claude Code

Add this skill, then tell Claude Code: **"install Hanbang"**. It walks you through it. By hand:

```bash
bash skills/hanbang/scripts/deploy.sh init ~/hanbang     # creates the folder and ~/hanbang/.Hanbang.env
# put your Telegram bot token and at least one AI key in .Hanbang.env (in the file, not in a chat)
bash skills/hanbang/scripts/deploy.sh deploy ~/hanbang   # Cloudflare login → deploy → webhook
```

The installer prints a one-time **setup page link**. There you connect Telegram, Discord or LINE, pick AIs and paste their keys (each card shows where to get the key), and set spending limits. Telegram is optional (`TG_TOKEN`).

Optional: per-AI bots (`TG_TOKEN_CLAUDE` …), Notion (`NOTION_TOKEN`), Google Drive (`GDRIVE_SA_FILE`). See `references/data-sources.md`.

## Commands

| Who | Command | What |
|---|---|---|
| anyone | `claude …` / `everyone …` / `클로드 …` / `다들 …` | call AIs |
| anyone | `/help`, `/whoami` | help, your id |
| owner | `/bind`, `/unbind` | connect or disconnect a group |
| owner | `/agent name [read\|write]`, `/agents`, `/revoke name` | external agent links (sent to you privately) |
| owner | `/data on\|off` | let AIs read your Notion/Drive in this group |
| owner | `/log` | activity log: approvals, data reads, agent actions |
| owner | `/lang ko\|en` | group language |

## 💳 Costs

- Each AI company bills **the key owner**, not Hanbang.
- **App subscriptions (Claude Pro, ChatGPT Plus…) are separate from API usage.** Calls from here are billed as API usage even if you subscribe.
- APIs are pay-as-you-go; "everyone" costs one call per AI. Set a monthly limit in each console.
- Cloudflare's free plan covers normal use.

## Update

```bash
bash skills/hanbang/scripts/deploy.sh update ~/hanbang
```

## Good to know

- Messages are kept in your D1 database for 30 days (`KEEP_DAYS`) and sent to the AI providers you enabled; with `/data on`, matching Notion/Drive text is sent too. Tell your group.
- External agents answer when they read the room; built-in AIs answer instantly.
- Trouble? `references/troubleshooting.md`.

Developers: `node --no-warnings scripts/mock-test.mjs` runs 90 offline tests (fake Telegram, AI, Notion and Google APIs).
