# How feedback reaches Hanbang

Hanbang runs on each user's own Cloudflare account, so it sends **no telemetry** and the developer never sees your chats. Feedback only arrives when someone chooses to send it.

**Ways in**

1. **In any group:** `/feedback <what bothered you>` saves it to that group's activity log (`/log`) and replies with a link that opens a pre-filled GitHub issue. The person reviews it and decides whether to send.
2. **GitHub Issues:** "Something is broken" or "Idea or annoyance" templates.
3. **Claude Code:** tell Claude "Hanbang has a problem". The skill collects the version, `/health` and recent error lines (never keys) and drafts an issue for you to review.

**What happens next**

1. Issues are labelled `bug` or `feedback` and sorted weekly by how many people hit them and how badly ("Blocks me" first).
2. Fixes ship in the skill; users update with `bash skills/hanbang/scripts/deploy.sh update ~/hanbang`. Data, keys and bots stay.
3. Each release lists what changed in `CHANGELOG.md`, with the issue numbers it closes.

Owners who want feedback to go somewhere else (a form, an email) set `FEEDBACK_URL` in `wrangler.toml.tpl` before deploying.
