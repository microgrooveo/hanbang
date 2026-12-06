# Hanbang (한방): your AI team in one group chat, on your own cloud

[한국어](README.ko.md)

Say **"claude, …"**, **"gemini, …"**, **"gpt, …"** or **"everyone, …"** in a Telegram, Discord or LINE group, and those AIs answer in turn, each building on the last answer. You can plug in your own agents (Claude Code, Codex, your bots), let the AIs read **your own Notion and Google Drive**, and keep risky actions behind an **approve button**.

Everything runs on **your own** free Cloudflare account with **your own** API keys. There is no middle server and no account with us.

## Install in 5 minutes, no terminal

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup) account. Cloudflare copies Hanbang into your GitHub so you get updates later.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/microgrooveo/hanbang)

1. **Press the button above.** Sign in to Cloudflare and connect GitHub when it asks.
2. **Make up a setup password** in the `ADMIN_KEY` box. Use 12 or more characters and write it down. You type it to open your setup page. Do not change it later, because it also locks the API keys you save.
3. **Press "Create and deploy"** and wait about 2 minutes. When it is done, open the address it shows (`https://hanbang.<your-name>.workers.dev`).
4. **Sign in** with your setup password. From here the page walks you through everything:
   - **Telegram:** in Telegram, message [@BotFather](https://t.me/BotFather) → `/newbot` → copy the token. Paste it on the page → **Connect** → **Open Telegram → Start**. You are now the owner.
   - **AIs:** pick one or two AIs and paste their API keys. Each card says where to get the key. Gemini has a free tier.
   - **Group:** press **Add the bot to a group** and pick a group. It connects by itself.
5. In the group, say **"gemini, hi"**. 🎉

Discord and LINE are connected on the same page.

## Or install with Claude Code

Add this repository as a skill and tell Claude Code **"install Hanbang"**. It runs `skills/hanbang/scripts/deploy.sh install ~/hanbang`: it logs in to Cloudflare, deploys, and opens your setup page in the browser. There are no files to edit. You need Node.js 18 or newer; on Windows, run it from Git Bash.

## What you get

| | |
|---|---|
| AI characters | Claude, Gemini, GPT, DeepSeek, Grok, Mistral, Kimi, Qwen, Solar, Perplexity, plus 2 custom OpenAI-compatible slots |
| Chat apps | Telegram, Discord (slash commands), LINE (free replies only) |
| Leader mode | with 3+ AIs, one splits the work and writes the conclusion |
| Your data | Notion and Google Drive, read only: only what you share, only for the owner, only in groups with `/data on` |
| Agents | private link or MCP, read or write access, approval buttons, activity log |
| Safety | closed by default: only the owner connects groups; keys are never put in chat |
| Spending guard | limits per day, per hour, per person and per round; capped answer and context length; usage per AI shown on the setup page |
| Self-repair | if an AI company renames a model, Hanbang switches to one your key can use |
| Languages | English, Japanese, Korean (`/lang en\|ja\|ko`) |

## 💳 Costs

- **Hanbang is free.** The person who installs it pays nothing to the Hanbang authors.
- **Each AI company bills the owner of the API key** for the calls made with it. This is **separate from app subscriptions** such as Claude Pro or ChatGPT Plus. "everyone" costs one call per AI.
- **Set a monthly spending limit** in each AI company's console. Hanbang also stops at its own daily limit (150 calls by default; you can change it on the setup page).
- Cloudflare's free plan covers normal use.

## Commands

| Who | Command | What |
|---|---|---|
| anyone | `claude, …` / `everyone, …` / `@gemini …` / reply to an AI | call AIs |
| anyone | `/help`, `/whoami`, `/feedback text` | help, your id, send us an idea |
| owner | `/settings` (1:1 chat) | a fresh link to the setup page |
| owner | `/bind`, `/unbind` | connect or disconnect a group (adding the bot as owner connects it already) |
| owner | `/agent name [read\|write]`, `/agents`, `/revoke name` | external agent links (sent to you privately) |
| owner | `/data on\|off` | let AIs read your Notion/Drive in this group |
| owner | `/log`, `/lang en\|ja\|ko` | activity log, group language |

## Good to know

- Messages are kept in your own database for 30 days and sent to the AI companies you turned on. With `/data on`, matching Notion/Drive text is sent too. Tell your group.
- Lost the setup page? Send `/settings` to your bot in a 1:1 chat, or open your worker address and sign in with your setup password.
- Something broken or missing? Use `/feedback` in the chat or [open an issue](https://github.com/microgrooveo/hanbang/issues/new/choose).
- Troubleshooting: [`skills/hanbang/references/troubleshooting.md`](skills/hanbang/references/troubleshooting.md).

## Update (installed with Claude Code)

In Git Bash (Windows) or a terminal, paste this one line (in Git Bash: **Shift+Insert** or right-click → Paste). Your keys, data and groups stay. The setup page opens when it is done.

Installed with the Deploy button? Updates come through your GitHub copy: on GitHub press **Sync fork**, and Cloudflare redeploys by itself.

```bash
rm -rf ~/hanbang-src && git clone --depth 1 https://github.com/microgrooveo/hanbang ~/hanbang-src && rm -rf ~/.claude/skills/hanbang && cp -r ~/hanbang-src/skills/hanbang ~/.claude/skills/hanbang && bash ~/hanbang-src/skills/hanbang/scripts/deploy.sh update ~/hanbang
```

## Disclaimer

Hanbang is free software provided "as is", without warranty (see [LICENSE](LICENSE)). You run it on your own accounts. You are responsible for your API keys, for the costs that AI companies bill you, for following each AI company's and chat app's terms, and for telling the people in your groups that their messages are sent to AI services. Hanbang is not affiliated with Anthropic, Google, OpenAI, Telegram, Discord, LINE or any other company named here.

Developers: `npm test` runs the offline test suite (fake Telegram, Discord, LINE, AI, Notion and Google APIs).
