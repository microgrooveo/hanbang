# Changelog

## 0.5.0 — beta-test fixes
- **AIs no longer answer normal chat.** Before: "Hi everyone!" called every AI (paid), "My friend Claude…" called Claude. Now an AI answers only when the message starts with its name ("claude, …", "hey gpt …", "Claude and Gemini, …"), with `@name`, or when you reply to its message. Names that are everyday words (Gemini, Solar, Mistral, Grok, Kimi, Perplexity) need a comma: "gemini, …". "Everyone" works only at the start ("everyone, …", "@all").
- **"Everyone" rounds no longer get cut off.** Each AI now runs in its own short Worker invocation (free plan allows 30 s of work after a response and 50 outside requests per invocation). Each AI call times out at 25 s with a clear message.
- Reply to an AI's message to ask it a follow-up.
- "typing…" shows while an AI is thinking.
- AI answers keep their formatting (bold, code, links) in Telegram, with a plain-text fallback.
- `/feedback` command, GitHub issue templates, FEEDBACK.md.
- English is the default unless the user's Telegram is Korean.
- Setup page: intro only on the first step, cost notice folds away once an AI is added, English header.
- Installer: first deploy without the self-binding (a Worker can't bind to itself before it exists); admin key sent as a header, not in the URL.

## 0.4.0
Setup wizard, AI catalog (10 + 2 custom), encrypted keys in D1, characters, cost notices.
