# POC: plugin buttons under a reply

Throwaway evidence for [the spec](../../SPEC.md), not production code.

**Question:** can a plugin's component sit beside Copy under each reply, know which reply it is
on, change its label from the plugin's own data, and still find that reply after a restart?

**Run**, from the repo root after `pnpm install`. It takes about a minute and calls no model:

```bash
git apply specs/issues/FIX-3365/poc/reply-buttons/slot.patch
PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx specs/issues/FIX-3365/poc/reply-buttons/run.mts
git checkout packages/teammates && rm packages/teammates/src/components/ReplyButtons.tsx
```

`slot.patch` adds the slot to Teammates. `lab.config.mts` is Teammates' own host with a small
threads plugin and a scripted model that writes slowly. `run.mts` reads what Chromium draws.

**Result, 2026-12-22, on `2cc7be3f0`:**

| Step | Buttons under the three replies |
|---|---|
| While the first reply is written | Copy |
| All three finished | Copy, Start thread · on each |
| Start thread clicked on the second | the sheet opens with the second reply's text; only that button reads Open thread |
| Page reloaded | the same |
| Server restarted | the same, and the reply's id is the same |
| Plugin removed | Copy · on each |

**What it also showed:** Copy and the plugin's button sit a pixel or two apart in height. The
build needs one row that holds both.

**Not tested:** a fill that throws, two plugins at once, a reply split by tool calls.
