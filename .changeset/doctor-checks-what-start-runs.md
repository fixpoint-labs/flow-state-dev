---
"@flow-state-dev/workstation": patch
---

`flow-state doctor` checks each coding agent with the keys `workstation.pass` (or `WORKSTATION_PASS`) names, as `flow-state start` runs them (FIX-3400). Claude Code reached through a gateway, with `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_BASE_URL` set where Workstation starts and named there, now reads as ready instead of having no credential. The **Team name** setting now says where the name shows: on the sign-in page.
