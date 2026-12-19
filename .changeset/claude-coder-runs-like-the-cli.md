---
"@flow-state-dev/claude-code": minor
"@flow-state-dev/core": minor
"@flow-state-dev/teammates": minor
---

Teammates' Claude Code coder runs like Claude Code in the terminal: high effort, the keys the operator names, and a feed line that says what the run loaded (FIX-3322).

- **`effort` on `claudeCodeHarness` and `claudeCodeAgent`.** How hard a run thinks (`low`, `medium`, `high`, `xhigh`, `max`). On the harness it is the default: a model selection's own effort wins (`{ id, params: { effort: "max" } }`). Unset, Claude Code's own default applies, so other hosts see no change.
- **Effort variants in Claude Code's model list.** `listClaudeCodeModels` lists each model's effort levels, as the SDK reports them, as `variants` (`{ params: { effort } }`). A coding task can name an effort the model offers. A model that reports no levels has no variants, so a task that names an effort for it is refused and runs the default model.
- **`claude-code-loaded`, one line per run.** `claudeCodeAgent` writes one keyed `data` item: the model and skills the run reported, the `CLAUDE.md` files it loaded, and its effort (marked as asked until the run's first tool reports it). Read it with `readClaudeCodeLoaded`, exported from the package root and from the new `@flow-state-dev/claude-code/browser` entry, which is safe to bundle for a browser.
- **`parseHarnessPass` in `@flow-state-dev/core/harness`.** It reads a list of variable names from a host setting (a comma list or an array) and returns the names and the entries that are not variable names. A host can then refuse the bad entries by its own setting's name.
- **Teammates: `teammates.pass` / `TEAMMATES_PASS`.** These name the server's keys that every coding run gets (Claude Code, Codex and Cursor), such as `LINEAR_API_KEY`. Only a trusted folder can set it. A name that is not a variable name is refused at start. A key that is not named reaches no coder. Codex runs `contained`, so it can read a named key but cannot reach a service other than GitHub.
- **Teammates: Claude Code runs at high effort** unless the task's model names another effort. A task's feed shows the run's `claude-code-loaded` line at the top, and a skill step reads `Used skill <name>`.

Docs: the Claude Code harness page (`apps/docs/docs/catalog/harnesses/claude-code.md`, *As a harness*: the `effort` option and a model's effort; *What it emits while it works*: the first line and skill steps), the Teammates starter page (`apps/docs/docs/catalog/starters/teammates.md`, a section beside *Give the agents a GitHub account*: passing keys to coding runs), and the `claude-code` README's options.
