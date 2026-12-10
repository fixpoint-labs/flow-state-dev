---
"@flow-state-dev/workforce": minor
"@flow-state-dev/ui": patch
---

A chain of worker messages is checked for loops instead of stopping at 6 (FIX-3159).

- **The loop check.** Each time a chain of worker messages with no user in between fills a window of 6, the next `sendMessage` call (plain or `wait: true`) first asks a cheap model whether those 6 messages make progress: new information, a decision, a question or a result. Progress, and the workers go on. No progress, and the chain pauses: that send and every later one in the chain is refused `paused: …` until the user writes. A check that fails or answers nothing usable lets the send go. Each verdict and its one-line reason is kept on the chain's record and logged as `[workforce] loop check`. A `publish` never runs the check, but a chain it paused refuses it too.
- **`messages.check: { model }`** on `hireWorkforce` and the workforce kit: the model the check runs on. Omitted, `intent/utility`.
- **`messages.budget` defaults to 60**, up from 6. It stays the hard backstop: a chain stops there whatever the check says.
- **A paused send's line** (`workforce:sent`) carries `paused: "no_progress" | "limit"` beside `refused`, and the refusal the model reads tells it the user sees a notice and not to repeat it. The registry's `SentLine` draws such a send as one muted row, *Paused: agents were going in circles, so reply to continue* (or *…reached their message limit…*), with the blocked message behind the fold and no reason text.

Docs: the worker messaging reference ("budget" and "When a message is refused") gains the loop check, `messages.check`, the new budget default and the `paused` code; the workforce README's `messages` options gain `check`.
