# Hanbang (한방): your AI team in one group chat, on your own cloud

[한국어](README.ko.md)

Say **"claude, …"**, **"gemini, …"**, **"gpt, …"** or **"everyone, …"** in a Slack channel, a Discord or Telegram group, or your own web chat room (works like an app on your phone), and those AIs answer in turn, each building on the last answer. You can plug in your own agents (Claude Code, Codex, your bots), let the AIs read **your own Notion and Google Drive**, and keep risky actions behind an **approve button**.

Everything runs on **your own** free Cloudflare account with **your own** API keys. There is no middle server and no account with us.

## Install in 5 minutes, no terminal

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup) account. Cloudflare copies Hanbang into your GitHub so you get updates later.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/microgrooveo/hanbang)

1. **Press the button above.** Sign in to Cloudflare and connect GitHub when it asks.
2. **Make up a setup password** in the `ADMIN_KEY` box. Use 8 or more characters and write it down. You type it to open your setup page. It also locks the API keys you save; your setup page then shows a **recovery code** once. Save it: with it, a forgotten password is not the end.
3. **Press "Create and deploy"** and wait about 2 minutes. When it is done, open the address it shows (`https://hanbang.<your-name>.workers.dev`).
4. **Sign in** with your setup password. From here the page walks you through everything:
   - **AIs:** **Bangi**, a free AI, is already on: no key, no card. For smarter answers add Claude, Gemini or GPT with their API keys (each card says where; Gemini has a free tier).
   - **Web room:** press **Open chat room** at the top. It works right away, on your computer or phone (Share → Add to Home Screen). Invite people with a link.
   - **Slack (optional):** press **Create the Slack app**. Everything is filled in for you: pick your workspace → Create → Install. Paste the two values it gives you → **Connect**, send the bot the claim message, then `/invite @Hanbang` in a channel.
   - **Telegram or Discord (optional):** same page, step by step.
5. Say **"bangi, hi"**. 🎉 Next time, sign in with Face ID or a fingerprint: Rooms ▾ → **Add a passkey**.

## Or install with Claude Code

Add this repository as a skill and tell Claude Code **"install Hanbang"**. It runs `skills/hanbang/scripts/deploy.sh install ~/hanbang`: it logs in to Cloudflare, deploys, and opens your setup page in the browser. There are no files to edit. You need Node.js 18 or newer; on Windows, run it from Git Bash.

## What you get

| | |
|---|---|
| AI characters | Claude, Gemini, GPT, DeepSeek, Grok, Mistral, Kimi, Qwen, Solar, Perplexity, plus 2 custom OpenAI-compatible slots |
| Chat apps | Web room (phone app via Add to Home Screen), Slack, Telegram, Discord (slash commands). LINE also works. |
| Free AI | **Bangi** answers with no API key (Cloudflare Workers AI, free daily allowance), so a new install chats right away |
| Sign-in | setup password, or a **passkey** (Face ID, fingerprint) that syncs to your other devices |
| Web room | answers stream in word by word; several rooms (＋ button) (a room with one invited person is a 1:1 room), photos, search, download a chat as text, phone notifications, sign in on another device with a one-time link |
| Answers | short chat replies by default; ask for a report, "in detail" or "step by step" and you get a full answer (Gemini switches to its stronger model for it). A cut answer says so ("continue" gets the rest) |
| Team mode | `team, …` runs plan → research → review → conclusion. **Works with a single AI key** (about 4 calls). With 3+ AIs, one leads and the others take parts. |
| Your data | Notion and Google Drive, read only: only what you share, only for the owner, only in groups with `/data on` |
| Agents | Claude Code, Codex or your own bots join by private link or MCP: read or write access, approve buttons (also in the web room and Slack), activity log |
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
| anyone | `team, …` | team work: plan, research, review, conclusion (one AI is enough) |
| anyone | `/help`, `/whoami`, `/feedback text` | help, your id, send us an idea |
| owner | `/settings` (1:1 chat) | a fresh link to the setup page |
| owner | `/bind`, `/unbind` | connect or disconnect a group (adding the bot as owner connects it already) |
| owner | `/agent name [read\|write]`, `/agents`, `/revoke name` | external agent links (sent to you privately) |
| owner | `/data on\|off` | let AIs read your Notion/Drive in this group |
| owner | `/log`, `/lang en\|ja\|ko` | activity log, group language |

## Good to know

- Messages are kept in your own database for 30 days and sent to the AI companies you turned on. With `/data on`, matching Notion/Drive text is sent too. Tell your group.
- **Updates come by themselves** (Deploy button installs): once a week a GitHub Action in your copy of the repo pulls the latest Hanbang, runs the tests and pushes; Cloudflare redeploys. Run it now from the Actions tab ("Update Hanbang"), or turn it off with the repo variable `HANBANG_AUTO_UPDATE=off`.
- **Forgot the setup password?** Cloudflare dashboard → your worker → Settings → Variables and Secrets → set a new `ADMIN_KEY`. Sign in with it, then enter your recovery code to unlock the saved keys (or just enter the keys again).
- **Gemini free keys:** free-tier chats may be used by Google to train its models. For work, turn on Billing in AI Studio.
- **Company Slack:** if Slack shows "Request to Install", your workspace admin must approve the app. A free workspace of your own works right away.
- **Anonymous stats:** once a day an install sends a random id, its country and version (no names, messages or keys). Turn it off on the setup page (Spending guard → install stats).
- Lost the setup page? Send `/settings` to your bot in a 1:1 chat, or open your worker address and sign in with your setup password.
- Something broken or missing? Use `/feedback` in the chat or [open an issue](https://github.com/microgrooveo/hanbang/issues/new/choose).
- Troubleshooting: [`skills/hanbang/references/troubleshooting.md`](skills/hanbang/references/troubleshooting.md).

## Update (installed with Claude Code)

In Git Bash (Windows) or a terminal, paste this one line (in Git Bash: **Shift+Insert** or right-click → Paste). Your keys, data and groups stay. The setup page opens when it is done.

```bash
rm -rf ~/hanbang-src && git clone --depth 1 https://github.com/microgrooveo/hanbang ~/hanbang-src && rm -rf ~/.claude/skills/hanbang && cp -r ~/hanbang-src/skills/hanbang ~/.claude/skills/hanbang && bash ~/hanbang-src/skills/hanbang/scripts/deploy.sh update ~/hanbang
```

## Disclaimer

Hanbang is free software provided "as is", without warranty (see [LICENSE](LICENSE)). You run it on your own accounts. You are responsible for your API keys, for the costs that AI companies bill you, for following each AI company's and chat app's terms, and for telling the people in your groups that their messages are sent to AI services. Hanbang is not affiliated with Anthropic, Google, OpenAI, Slack, Telegram, Discord, LINE or any other company named here.

Developers: `npm test` runs the offline test suite (fake Slack, Telegram, Discord, LINE, AI, Notion and Google APIs).
