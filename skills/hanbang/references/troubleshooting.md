# Hanbang troubleshooting

Check in this order: `deploy.sh status <dir>` → the symptom below → `npx wrangler tail` in `<dir>` while sending a test message (shows live logs and errors).

## Deploy button: stuck during install

- **"Connect GitHub" / "Connect a Git account" step:** Cloudflare copies Hanbang into a GitHub repo of yours. Sign in to GitHub (free) when it asks, allow the Cloudflare app, and pick "Create a private repository".
- **The `ADMIN_KEY` box:** this is a password you make up now (8+ characters). It is not a key from any website. Write it down.
- **Build failed:** open the deployment's build log. "Authentication error" or "account not verified" means the Cloudflare account e-mail is not verified yet: verify it, then press Retry build. Anything else: press Retry build once; if it fails again, open an issue with the last 20 lines of the log.
- **Deployed, but the page says "No setup password":** the `ADMIN_KEY` box was left empty. Workers & Pages → your worker → Settings → Variables and Secrets → Add → Secret, name `ADMIN_KEY`, a password of 8+ characters → Deploy.
- **Where is my address?** Workers & Pages → your worker → the `….workers.dev` link at the top. Open it, sign in with your setup password, and the chat room opens. Add it to your phone's Home Screen.
- **The first page takes a few seconds:** the database tables are made on the first visit. Reload once.

## Forgot the setup password

Set a new `ADMIN_KEY` (Workers & Pages → your worker → Settings → Variables and Secrets → `ADMIN_KEY` → Edit → Deploy). Sign in with the new password. The setup page says the saved keys are locked: enter the recovery code it showed you when you installed. No code? Enter your AI keys again.

## Updates

Deploy-button installs update themselves once a week (GitHub repo → Actions → "Update Hanbang"). Press "Run workflow" there to update now. If the Actions tab says workflows are disabled, press "Enable" once. GitHub pauses scheduled workflows in repos with no activity for 60 days: running it once by hand turns it back on.

## The bot ignores "클로드 …" but answers /help
Privacy mode is on. @BotFather → `/setprivacy` → the bot → Disable. Then remove the bot from the group and add it again (Telegram applies the change on re-join). Making the bot a group admin also works.

## The bot ignores everything in the group
- The group is not connected: the owner sends `/bind` in the group.
- No owner yet: run `deploy.sh deploy` again to get a fresh `/claim` code, and send it in a 1:1 chat with the bot.
- The group was upgraded to a supergroup: handled automatically on the next message; if not, `/bind` again.
- Webhook not set: `deploy.sh deploy` again. To inspect: `curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"` (run it yourself in the terminal; do not paste the token into chat). `last_error_message` tells what Telegram saw.

## "호출에 실패했어요: HTTP 401/403"
The API key is wrong, expired or has no billing. Fix it in `.ai-room.env`, run deploy again.

## "호출에 실패했어요: HTTP 404" or "model not found"
The model ID was renamed or retired. Look up the provider's current model list, update `CLAUDE_MODEL` / `GEMINI_MODEL` / `OPENAI_MODEL`, deploy again.

## "호출에 실패했어요: HTTP 429"
Provider rate limit or empty credit. Wait, or add credit. Lower `MAX_AI_REPLIES_PER_HOUR` if a busy group burns through it.

## "이번 시간 AI 답변 한도에 닿았어요"
`MAX_AI_REPLIES_PER_HOUR` reached for that group. Raise it in `wrangler.toml.tpl` in the user's folder and deploy again, if the user accepts the cost.

## deploy.sh: "Telegram rejected TG_TOKEN"
Token copied wrong (it looks like `123456789:AA…`). Get it again with @BotFather → `/mybots` → the bot → API Token.

## deploy.sh: Cloudflare login loops or fails
Run `npx wrangler login` by hand. On a remote machine without a browser, use `npx wrangler login --browser=false` and open the printed URL locally, or create an API token (Workers Scripts:Edit, D1:Edit) and `export CLOUDFLARE_API_TOKEN=…` before running deploy.

## deploy.sh: "Webhook setup failed"
A brand-new workers.dev subdomain can take a few minutes to resolve. Wait and run deploy again. If the account has no workers.dev subdomain yet, open the Cloudflare dashboard → Workers & Pages once to create it.

## deploy.sh: d1 execute asks for confirmation and stops
Run the printed command by hand in `<dir>` and answer yes, then deploy again.

## Approval buttons do nothing
The webhook was registered by v0.1 without button updates. Run `deploy.sh update <dir>` (re-registers with `callback_query`). Only the owner can press; others see an alert.

## An AI's own bot does not speak (replies come from the main bot with "🤖 Name")
That AI's bot is not in the group, or its token in `TG_TOKEN_CLAUDE` / `_GEMINI` / `_GPT` is wrong. Add the bot to the group and deploy again.

## "개인 자료(노션·드라이브)는 주인만…" / data not used
Only the owner's messages use data, and only after `/data on` in that group. The message must call an AI and mention 노션 / 드라이브 / 자료 / notion / drive / docs.

## "Data 호출에 실패했어요" or nothing found
- Notion HTTP 401: wrong `NOTION_TOKEN`. Nothing found: the page is not shared with the integration (page `•••` → Connections).
- Google auth error: the JSON key was deleted or the Drive API is not enabled in that Cloud project. Drive HTTP 403: same, or a Workspace policy blocks the service account. Nothing found: the folder is not shared with the service-account email, or the words in the question do not appear in the files.
See `references/data-sources.md`.

## Agent link returns unknown_or_revoked_key
It was revoked (`/revoke`, `/unbind`) or mistyped. The owner makes a new one with `/agent 이름` in the group.

## Start over
In `<dir>`: `npx wrangler delete`, `npx wrangler d1 delete <WORKER_NAME>-db`, then delete `<dir>` and run init again. In @BotFather `/revoke` makes a new token if the old one leaked.

## Discord: "interactions endpoint URL could not be verified"
Save Application ID, Public Key and Bot Token on the setup page first, then press Activate, then paste the URL. The Public Key must be the one on General Information (64 hex characters).

## Discord: /ask or /hanbang does not appear
Commands are registered when you press Activate (and again when you change AIs). Discord can take a minute to show them. The bot must be invited with the link the page shows (scopes bot + applications.commands).

## Discord: "This group is not connected"
Run `/hanbang action:claim value:<code>` once (owner), then `/hanbang action:bind` in that channel.

## LINE: the bot does not answer in the group
Turn on "Use webhook" and "Allow bot to join group chats" in the LINE Developers console, turn off auto-reply in LINE Official Account Manager, then `/bind` in the group (owner, after `/claim` in a 1:1 chat). Start a message with an AI name: "claude、…" or "みんな、…".

## LINE: "free reply window ended … skipped"
LINE's free reply token lasts about a minute. Hanbang answers with at most 2 AIs per LINE round. Call AIs one at a time for longer answers, or (paid) turn on LINE push messages on the setup page.

## "Today's AI call limit is reached" / "calling very often"
Spending guard. Raise the limits on the setup page (step 2) if the cost is fine for you.
