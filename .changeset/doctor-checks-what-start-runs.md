---
"@flow-state-dev/teammates": patch
---

`teammates doctor` checks each coding agent with the keys `teammates.pass` (or `TEAMMATES_PASS`) names, as `teammates start` runs them (FIX-3400). Claude Code reached through a gateway, with `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_BASE_URL` set where Teammates starts and named there, now reads as ready instead of having no credential. The **Team name** setting now says where the name shows: on the sign-in page.
