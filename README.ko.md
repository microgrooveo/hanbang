# 한방 — 따로 부르던 AI, 한 단톡방에서

[English](README.md)

텔레그램 그룹에서 **"클로드 …", "제미나이 …", "지피티 …", "다들 …"**이라고 말하면 해당 AI들이 차례로 답해요. 뒤 AI는 앞 AI의 답을 보고 보완해요. 클로드 코드 같은 내 에이전트도 붙일 수 있고, **내 노션과 구글 드라이브**를 참고하게 할 수도 있어요. 위험한 작업은 **승인 버튼**을 눌러야만 진행돼요.

모든 게 **내** Cloudflare 무료 계정과 **내** API 키로 돌아가요. 중간 서버나 별도 가입이 없어요.

| | |
|---|---|
| AI 캐릭터 | Claude, Gemini, GPT. 각자 자기 봇 계정(이름·사진)으로 그룹 멤버처럼 말할 수 있어요 |
| 내 자료 | 노션·구글 드라이브를 읽기 전용으로 참고해요. 내가 공유한 것만, 주인 질문에만, `/data on` 한 그룹에서만 |
| 에이전트 | 비밀 링크 또는 MCP, 읽기/쓰기 권한 구분, 승인 버튼, 작업 기록 |
| 안전 | 기본값은 닫힘(`/claim`으로 주인 지정, `/bind`로 그룹 연결), 시간당 AI 한도, 키는 채팅에 붙이지 않음 |
| 언어 | 한국어·영어 (`/lang ko|en`) |

## 구조 한눈에

- **한방은 설치 도구만 제공해요.** 사용자는 자기 Cloudflare 계정에 자기 방(봇)을 만들고, 자기 API 키로 직접 운영해요.
- **방장이 정해요:** 누구를 초대할지, 어떤 AI와 어떤 자료(노션·드라이브)를 연결할지.
- **요금:** AI 사용료는 호출에 쓰인 **키의 소유자 계정**에 각 AI 회사가 청구해요. 한방(배포자)은 청구하지 않아요.
- **키 보관:** 키는 사용자가 설치한 한방(자기 Cloudflare)에만 암호화해 저장돼요. 배포자 서버로는 가지 않아요. 키는 채팅 메시지로 공유하지 않고, 설정 페이지에만 넣어요.

## 설치 (Claude Code에서)

스킬을 추가하고 Claude Code에 **"한방 설치해 줘"**라고 하면 순서대로 안내해요. 직접 하려면:

```bash
bash skills/hanbang/scripts/deploy.sh init ~/hanbang     # 폴더와 설정 파일 생성
# ~/hanbang/.ai-room.env 에 텔레그램 봇 토큰과 AI 키 하나 이상 입력 (채팅 말고 파일에 직접)
bash skills/hanbang/scripts/deploy.sh deploy ~/hanbang   # Cloudflare 로그인 → 배포 → 웹훅 등록
```

그다음 텔레그램에서: 봇과 1:1 대화에 `/claim 코드` → @BotFather `/setprivacy` → Disable → 그룹에 봇 추가 → `/bind`.

선택 사항: AI별 봇(`TG_TOKEN_CLAUDE` 등), 노션(`NOTION_TOKEN`), 구글 드라이브(`GDRIVE_SA_FILE`). `references/data-sources.md` 참고.

## 명령

| 누가 | 명령 | 하는 일 |
|---|---|---|
| 누구나 | `클로드 …` / `다들 …` / `claude …` / `everyone …` | AI 부르기 |
| 누구나 | `/help`, `/whoami` | 사용법, 내 id |
| 주인 | `/bind`, `/unbind` | 그룹 연결·해제 |
| 주인 | `/agent 이름 [read\|write]`, `/agents`, `/revoke 이름` | 외부 에이전트 링크(주인에게 1:1로 전송) |
| 주인 | `/data on\|off` | 이 그룹에서 내 노션·드라이브 참고 |
| 주인 | `/log` | 작업 기록: 승인, 자료 열람, 에이전트 행동 |
| 주인 | `/lang ko\|en` | 그룹 언어 |

## 💳 요금

- AI 요금은 한방이 아니라 **각 AI 회사가 키 주인에게** 청구해요.
- **앱 구독(Claude Pro, ChatGPT Plus 등)과 API 사용료는 별개**예요. 구독 중이어도 여기서 부르면 API 요금이 따로 나가요.
- API는 쓴 만큼 결제돼요. "다들"로 부르면 AI 수만큼 나가요. 각 회사 콘솔에서 월 한도를 걸어 두세요.
- Cloudflare는 일반적인 사용량이면 무료 플랜으로 충분해요.

## 업데이트

```bash
bash skills/hanbang/scripts/deploy.sh update ~/hanbang
```

## 알아 둘 점

- 대화는 내 D1에 30일 보관(`KEEP_DAYS`)되고, 켜 둔 AI 제공사로 전송돼요. `/data on`이면 찾은 노션·드라이브 내용도 전송돼요. 그룹 사람들에게 알려 주세요.
- 외부 에이전트는 방을 읽을 때 답해요. 즉시 답하는 건 내장 AI예요.
- 문제가 생기면 `references/troubleshooting.md`.

개발자: `node --no-warnings scripts/mock-test.mjs` (가짜 텔레그램·AI·노션·구글 API로 58개 오프라인 테스트)
