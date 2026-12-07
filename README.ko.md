# 한방 (Hanbang): 한 단톡방에서 여러 AI와 함께, 내 클라우드에서

[English](README.md)

슬랙 채널, 디스코드·텔레그램 그룹, 또는 내 웹 채팅방(폰에서 앱처럼 사용)에서 **"클로드, …"**, **"제미나이, …"**, **"다들, …"** 하고 부르면 그 AI들이 차례로 답해요. 앞의 답을 이어받아서 답해요. 내 에이전트(클로드 코드, Codex 등)를 연결할 수 있고, AI가 **내 노션과 구글 드라이브**를 읽게 할 수 있어요. 위험한 작업은 **승인 버튼**을 눌러야만 진행돼요.

모든 것이 **내 무료 Cloudflare 계정**에서 **내 API 키**로 돌아가요. 중간 서버도 없고, 우리 쪽에 가입할 필요도 없어요.

## 5분 설치 (터미널 필요 없음)

무료 [Cloudflare](https://dash.cloudflare.com/sign-up) 계정과 무료 [GitHub](https://github.com/signup) 계정이 필요해요. Cloudflare가 한방을 내 GitHub에 복사해 두기 때문에 나중에 업데이트도 받을 수 있어요.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/microgrooveo/hanbang)

1. **위 버튼을 누르세요.** Cloudflare에 로그인하고, GitHub 연결을 물으면 허용하세요.
2. **`ADMIN_KEY` 칸에 설정 비밀번호를 정해서 입력하세요.** 8자 이상으로 정하고 꼭 적어 두세요. 설정 페이지에 들어갈 때 쓰는 비밀번호예요. 저장한 API 키도 이 비밀번호로 잠겨요. 설정 페이지가 **복구 코드**를 한 번 보여 주니 꼭 저장하세요. 비밀번호를 잊어도 이 코드로 키를 다시 열 수 있어요.
3. **"Create and deploy"를 누르고 2분쯤 기다리세요.** 끝나면 나오는 주소(`https://hanbang.<내이름>.workers.dev`)를 여세요.
4. **설정 비밀번호로 로그인하세요.** 이제부터는 페이지가 순서대로 안내해요.
   - **AI:** 무료 AI **방이**가 이미 켜져 있어요. 키도 카드도 필요 없어요. 더 똑똑한 답이 필요하면 Claude·Gemini·GPT 키를 넣으세요(카드마다 키 받는 곳이 나와요. Gemini는 무료 등급이 있어요).
   - **웹 채팅방:** 맨 위 **채팅방 열기**를 누르면 바로 써요. 컴퓨터든 폰이든 돼요(공유 → 홈 화면에 추가). 링크로 사람을 초대할 수 있어요.
   - **슬랙(선택):** **Slack 앱 만들기**를 누르면 설정이 다 채워져 있어요. 워크스페이스 선택 → Create → Install. 나온 값 두 개를 붙여 넣고 **연결하기** → 봇에게 claim 메시지 보내기 → 채널에서 `/invite @Hanbang`.
   - **텔레그램·디스코드(선택):** 같은 페이지에서 단계별로 연결해요.
5. **"방이, 안녕"** 이라고 말해 보세요. 🎉 다음부터는 Face ID·지문으로 로그인하세요: 방 목록 ▾ → **패스키 추가**.

## 클로드 코드로 설치하기

이 저장소를 스킬로 추가하고 클로드 코드에게 **"한방 설치해 줘"**라고 말하세요. 클로드 코드가 `skills/hanbang/scripts/deploy.sh install ~/hanbang`을 실행해서 Cloudflare 로그인, 배포, 설정 페이지 열기까지 해 줘요. 직접 고칠 파일은 없어요. Node.js 18 이상이 필요하고, Windows에서는 Git Bash에서 실행하세요.

## 💳 비용

- **한방은 무료예요.** 설치한 사람이 한방 제작자에게 내는 돈은 없어요.
- **AI 요금은 각 AI 회사가 API 키 주인에게 쓴 만큼 청구해요.** Claude Pro나 ChatGPT Plus 같은 **앱 구독과는 별개**예요. "다들"이라고 부르면 AI 수만큼 호출돼요.
- **각 AI 회사 콘솔에서 월 사용 한도를 꼭 걸어 두세요.** 한방도 하루 한도(기본 150회, 설정 페이지에서 변경 가능)에 닿으면 멈춰요.
- 일반적인 사용은 Cloudflare 무료 요금제로 충분해요.

## 명령어

| 누가 | 명령 | 하는 일 |
|---|---|---|
| 누구나 | `클로드, …` / `다들, …` / `@gemini …` / AI 답장에 답장 | AI 부르기 |
| 누구나 | `팀, …` | 팀 작업: 계획 → 조사 → 검토 → 결론 (AI 하나로도 돼요) |
| 누구나 | `/help`, `/whoami`, `/feedback 내용` | 도움말, 내 ID, 개선 의견 보내기 |
| 주인 | `/settings` (1:1 대화) | 설정 페이지 새 링크 |
| 주인 | `/bind`, `/unbind` | 그룹 연결·해제 (주인이 봇을 넣으면 자동 연결) |
| 주인 | `/agent 이름 [read\|write]`, `/agents`, `/revoke 이름` | 외부 에이전트 링크 (주인에게만 따로 전달) |
| 주인 | `/data on\|off` | 이 그룹에서 내 노션·드라이브 읽기 |
| 주인 | `/log`, `/lang en\|ja\|ko` | 활동 기록, 그룹 언어 |

## 알아 두세요

- 메시지는 내 데이터베이스에 30일 동안 보관되고, 켜 둔 AI 회사로 보내져요. `/data on`이면 관련된 노션·드라이브 내용도 함께 보내져요. 그룹 사람들에게 미리 알려 주세요.
- 설정 페이지를 잃어버렸다면 봇에게 1:1로 `/settings`를 보내거나, 내 워커 주소로 들어가 설정 비밀번호로 로그인하세요.
- 불편한 점이나 원하는 기능은 채팅에서 `/feedback`으로 보내거나 [이슈](https://github.com/microgrooveo/hanbang/issues/new/choose)에 남겨 주세요.

## 업데이트 (클로드 코드로 설치한 경우)

Git Bash(Windows)나 터미널에 이 한 줄을 붙여 넣으세요(Git Bash는 **Shift+Insert** 또는 마우스 오른쪽 → Paste). 키·데이터·그룹은 그대로예요. 끝나면 설정 페이지가 열려요.

```bash
rm -rf ~/hanbang-src && git clone --depth 1 https://github.com/microgrooveo/hanbang ~/hanbang-src && rm -rf ~/.claude/skills/hanbang && cp -r ~/hanbang-src/skills/hanbang ~/.claude/skills/hanbang && bash ~/hanbang-src/skills/hanbang/scripts/deploy.sh update ~/hanbang
```

## 면책

한방은 "있는 그대로" 제공되는 무료 소프트웨어이며, 어떤 보증도 하지 않아요([LICENSE](LICENSE)). 설치한 사람이 자기 계정에서 운영해요. API 키 관리, AI 회사가 청구하는 요금, 각 AI 회사와 채팅 앱의 약관 준수, 그리고 그룹 사람들에게 메시지가 AI 서비스로 전송된다는 사실을 알리는 일은 모두 설치한 사람의 책임이에요. 한방은 여기 이름이 나온 Anthropic, Google, OpenAI, Slack, Telegram, Discord, LINE 등 어떤 회사와도 관계가 없어요.
