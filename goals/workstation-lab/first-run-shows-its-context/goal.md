# workstation-lab › its first run shows what it works on

**Issue:** FIX-2403 (epic FIX-2369), leg b

**Outcome:** A person opening the Workstation lab sees, in the conversation header's details, the folder the lab
works in and the model the teammates answer on, as the lab was started. Chips say which coding harnesses can run on this machine, and what to run for one that
can't; after the person does it and presses Re-check, the chip turns ready. An empty
conversation offers lines to start with; a click puts one in the composer and sends nothing.

**Input:** `fixtures/input.json`: the lead worker's name and the remedy the Codex chip names. The run picks
the working folder's name and the model (`openai/goal-model-<n>`) at random, so no lab file holds
them.

**Signal:** one browser on `fsdev dev --app <pages>`, a fresh store, a fresh git checkout as the
working folder, the pages built from a scratch copy of the lab's source. Cursor is ready on a
`CURSOR_API_KEY`; Codex is not (no `CODEX_API_KEY`, `CODEX_HOME` an empty folder).

- **strip**: with the header's details open, the Working context region shows the folder and model the run set.
- **codex-chip**: the Codex chip reads not ready and names `codex login`. The run then logs Codex
  in through the SDK's own program into that `CODEX_HOME` and presses Re-check; the chip reads
  ready within 30s.
- **starter**: clicking the first starter line in Lead's empty conversation puts it in
  the composer, and Lead's session gets no request within 3s.

**Anti-game:** the folder and model are random per run, so a strip that doesn't read the lab
can't show them. The Codex sign-in really changes between the two reads, through Codex's own
program, so chips that don't read the machine can't pass **codex-chip**. **starter** counts
requests on the server, read through the public client, not the page.

**Model:** n/a. No turn runs.

**Shared:** the lab's boot is `goals/workstation-lab/lab.mts`.

**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/first-run-shows-its-context/run.mts`

**Controls:**
- `GOAL_CONTROL=fixed-chips`: the pages' adapter answers the chips from a constant list where
  every harness is ready. Must FAIL **codex-chip**.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-04 | e2307a57 + this change, pre-commit | none | PASS | strip showed `folder …/site-1389`, `model openai/goal-model-3289`, `default harness Claude Code`; Codex chip `✗Codex: Run \`codex login\`, or set CODEX_API_KEY`, then ✓ after login and Re-check; "What can the team do for me?" in the composer, nothing sent |
| 2026-11-04 | same | none | control `fixed-chips`: FAIL **codex-chip** as required | The Codex chip read `✓codex` before any login |
| 2026-11-17 | FIX-2629 closure branch | n/a | PASS | The scratch copy's Vite config reads the checkout's build-inputs plugin (FIX-2643 moved it two folders up), and the lead is Chief of Staff |
| 2026-12-23 | 1c5ea52281 (PR 6817) + this change | n/a | PASS | With the header's details open: the folder and the random model; Codex not ready, then ready after the login and Re-check; the starter line in the composer, nothing sent. Red before: the strip and the chips moved into the details |
