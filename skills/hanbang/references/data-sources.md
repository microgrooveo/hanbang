# Connecting the owner's Notion and Google Drive (read only)

Both are read only and scoped by the user's own sharing: the app can see only what the user explicitly shares with it. Nothing is copied or indexed in advance; documents are fetched at the moment the owner asks.

## Notion (about 3 minutes)

1. Open https://www.notion.so/profile/integrations → **New integration** → type **Internal** → pick the workspace → name it (e.g. "ai-room") → Save.
2. Under Capabilities, keep only **Read content**. Turn off insert and update. User info is not needed.
3. Copy the **Internal Integration Secret** (starts with `ntn_`). The user pastes it into `NOTION_TOKEN=` in `.ai-room.env` themselves.
4. In Notion, on each page the AIs may read: `•••` → **Connections** → add the integration. Child pages are included. Unshared pages stay invisible.
5. `deploy.sh deploy <dir>` again.

Limits: page text blocks only (paragraphs, headings, lists, to-dos, quotes, callouts); databases are found by page title, and images and files are skipped. Up to 3 pages per question.

## Google Drive (about 10 minutes)

A service account is a robot Google account. It sees only the folders the user shares with it, so the user's whole Drive stays closed.

1. https://console.cloud.google.com → create a project (e.g. "ai-room").
2. **APIs & Services → Library → Google Drive API → Enable.**
3. **IAM & Admin → Service Accounts → Create service account** (no roles needed) → open it → **Keys → Add key → Create new key → JSON**. A `.json` file downloads.
4. Move the file somewhere private (e.g. `~/ai-room/drive-key.json`) and set `GDRIVE_SA_FILE=~/ai-room/drive-key.json`. The folder's `.gitignore` excludes `*.json`, but tell the user never to share this file: it is a key.
5. `deploy.sh deploy <dir>`. It prints the service account email (`…@….iam.gserviceaccount.com`).
6. In Google Drive, **share only the folders the AIs may read** with that email as **Viewer**.

Limits: Google Docs, Slides (as text) and Sheets (as CSV) and plain text files are read; PDFs, images and Office files are listed by name only. Search uses Drive full-text search on up to 4 words from the question. Up to 3 files per question, 6,000 characters each.

Google Workspace admins may block service-account sharing outside the domain; then the user shares from a personal account or asks their admin.

## Turning it on

In each group where it should work, the owner sends `/data on` (`/data off` to stop). Only the owner's questions use the data, and only when they mention 노션 / 드라이브 / 자료 / notion / drive / docs while calling an AI, e.g. "클로드, 노션에서 12월 회의록 찾아서 요약해 줘". Every lookup is written to `/log` with the titles read.

## To revoke

Notion: remove the integration from the pages, or delete it. Drive: unshare the folders or delete the service account key in the Cloud console. Then empty the setting and deploy again.
