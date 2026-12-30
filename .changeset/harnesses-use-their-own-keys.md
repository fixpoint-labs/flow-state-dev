---
"@flow-state-dev/claude-code": minor
"@flow-state-dev/codex": minor
"@flow-state-dev/cursor": minor
"@flow-state-dev/core": minor
---

A coding agent never runs on a key you keep for direct model calls (FIX-3430). Claude Code, Codex and Cursor each run on their own sign-in or their own key, and the direct keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY`, `AI_GATEWAY_API_KEY` and the other providers') are left out of the process they start in, also when your `env` names one.

**If Claude Code ran on `ANTHROPIC_API_KEY`, act once:** sign in with `claude`, or set the new `CLAUDE_CODE_API_KEY`. A key set there is used ahead of a sign-in. `FSD_CLAUDE_CODE_AUTH` is gone, and a server that still sets it is told to remove it.

Removed from `@flow-state-dev/claude-code`: the `defaultAuth` option and the exports that read `FSD_CLAUDE_CODE_AUTH`. Added to `@flow-state-dev/core/harness`: `DIRECT_API_KEY_NAMES` and `withoutDirectApiKeys`, and `parseHarnessPass` also returns the direct keys it was given, in `direct`.

A `cursorAgent` given no `env` runs inside your server's own process, so nothing can be left out there: set `env`.

Docs: Claude Code harness page (Sign-in: `CLAUDE_CODE_API_KEY`, no `defaultAuth` or `FSD_CLAUDE_CODE_AUTH`); environment reference (add `CLAUDE_CODE_API_KEY`, remove `FSD_CLAUDE_CODE_AUTH`); harness runs reference (which keys a run gets).
