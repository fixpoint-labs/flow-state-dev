---
"@flow-state-dev/workstation": patch
"@flow-state-dev/react": patch
"@flow-state-dev/projects": patch
"@flow-state-dev/workspace": patch
---

Shift Manager and the Claude Code-style starter are gone; Workstation is the app a Workforce team is worked through (FIX-3457). `@flow-state-dev/shift-manager` gets no further releases, and the versions already published keep working against the packages they were released with. `labs/claude-code-style` is no longer in the repository; a fork made from it keeps its own copy.

- `deriveSuspensions` leaves `@flow-state-dev/react/internal`, which only Shift Manager read it from. `useSuspensions` is unchanged.
- Unchanged, and now named in their READMEs because no app here shows them: `projectSourceMixin` (with `ProjectSourceMixinOptions`), which gives a worker read-only tools over its session's project; `CreateProjectOutput` and `createProjectOutputSchema`, what the projects flow's `createProject` action answers; and `listedRepository`, which maps a repository address to the local path a workspace host lists.

Docs: remove the Shift Manager and Claude Code-style starter pages, with redirects to the Workstation starter page; take both out of the starters list, Run a starter, the glossary (its Shift Manager section, its layer figure and the Shift Coordinator entry) and the pages that link them (Projects, Error reporter, Messaging, the Workforce and CLI references, the catalog index), and the generated API reference entry; `packages/projects/README.md` and `packages/workspace/README.md` name the exports above.
