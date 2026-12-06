// Simple original buddy faces for the setup page (one shape, two dots, a smile). No company logos.
// Users choose their own bot pictures in @BotFather (/setuserpic); ai-room ships no brand artwork.


// What each AI is good at, shown on its card (plain description, not a persona).
export const ROLES = {
  claude: { ko: "긴 글·기획·코딩을 꼼꼼하게", en: "careful with long writing, plans and code" },
  gemini: { ko: "빠른 검색과 초안, 무료 등급", en: "fast drafts and lookups, free tier" },
  gpt: { ko: "아이디어·번역·일상 대화 두루", en: "all-round: ideas, translation, chat" },
  deepseek: { ko: "수학·논리·코딩 추론", en: "math, logic and coding reasoning" },
  grok: { ko: "직설적이고 재치 있는 답", en: "blunt, witty answers" },
  mistral: { ko: "간결한 정리, 유럽 회사", en: "concise summaries, European company" },
  solar: { ko: "한국어에 강한 국내 회사 모델", en: "strong in Korean, Korean company" },
  kimi: { ko: "아주 긴 자료 읽기", en: "very long documents" },
  qwen: { ko: "다국어·가성비", en: "multilingual, low cost" },
  perplexity: { ko: "웹 검색 후 출처와 함께 답", en: "searches the web, answers with sources" },
};

// One short sample reply per AI, shown with "예시 보기" before any key is entered (static text, no API call).
export const EXAMPLES = {
  claude: { q: { ko: "클로드, 이 기획안 빠진 거 봐 줘", en: "claude, what's missing in this plan?" }, a: { ko: "세 가지가 비어 있어요: 1) 목표 수치 2) 일정별 담당자 3) 실패하면 멈출 기준. 2번부터 채우면 나머지가 쉬워져요.", en: "Three gaps: 1) target numbers 2) an owner per milestone 3) a stop rule. Fill in 2 first; the rest gets easier." } },
  gemini: { q: { ko: "제미나이, 주말 부산 일정 초안", en: "gemini, a weekend plan for Busan" }, a: { ko: "토: 해운대 → 광안리 야경 / 일: 감천문화마을 → 국제시장. 이동은 지하철로 충분해요.", en: "Sat: Haeundae → Gwangalli at night / Sun: Gamcheon village → Gukje market. The subway is enough." } },
  gpt: { q: { ko: "지피티, 이 문장 영어로 자연스럽게", en: "gpt, make this sound natural" }, a: { ko: "\"Let's catch up next week\" 정도가 자연스러워요. 더 격식 있게는 \"Shall we schedule a call next week?\"", en: "\"Let's catch up next week\" works. More formal: \"Shall we schedule a call next week?\"" } },
  deepseek: { q: { ko: "딥시크, 이 계산 맞아?", en: "deepseek, is this math right?" }, a: { ko: "두 번째 줄에서 할인율을 두 번 적용했어요. 고치면 합계는 18만 원이에요.", en: "Line 2 applies the discount twice. Fixed, the total is 180,000." } },
  grok: { q: { ko: "그록, 솔직하게 이 제목 어때?", en: "grok, honestly, this title?" }, a: { ko: "솔직히 무난해요. 무난하면 안 눌러요. 숫자 하나 넣어 보세요.", en: "Honestly? Safe. Safe doesn't get clicks. Add a number." } },
  mistral: { q: { ko: "미스트랄, 회의록 세 줄 요약", en: "mistral, three-line summary" }, a: { ko: "결정: 1월 출시 · 보류: 가격 · 할 일: 디자인 수정(금요일까지)", en: "Decided: January launch · On hold: price · To do: design fix by Friday" } },
  solar: { q: { ko: "솔라, 부모님께 보낼 안부 문자", en: "solar, a message to my parents" }, a: { ko: "\"엄마 아빠, 요즘 날 추운데 감기 조심하세요. 주말에 전화드릴게요 😊\"", en: "\"Mom, Dad, it's getting cold—take care. I'll call this weekend 😊\"" } },
  kimi: { q: { ko: "키미, 이 긴 계약서 핵심만", en: "kimi, key points of this long contract" }, a: { ko: "해지는 30일 전 통보, 위약금 없음. 다만 자동 연장 조항이 7조에 있어요.", en: "Cancel with 30 days' notice, no penalty. But clause 7 auto-renews." } },
  qwen: { q: { ko: "큐웬, 이 메뉴 중국어로", en: "qwen, this menu in Chinese" }, a: { ko: "김치찌개 → 泡菜汤, 불고기 → 韩式烤牛肉, 비빔밥 → 拌饭", en: "Kimchi stew → 泡菜汤, bulgogi → 韩式烤牛肉, bibimbap → 拌饭" } },
  perplexity: { q: { ko: "퍼플렉시티, 이번 달 전기요금 바뀐 거 있어?", en: "perplexity, any change to power rates this month?" }, a: { ko: "(실제 답에서는 최신 기사를 찾아 요약하고, 출처 링크를 [1][2]로 붙여요.)", en: "(A real answer searches recent news, summarizes it, and adds source links [1][2].)" } },
};

function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) >>> 0; return h; }

// Simple original buddies: one plain shape, two dot eyes, a small smile. Each AI gets its own shape and color.
const face = (cx, cy, ink) =>
  `<circle cx="${cx - 7}" cy="${cy}" r="3.2" fill="${ink}"/><circle cx="${cx + 7}" cy="${cy}" r="3.2" fill="${ink}"/>` +
  `<path d="M${cx - 4.5} ${cy + 7} q4.5 4 9 0" fill="none" stroke="${ink}" stroke-width="2.4" stroke-linecap="round"/>` +
  `<circle cx="${cx - 12}" cy="${cy + 6}" r="3" fill="#ff8f8f" opacity=".35"/><circle cx="${cx + 12}" cy="${cy + 6}" r="3" fill="#ff8f8f" opacity=".35"/>`;
const BUDDY = {
  claude:     { bg: "#fdeee3", c: "#f0a070", shape: `<rect x="14" y="14" width="36" height="36" rx="11"/>` },
  gemini:     { bg: "#e5f5f1", c: "#6cc6b4", shape: `<circle cx="32" cy="33" r="19"/>` },
  gpt:        { bg: "#ecebfb", c: "#9d95e8", shape: `<path d="M32 12 l18 10 v20 l-18 10 l-18 -10 v-20 z"/>` },
  deepseek:   { bg: "#e5eefb", c: "#76a3e6", shape: `<path d="M32 10 c10 14 18 21 18 30 a18 18 0 0 1 -36 0 c0 -9 8 -16 18 -30 z"/>` },
  grok:       { bg: "#efefef", c: "#9aa0a8", shape: `<path d="M32 13 l20 34 h-40 z" stroke="#9aa0a8" stroke-width="6" stroke-linejoin="round"/>`, cy: 37 },
  mistral:    { bg: "#fdebe8", c: "#ee8f7f", shape: `<ellipse cx="32" cy="34" rx="22" ry="16"/>` },
  solar:      { bg: "#fff6d8", c: "#f2c94c", shape: `<circle cx="22" cy="25" r="10"/><circle cx="42" cy="25" r="10"/><circle cx="22" cy="42" r="10"/><circle cx="42" cy="42" r="10"/><circle cx="32" cy="33" r="12"/>` },
  kimi:       { bg: "#eceefa", c: "#a8b0e6", shape: `<path d="M18 40 a10 10 0 0 1 4 -19 a13 13 0 0 1 24 -2 a10 10 0 0 1 2 20 z"/>`, cy: 31 },
  qwen:       { bg: "#e9f5e3", c: "#8fcf78", shape: `<rect x="12" y="20" width="40" height="26" rx="13"/>` },
  perplexity: { bg: "#f6ecf6", c: "#d295cf", shape: `<path d="M32 12 l20 20 l-20 20 l-20 -20 z" stroke="#d295cf" stroke-width="6" stroke-linejoin="round"/>` },
  app:        { bg: "#efefec", c: "#b9bcc2", shape: `<rect x="16" y="18" width="32" height="30" rx="9"/><rect x="24" y="10" width="4" height="10" rx="2"/><rect x="36" y="10" width="4" height="10" rx="2"/>`, cy: 33 },
  custom:     { bg: "#f2ecf8", c: "#bfa3df", shape: `<path d="M32 12 l6 9 l10 -2 l-2 10 l9 6 l-9 6 l2 10 l-10 -2 l-6 9 l-6 -9 l-10 2 l2 -10 l-9 -6 l9 -6 l-2 -10 l10 2 z"/>` },
};


// Bangi: Hanbang's own mascot (an original little mushroom). Used for the app icon and the "app" avatar.
const BANGI_BODY = `<rect x="41" y="62" width="38" height="44" rx="15" fill="#FCE4C8"/><path d="M48 70v20M60 71v24M72 70v20" stroke="#E8C79F" stroke-width="2.5" stroke-linecap="round"/><path d="M14 62C14 34 35 16 60 16s46 18 46 46c0 6-5 9-11 9H25c-6 0-11-3-11-9z" fill="#FF9E7A"/><ellipse cx="38" cy="32" rx="10" ry="6" fill="#fff" opacity=".5" transform="rotate(-30 38 32)"/><circle cx="46" cy="47" r="5.5" fill="#17151c"/><circle cx="74" cy="47" r="5.5" fill="#17151c"/><circle cx="47.8" cy="45" r="1.8" fill="#fff"/><circle cx="75.8" cy="45" r="1.8" fill="#fff"/><ellipse cx="34" cy="57" rx="6.5" ry="3.6" fill="#FF6F8B" opacity=".55"/><ellipse cx="86" cy="57" rx="6.5" ry="3.6" fill="#FF6F8B" opacity=".55"/><path d="M54 58q6 5.5 12 0" stroke="#17151c" stroke-width="3" fill="none" stroke-linecap="round"/>`;
const sparkles = (a, b) => `<path d="M94 2l2.8 8.2L105 13l-8.2 2.8L94 24l-2.8-8.2L83 13l8.2-2.8z" fill="${a}"/>` +
  `<path d="M110 26l1.4 4.1 4.1 1.4-4.1 1.4-1.4 4.1-1.4-4.1-4.1-1.4 4.1-1.4z" fill="${b}"/>`;
// Home-screen icon: plain white square (iPhone turns a see-through background black, so it cannot be empty).
// Bangi alone, see-through: bangiSvg().
export function bangiIconSvg(size = 512) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="${size}" height="${size}"><rect width="120" height="120" fill="#ffffff"/>` +
    `<g transform="translate(13 15) scale(.78)">${BANGI_BODY}${sparkles("#5b3fd6", "#8f7ae8")}</g></svg>`;
}
export function bangiSvg(size = 120) { return bangiAvatar(size); }
function bangiAvatar(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="${size}" height="${size}" role="img" aria-label="Hanbang">` +
    `<g transform="translate(9 9) scale(.85)">${BANGI_BODY}${sparkles("#5b3fd6", "#8f7ae8")}</g></svg>`;
}

export function avatarSvg(id, size = 64) {
  if (id === "app") return bangiAvatar(size);
  const b = BUDDY[id] || (String(id).startsWith("custom") ? BUDDY.custom : BUDDY.app);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}"><rect width="64" height="64" rx="16" fill="${b.bg}"/>` +
    `<g fill="${b.c}">${b.shape}</g>${face(32, b.cy || 31, "#3a3540")}</svg>`;
}

// Kept for compatibility: no persona is added to prompts.
export function personaLine() { return ""; }
