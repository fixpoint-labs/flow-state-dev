---
"@flow-state-dev/workstation": patch
---

With `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY` set, a Workstation model written `anthropic/…`, `openai/…` or `google/…` runs on that key (FIX-3427). Installed with pnpm, or started with `pnpm flow-state start` in a checkout, it could run through the Vercel AI Gateway or OpenRouter instead, on that account's budget, while Settings said it was on your key. Anthropic models can be written with either spelling, `claude-sonnet-5.6` or `claude-sonnet-5-6`.
