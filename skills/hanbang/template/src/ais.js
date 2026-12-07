// AI catalog: every assistant the settings page shows. The owner picks one, pastes its API key, and it joins the room.
// kind: anthropic | gemini | openai (Responses API) | chat (OpenAI-compatible /chat/completions) | app (joins by link, no key)
// Field names: key = keyField, model = modelField, own bot = TG_TOKEN_<ID>, pause = OFF_<ID>, base override = BASE_<ID>.

export const CATALOG = [
  // Bangi: a free AI that needs no key at all. It runs on Cloudflare Workers AI in the owner's own account
  // (free daily allowance), so a new install can chat right away. On by itself until another AI is added.
  { id: "free", label: "Bangi", maker: "Workers AI", kind: "workersai", names: ["bangi", "방이", "バンギ"],
    // Measured on Workers AI (Dec 2026): Mistral Small 3.1 answers a short Korean or English line in about 0.5 s and a
    // full guide in about 12 s; models that "think" first (Gemma 4, GLM) took 4–23 s for the same and are not used.
    keyField: null, modelField: "FREE_MODEL", model: "@cf/mistralai/mistral-small-3.1-24b-instruct",
    fallbacks: ["@cf/meta/llama-3.3-70b-instruct-fp8-fast"],
    ko: ["키가 필요 없어요. 설치하자마자 켜져 있어요", "Cloudflare 무료 사용량 안에서 돌아가요(하루 가벼운 대화 수백 번 정도)", "다른 AI를 켜면 방이는 저절로 쉬어요. 같이 쓰려면 아래에서 '항상 켜기'"],
    en: ["No key needed: it is on as soon as you install", "Runs inside Cloudflare's free daily allowance (a few hundred short chats a day)", "When you add another AI, Bangi rests by itself. Choose 'Always on' below to keep it"] },
  { id: "claude", label: "Claude", maker: "Anthropic", kind: "anthropic", names: ["클로드", "claude"],
    keyField: "ANTHROPIC_API_KEY", modelField: "CLAUDE_MODEL", prefix: "sk-ant-", keyUrl: "https://platform.claude.com/settings/keys",
    ko: ["Claude Console 가입·로그인", "Settings → API keys → Create key", "sk-ant- 로 시작하는 키 복사(한 번만 보여요)", "유료: Billing에서 크레딧 충전. Claude 앱 구독과 별개"],
    en: ["Sign up or sign in to the Claude Console", "Settings → API keys → Create key", "Copy the key starting with sk-ant- (shown once)", "Paid: add credits in Billing. Separate from a Claude app plan"] },
  { id: "gemini", label: "Gemini", maker: "Google", kind: "gemini", names: ["제미나이", "잼미니", "gemini"],
    keyField: "GEMINI_API_KEY", modelField: "GEMINI_MODEL", prefix: "", keyUrl: "https://aistudio.google.com/apikey", free: true,
    warn: { ko: "⚠️ 카드 등록 없이 무료로 쓸 수 있지만, 무료 키로 보낸 대화는 구글이 읽고 AI 학습에 쓸 수 있어요. 회사 일·개인정보가 오가는 방이면 AI Studio에서 결제(Billing)를 켜 유료 등급으로 쓰세요. 유료 등급 대화는 학습에 쓰이지 않아요.",
      en: "⚠️ Free with no card, but chats sent with a free-tier key may be read by Google and used to train its AI. For work or personal information, turn on Billing in AI Studio (paid tier): paid-tier chats are not used for training.",
      ja: "⚠️ カード登録なしで無料で使えますが、無料キーで送った会話は Google が読み、AIの学習に使うことがあります。仕事や個人情報を扱うなら AI Studio で Billing をオンにして有料枠で使ってください。有料枠の会話は学習に使われません。" },
    ko: ["구글 계정으로 Google AI Studio 로그인(만 18세 이상)", "Create API key", "만들어진 키 복사 (AIza… 또는 AQ.… 로 시작)", "카드 없이 무료 등급으로 바로 써져요"],
    en: ["Sign in to Google AI Studio (18+)", "Create API key", "Copy the key (starts with AIza… or AQ.…)", "Works right away on the free tier, no card needed"] },
  { id: "gpt", label: "GPT", maker: "OpenAI", kind: "openai", names: ["지피티", "챗지피티", "gpt", "chatgpt"],
    keyField: "OPENAI_API_KEY", modelField: "OPENAI_MODEL", prefix: "sk-", keyUrl: "https://platform.openai.com/api-keys",
    ko: ["OpenAI Platform 로그인(ChatGPT 구독과 별도 결제)", "API keys → Create new secret key", "sk- 로 시작하는 키 복사(한 번만 보여요)", "유료: Billing에서 크레딧을 먼저 충전"],
    en: ["Sign in to the OpenAI Platform (billed separately from ChatGPT)", "API keys → Create new secret key", "Copy the key starting with sk- (shown once)", "Paid: add credit in Billing first"] },
  { id: "deepseek", label: "DeepSeek", maker: "DeepSeek", kind: "chat", names: ["딥시크", "deepseek"],
    keyField: "KEY_DEEPSEEK", modelField: "MODEL_DEEPSEEK", base: "https://api.deepseek.com", model: "deepseek-chat",
    prefix: "sk-", keyUrl: "https://platform.deepseek.com/api_keys",
    ko: ["DeepSeek Platform 가입", "API keys → Create new API key", "충전식(저렴한 편)", "중국 회사 서버로 전송돼요. 민감한 대화는 주의"],
    en: ["Sign up to the DeepSeek Platform", "API keys → Create new API key", "Prepaid (low cost)", "Data goes to servers of a company in China; mind sensitive chats"] },
  { id: "grok", label: "Grok", maker: "xAI", kind: "chat", names: ["그록", "grok"],
    keyField: "KEY_GROK", modelField: "MODEL_GROK", base: "https://api.x.ai/v1", prefix: "xai-", keyUrl: "https://console.x.ai",
    ko: ["xAI Console 가입", "API Keys → Create API key", "xai- 로 시작하는 키 복사", "유료(크레딧). 키 확인 후 모델을 고르세요"],
    en: ["Sign up to the xAI Console", "API Keys → Create API key", "Copy the key starting with xai-", "Paid (credits). Pick a model after checking the key"] },
  { id: "mistral", label: "Mistral", maker: "Mistral AI", kind: "chat", names: ["미스트랄", "mistral"],
    keyField: "KEY_MISTRAL", modelField: "MODEL_MISTRAL", base: "https://api.mistral.ai/v1", model: "mistral-large-latest",
    keyUrl: "https://console.mistral.ai/api-keys", free: true,
    ko: ["Mistral 콘솔 가입", "API Keys → Create new key", "무료 체험 플랜 있음(요청 한도 작음)", "유럽 회사"],
    en: ["Sign up to the Mistral console", "API Keys → Create new key", "Free experiment plan (low rate limits)", "European company"] },
  { id: "solar", label: "Solar", maker: "Upstage", kind: "chat", names: ["솔라", "업스테이지", "solar"],
    keyField: "KEY_SOLAR", modelField: "MODEL_SOLAR", base: "https://api.upstage.ai/v1/solar", model: "solar-pro",
    prefix: "up_", keyUrl: "https://console.upstage.ai/api-keys",
    ko: ["Upstage 콘솔 가입(한국 회사, 한국어에 강해요)", "API Keys → Create new key", "가입 시 체험 크레딧이 있을 수 있어요", "키 확인 후 모델 확인"],
    en: ["Sign up to the Upstage console (Korean company, strong in Korean)", "API Keys → Create new key", "Trial credits may be included", "Check the model after the key"] },
  { id: "kimi", label: "Kimi", maker: "Moonshot AI", kind: "chat", names: ["키미", "kimi"],
    keyField: "KEY_KIMI", modelField: "MODEL_KIMI", base: "https://api.moonshot.ai/v1", prefix: "sk-", keyUrl: "https://platform.moonshot.ai/console/api-keys",
    ko: ["Moonshot 플랫폼 가입", "API Keys → Create", "충전식", "중국 회사 서버로 전송돼요"],
    en: ["Sign up to the Moonshot platform", "API Keys → Create", "Prepaid", "Data goes to servers of a company in China"] },
  { id: "qwen", label: "Qwen", maker: "Alibaba", kind: "chat", names: ["큐웬", "qwen"],
    keyField: "KEY_QWEN", modelField: "MODEL_QWEN", base: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", model: "qwen-plus",
    prefix: "sk-", keyUrl: "https://modelstudio.console.alibabacloud.com",
    ko: ["Alibaba Cloud Model Studio(국제) 가입", "API Key 만들기", "무료 체험 토큰이 있을 수 있어요", "중국 본토 계정이면 주소가 달라요(고급 설정)"],
    en: ["Sign up to Alibaba Cloud Model Studio (international)", "Create an API key", "Free trial tokens may be included", "Mainland China accounts use another address (advanced)"] },
  { id: "perplexity", label: "Perplexity", maker: "Perplexity", kind: "chat", names: ["퍼플렉시티", "perplexity"],
    keyField: "KEY_PERPLEXITY", modelField: "MODEL_PERPLEXITY", base: "https://api.perplexity.ai", model: "sonar",
    prefix: "pplx-", keyUrl: "https://www.perplexity.ai/account/api/keys", web: true,
    ko: ["Perplexity 계정 → API 설정", "결제 수단 등록 후 API Key 생성", "pplx- 로 시작하는 키 복사", "웹 검색을 해서 출처와 함께 답해요"],
    en: ["Perplexity account → API settings", "Add a payment method, then generate an API key", "Copy the key starting with pplx-", "Searches the web and answers with sources"] },

  // Apps without a public API: they join with an agent link and answer when they check the room.
  { id: "pickle", label: "Pickle", maker: "Pickle", kind: "app", names: ["피클", "pickle"],
    ko: ["단톡방에서 /agent 피클", "봇이 1:1로 보낸 링크를 피클 앱에 붙여넣기", "피클이 방을 확인할 때 답해요(몇 분 간격)"],
    en: ["In the group: /agent Pickle", "Paste the link the bot sends you into the Pickle app", "Pickle answers when it checks the room (every few minutes)"] },
  { id: "claude-code", label: "Claude Code", maker: "Anthropic", kind: "app", names: [],
    ko: ["단톡방에서 /agent 이름", "받은 MCP 주소로: claude mcp add --transport http hanbang <주소>/mcp --header \"Authorization: Bearer <키>\"", "내 컴퓨터의 파일·도구로 일하고, 위험한 일은 승인 버튼을 거쳐요"],
    en: ["In the group: /agent name", "With the MCP address: claude mcp add --transport http hanbang <url>/mcp --header \"Authorization: Bearer <key>\"", "Works with your computer's files and tools; risky actions go through the approve button"] },
  { id: "codex", label: "Codex", maker: "OpenAI", kind: "app", names: [],
    ko: ["단톡방에서 /agent 코덱스", "받은 링크를 Codex에 주고 '이 안내대로 방에 참여해'라고 하기"],
    en: ["In the group: /agent Codex", "Give the link to Codex and say 'join the room as this guide says'"] },
  { id: "chat-apps", label: "ChatGPT · Gemini · Claude 앱", maker: "", kind: "app", names: [],
    ko: ["채팅 앱은 스스로 방을 확인하지 못해요", "/agent 이름으로 링크를 만들어 앱에 주고 '방 읽고 답해 줘'라고 할 때만 답해요", "바로 답하게 하려면 위의 API 키 방식을 쓰세요"],
    en: ["Chat apps cannot check the room on their own", "Make a link with /agent name, give it to the app, and it answers when you say 'read the room'", "For instant replies use the API key option above"] },
];

export const CUSTOM_SLOTS = 2; // "my own AI": any OpenAI-compatible service (OpenRouter, Groq, Together, a company gateway…)

export function catalogFields() {
  const f = [];
  f.push({ k: "FREE_ON", kind: "plain", re: /^(auto|1|0)$/, def: "auto" });
  for (const a of CATALOG) {
    if (a.kind === "app") continue;
    if (a.kind === "workersai") { f.push({ k: a.modelField, kind: "plain", re: /^@cf\/[A-Za-z0-9._\/-]{1,100}$/ }); continue; }
    f.push({ k: a.keyField, kind: "secret", test: a.id, prefix: a.prefix });
    f.push({ k: a.modelField, kind: "plain", re: /^[A-Za-z0-9._:\/@-]{1,120}$/ });
    f.push({ k: `TG_TOKEN_${a.id.toUpperCase()}`, kind: "secret", test: "telegram" });
    f.push({ k: `OFF_${a.id.toUpperCase()}`, kind: "plain", re: /^[01]$/ });
    if (a.kind === "chat") f.push({ k: `BASE_${a.id.toUpperCase()}`, kind: "plain", re: /^https:\/\/[A-Za-z0-9.\-]+(:\d+)?(\/[A-Za-z0-9._~\-\/]*)?$/ });
  }
  for (let i = 1; i <= CUSTOM_SLOTS; i++) {
    f.push({ k: `CUSTOM${i}_KEY`, kind: "secret", test: `custom${i}` });
    f.push({ k: `CUSTOM${i}_NAME`, kind: "plain", re: /^[\p{L}\p{N} ._-]{1,20}$/u });
    f.push({ k: `CUSTOM${i}_BASE`, kind: "plain", re: /^https:\/\/[A-Za-z0-9.\-]+(:\d+)?(\/[A-Za-z0-9._~\-\/]*)?$/ });
    f.push({ k: `CUSTOM${i}_MODEL`, kind: "plain", re: /^[A-Za-z0-9._:\/@-]{1,120}$/ });
    f.push({ k: `TG_TOKEN_CUSTOM${i}`, kind: "secret", test: "telegram" });
    f.push({ k: `OFF_CUSTOM${i}`, kind: "plain", re: /^[01]$/ });
  }
  return f;
}

// The AIs that will answer in rooms right now (key set, not paused), with their resolved settings.
export function activeAIs(cfg) {
  const out = [];
  for (const a of CATALOG) {
    if (a.kind === "app" || a.kind === "workersai") continue;
    const ID = a.id.toUpperCase();
    if (!cfg[a.keyField] || cfg[`OFF_${ID}`] === "1") continue;
    out.push({ ...a, key: cfg[a.keyField], model: cfg[a.modelField] || a.model || "", base: cfg[`BASE_${ID}`] || a.base, bot: cfg[`TG_TOKEN_${ID}`] });
  }
  for (let i = 1; i <= CUSTOM_SLOTS; i++) {
    const name = (cfg[`CUSTOM${i}_NAME`] || "").trim();
    if (!cfg[`CUSTOM${i}_KEY`] || !name || !cfg[`CUSTOM${i}_BASE`] || cfg[`OFF_CUSTOM${i}`] === "1") continue;
    out.push({ id: `custom${i}`, label: name, kind: "chat", names: [name.toLowerCase()], key: cfg[`CUSTOM${i}_KEY`],
      model: cfg[`CUSTOM${i}_MODEL`] || "", base: cfg[`CUSTOM${i}_BASE`], bot: cfg[`TG_TOKEN_CUSTOM${i}`] });
  }
  const free = CATALOG.find((a) => a.kind === "workersai");
  const on = cfg.FREE_ON === "1" || (cfg.FREE_ON !== "0" && !out.length);
  if (cfg.AI && on) out.unshift({ ...free, key: "", model: cfg.FREE_MODEL || free.model });
  return out;
}

// Which model to preselect when a key is checked and no model was chosen yet.
// Chat needs quick answers: for Gemini the light "flash-lite" model answers in about a second; bigger models can be chosen in the settings.
export function preferredModel(id, models) {
  const pref = { claude: /sonnet/, gemini: /flash-lite(?!.*(image|tts|live|audio|preview))/, gpt: /mini|luna/, grok: /grok/, kimi: /kimi|moonshot/, solar: /solar-pro/, qwen: /qwen-plus|qwen/, mistral: /large-latest|medium/ }[id];
  const hits = pref ? models.filter((m) => pref.test(m)) : [];
  if (!hits.length && id === "gemini") { const f = models.filter((m) => /flash(?!.*(image|tts|live|audio))/.test(m)); if (f.length) return newestStable(f); }
  return hits.length ? newestStable(hits) : models[0] || "";
}
// Highest version first; among equals prefer stable names (no preview/exp/dated suffix), then the shortest.
function newestStable(list) {
  const ver = (m) => (m.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const unstable = (m) => (/(preview|exp|experimental|beta|-\d{4}-?\d{2}|\d{8})/i.test(m) ? 1 : 0);
  return [...list].sort((a, b) => {
    const va = ver(a), vb = ver(b);
    for (let i = 0; i < Math.max(va.length, vb.length, 1); i++) { const d = (vb[i] || 0) - (va[i] || 0); if (d) return d > 0 ? 1 : -1; if (i === 0) break; }
    return unstable(a) - unstable(b) || a.length - b.length;
  })[0];
}
