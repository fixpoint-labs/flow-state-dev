---
"@flow-state-dev/teammates": patch
---

With `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` set, a Teammates model written `anthropic/…` or `openai/…` runs on that key (FIX-3427). Installed with pnpm, or started with `pnpm teammates start` in a checkout, it could run through the Vercel AI Gateway or OpenRouter instead, on that account's budget, while Settings said it was on your key. Anthropic models can be written with either spelling, `claude-sonnet-5.6` or `claude-sonnet-5-6`.
