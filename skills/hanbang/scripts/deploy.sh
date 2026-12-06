#!/usr/bin/env bash
# Hanbang installer / updater for Cloudflare Workers + D1. (v0.7)
#
#   deploy.sh install <dir>  init (if needed) + deploy, then open the setup page in the browser  ← the easy path
#   deploy.sh init   <dir>   copy the app into <dir> and create <dir>/.ai-room.env (optional to edit)
#   deploy.sh deploy <dir>   create/reuse the D1 database, set secrets, deploy, register the Telegram webhook
#   deploy.sh update <dir>   copy the latest app code from this skill into <dir>, then deploy
#   deploy.sh link   <dir>   open a fresh setup-page link (no Telegram needed)
#   deploy.sh status <dir>   show /health of the deployed worker
#
# Needs: Node.js 18+ (npx), curl, a Cloudflare account (free plan is enough).
# API keys are read from <dir>/.ai-room.env, which the user fills in themselves. Never paste keys into a chat.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE="$HERE/../template"
CMD="${1:-}"
DIR="${2:-}"

die() { echo "❌ $*" >&2; exit 1; }
info() { echo "▶ $*"; }

[ -n "$CMD" ] && [ -n "$DIR" ] || die "usage: deploy.sh install|init|deploy|update|link|status <dir>"
command -v node >/dev/null || die "Node.js 18+ is required: https://nodejs.org"
command -v curl >/dev/null || die "curl is required"
node -e 'process.exit(parseInt(process.versions.node)>=18?0:1)' || die "Node.js 18+ is required (now $(node -v))"

ENVF="$DIR/.ai-room.env"

# Read KEY=VALUE lines without executing the file.
getv() { [ -f "$ENVF" ] && node -e '
  const fs=require("fs");const k=process.argv[2];
  for (const l of fs.readFileSync(process.argv[1],"utf8").split(/\r?\n/)) {
    const m=l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if(m&&m[1]===k){process.stdout.write(m[2].replace(/^["\x27]|["\x27]$/g,""));break;}
  }' "$ENVF" "$1" || true; }
setv() { node -e '
  const fs=require("fs");const [f,k,v]=process.argv.slice(1);
  let lines=fs.existsSync(f)?fs.readFileSync(f,"utf8").split(/\r?\n/):[];let done=false;
  lines=lines.map(l=>{const m=l.match(/^\s*([A-Z0-9_]+)\s*=/);if(m&&m[1]===k){done=true;return k+"="+v;}return l;});
  if(!done)lines.push(k+"="+v);fs.writeFileSync(f,lines.join("\n"));' "$ENVF" "$1" "$2"; }
# Open a link in the user's browser (Windows Git Bash / WSL, macOS, Linux). Set HANBANG_NO_OPEN=1 to skip.
open_url() {
  [ -n "${HANBANG_NO_OPEN:-}" ] && return 1
  if command -v powershell.exe >/dev/null 2>&1; then powershell.exe -NoProfile -Command "Start-Process '$1'" >/dev/null 2>&1 && return 0; fi
  if command -v cmd.exe >/dev/null 2>&1; then cmd.exe /c start "" "$1" >/dev/null 2>&1 && return 0; fi
  if [ "$(uname 2>/dev/null)" = "Darwin" ] && command -v open >/dev/null 2>&1; then open "$1" && return 0; fi
  if command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 && return 0; fi
  return 1
}
rand() { node -e 'process.stdout.write(require("crypto").randomBytes(+process.argv[1]).toString("base64url"))' "$1"; }

copy_app() {
  mkdir -p "$DIR/src"
  cp "$TEMPLATE"/src/*.js "$DIR/src/"
  cp "$TEMPLATE/schema.sql" "$DIR/schema.sql"
  cp "$TEMPLATE/wrangler.toml.tpl" "$DIR/wrangler.toml.tpl"
  [ -f "$DIR/.gitignore" ] || printf '.ai-room.env\n*.json\n.wrangler/\nnode_modules/\n' > "$DIR/.gitignore"
}

case "$CMD" in
install)
  if [ ! -f "$ENVF" ]; then "$0" init "$DIR"; fi
  exec "$0" deploy "$DIR"
  ;;

init)
  [ -f "$ENVF" ] && die "$ENVF already exists. Use: deploy.sh deploy $DIR"
  copy_app
  cat > "$ENVF" <<'EOF'
# Hanbang settings. Fill in the blanks yourself; keep this file private (it is in .gitignore).
# Worker name: lowercase letters, numbers, dashes. It becomes https://<name>.<your-subdomain>.workers.dev
WORKER_NAME=hanbang

# Telegram (optional): @BotFather → /newbot → copy the token. Leave empty to use only Discord/LINE.
TG_TOKEN=

# AI keys: easiest is the setup page (the installer prints its link), which also shows
# where to get each key and lists 10+ AIs. You can also put Claude / Gemini / GPT keys here.
ANTHROPIC_API_KEY=
GEMINI_API_KEY=
OPENAI_API_KEY=

# Optional: give each AI its own Telegram bot so it appears as its own member (own name and picture).
# Make extra bots in @BotFather, add each to the group, paste the tokens here. Empty = that AI speaks through the main bot.
TG_TOKEN_CLAUDE=
TG_TOKEN_GEMINI=
TG_TOKEN_GPT=

# Optional: let the AIs read YOUR OWN Notion / Google Drive (read only). Off in every group until the owner sends /data on.
# Notion: notion.so/profile/integrations → New internal integration → copy the secret here,
#         then on each page or teamspace page you allow: ••• → Connections → add the integration. It sees nothing else.
NOTION_TOKEN=
# Google Drive: path to a service account JSON key file (Google Cloud console → IAM → Service accounts → Keys → JSON).
#         Enable "Google Drive API" in that project, then share only the folders you allow with the service account email.
GDRIVE_SA_FILE=

# Model IDs. Change them here if a provider renames its models, then run deploy again.
CLAUDE_MODEL=claude-sonnet-5-5
GEMINI_MODEL=gemini-3.5-flash
OPENAI_MODEL=gpt-6-luna

# Filled in automatically by deploy.sh. Do not share.
TG_WEBHOOK_SECRET=
ADMIN_KEY=
DB_ID=
WORKER_URL=
EOF
  chmod 600 "$ENVF" 2>/dev/null || true
  info "Created $DIR. Nothing to fill in: Telegram, Discord, LINE and AI keys are added on the setup page after deploy. Next: deploy.sh deploy $DIR"
  ;;

update)
  [ -f "$ENVF" ] || die "No $ENVF. Run init first."
  copy_app
  info "App code updated."
  exec "$0" deploy "$DIR"
  ;;

deploy)
  [ -f "$ENVF" ] || die "No $ENVF. Run: deploy.sh init $DIR"
  NAME="$(getv WORKER_NAME)"; TG_TOKEN="$(getv TG_TOKEN)"
  [[ "$NAME" =~ ^[a-z0-9][a-z0-9-]{1,40}$ ]] || die "WORKER_NAME must be lowercase letters, numbers and dashes"

  if [ -n "$TG_TOKEN" ]; then
    info "Checking the Telegram bot token…"
    TGME="$(curl -s "https://api.telegram.org/bot${TG_TOKEN}/getMe" || true)"
    echo "$TGME" | grep -q '"ok":true' || die "Telegram rejected TG_TOKEN. Copy it again from @BotFather."
  else
    info "No TG_TOKEN: skipping Telegram (connect Discord or LINE on the setup page)."
  fi

  cd "$DIR"
  WR="npx --yes wrangler@4"

  info "Checking Cloudflare login…"
  if ! $WR whoami 2>/dev/null | grep -qi "logged in"; then
    info "A browser window opens for Cloudflare login."
    $WR login
  fi

  [ -n "$(getv TG_WEBHOOK_SECRET)" ] || setv TG_WEBHOOK_SECRET "$(rand 24)"
  [ -n "$(getv ADMIN_KEY)" ] || setv ADMIN_KEY "$(rand 24)"

  DB_NAME="${NAME}-db"
  DB_ID="$(getv DB_ID)"
  if [ -z "$DB_ID" ]; then
    DB_ID="$($WR d1 list --json 2>/dev/null | node -e '
      let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const a=JSON.parse(s);const x=a.find(d=>d.name===process.argv[1]);if(x)process.stdout.write(x.uuid||x.database_id||"")}catch{}})' "$DB_NAME")"
    if [ -z "$DB_ID" ]; then
      info "Creating D1 database $DB_NAME…"
      OUT="$($WR d1 create "$DB_NAME" 2>&1)" || { echo "$OUT"; die "D1 create failed"; }
      DB_ID="$(echo "$OUT" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)"
      [ -n "$DB_ID" ] || { echo "$OUT"; die "Could not read the database id"; }
    fi
    setv DB_ID "$DB_ID"
  fi

  sed -e "s/__WORKER_NAME__/$NAME/g" -e "s/__DB_ID__/$DB_ID/g" \
      -e "s/__CLAUDE_MODEL__/$(getv CLAUDE_MODEL)/g" -e "s/__GEMINI_MODEL__/$(getv GEMINI_MODEL)/g" \
      -e "s/__OPENAI_MODEL__/$(getv OPENAI_MODEL)/g" wrangler.toml.tpl > wrangler.toml
  # First install: a Worker cannot bind to itself before it exists, so deploy once without the SELF binding.
  if [ -z "$(getv WORKER_URL)" ]; then
    sed '/#SELF_START/,/#SELF_END/d' wrangler.toml > wrangler.first.toml
    info "First deploy (creating the Worker)…"
    FOUT="$($WR deploy --config wrangler.first.toml 2>&1)" || { echo "$FOUT"; die "First deploy failed"; }
    FURL="$(echo "$FOUT" | grep -oE 'https://[a-zA-Z0-9.-]+\.workers\.dev' | head -1)"
    [ -n "$FURL" ] && setv WORKER_URL "$FURL"
    rm -f wrangler.first.toml
  fi

  info "Applying database schema…"
  $WR d1 execute "$DB_NAME" --remote --file schema.sql >/dev/null
  # Upgrades from older versions: add columns that CREATE TABLE IF NOT EXISTS cannot add. "duplicate column" errors are expected.
  for SQL in "ALTER TABLE chats ADD COLUMN lang TEXT NOT NULL DEFAULT 'ko'" \
             "ALTER TABLE agents ADD COLUMN role TEXT NOT NULL DEFAULT 'write'" \
             "ALTER TABLE chats ADD COLUMN data_on INTEGER NOT NULL DEFAULT 0"; do
    $WR d1 execute "$DB_NAME" --remote --command "$SQL" >/dev/null 2>&1 || true
  done

  info "Deploying worker…"
  DOUT="$($WR deploy 2>&1)" || { echo "$DOUT"; die "Deploy failed"; }
  URL="$(echo "$DOUT" | grep -oE 'https://[a-zA-Z0-9.-]+\.workers\.dev' | head -1)"
  [ -n "$URL" ] || URL="$(getv WORKER_URL)"
  [ -n "$URL" ] || { echo "$DOUT"; die "Could not read the worker URL. Put it in WORKER_URL in $ENVF and run deploy again."; }
  setv WORKER_URL "$URL"

  info "Saving secrets in Cloudflare…"
  for K in TG_TOKEN TG_WEBHOOK_SECRET ADMIN_KEY ANTHROPIC_API_KEY GEMINI_API_KEY OPENAI_API_KEY TG_TOKEN_CLAUDE TG_TOKEN_GEMINI TG_TOKEN_GPT NOTION_TOKEN; do
    V="$(getv "$K")"
    if [ -n "$V" ]; then
      printf '%s' "$V" | $WR secret put "$K" >/dev/null
    else
      $WR secret delete "$K" --force >/dev/null 2>&1 || true
    fi
  done

  SAF="$(getv GDRIVE_SA_FILE)"
  if [ -n "$SAF" ]; then
    SAF="${SAF/#\~/$HOME}"
    [ -f "$SAF" ] || die "GDRIVE_SA_FILE not found: $SAF"
    node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));if(!j.client_email||!j.private_key)process.exit(1);console.log("   Drive service account: "+j.client_email+"  ← share your folders with this email")' "$SAF" || die "GDRIVE_SA_FILE is not a service account JSON key"
    $WR secret put GDRIVE_SA_JSON < "$SAF" >/dev/null
  else
    $WR secret delete GDRIVE_SA_JSON --force >/dev/null 2>&1 || true
  fi

  info "Registering the Telegram webhook (a new workers.dev address can take a minute)…"
  RES=""
  for i in 1 2 3 4 5 6 7 8; do
    RES="$(curl -s -H "x-admin-key: $(getv ADMIN_KEY)" "$URL/setup" || true)"
    echo "$RES" | grep -q '"webhook_ok":true' && break
    sleep 8
  done
  echo "$RES" | grep -q '"webhook_ok":true' || { echo "$RES"; die "Webhook setup failed. Run deploy again in a minute."; }

  LINK="$(node -e 'try{process.stdout.write(JSON.parse(process.argv[1]).settings_link||"")}catch{}' "$RES")"
  OPENED=""
  [ -n "$LINK" ] && open_url "$LINK" && OPENED=1
  node -e '
    const [res,url,opened]=process.argv.slice(1); const r=JSON.parse(res);
    console.log("\n✅ Deployed: "+url+"  (v"+r.version+")");
    if(opened) console.log("\n👉 Your setup page just opened in the browser. Everything else happens there.");
    else console.log("\n👉 Open your setup page now (works once, for 15 minutes; copy the whole line):\n\n"+r.settings_link+"\n");
    console.log("   On the page: connect Telegram (paste the @BotFather token → Connect → Open Telegram → Start),");
    console.log("   pick 1-2 AIs and paste their keys, then press \"Add the bot to a group\". No /bind needed.");
    console.log("   Lost the page? Send /settings to your bot in a 1:1 chat, or run: deploy.sh link "+process.argv[4]);
    if(r.telegram!=="off" && r.claim_url) console.log("\nTelegram owner (one tap): "+r.claim_url);
  ' "$RES" "$URL" "$OPENED" "$DIR"
  ;;

link)
  URL="$(getv WORKER_URL)"; [ -n "$URL" ] || die "Not deployed yet"
  RES="$(curl -s -H "x-admin-key: $(getv ADMIN_KEY)" "$URL/setup" || true)"
  LINK="$(node -e 'try{process.stdout.write(JSON.parse(process.argv[1]).settings_link||"")}catch{}' "$RES")"
  [ -n "$LINK" ] || { echo "$RES"; die "Could not get a setup link"; }
  open_url "$LINK" && info "Setup page opened in your browser." || { echo; echo "$LINK"; echo; info "Open this link (works once, 15 minutes)."; }
  ;;

status)
  URL="$(getv WORKER_URL)"; [ -n "$URL" ] || die "Not deployed yet"
  curl -s "$URL/health"; echo
  ;;

*) die "unknown command: $CMD" ;;
esac
