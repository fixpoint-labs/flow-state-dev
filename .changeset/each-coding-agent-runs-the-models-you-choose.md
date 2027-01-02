---
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workstation": minor
---

Choose the model each coding agent runs (FIX-3520). Settings → Coding → Models has a default for Claude Code, Codex and Cursor, and one each for simple and for complex tasks, picked from the models that agent lists on your machine; the settings file holds them as `workstation.codingModels`. A teammate files a task as `complexity: "simple"` or `"complex"` when it clearly is one. A model the task names still wins, a choice left out runs the default, a chosen model its agent no longer lists gives way to your default and then to the agent's own, and a follow-up keeps its session's model. In an app of your own, set `harnesses({ models: { codex: { default, simple, complex } } })`, and read what each harness offers with `useView(harnessModelsViewRef())`. What a coding task takes changed, so one filed before the update that hasn't started is refused by name: file it again.
