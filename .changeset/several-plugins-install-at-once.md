---
"@flow-state-dev/workstation": minor
"@flow-state-dev/app": minor
---

Install several plugins before one restart. *Install plugin* takes more than one `.fsd-plugin` file at a time, and what you pick waits with your other plugin changes, so you can add more or take one out first. Each plugin's files, libraries and keys are shown, one *Approve and restart* installs them all, and a file that can't be read is named while the others stay. In `@flow-state-dev/app/react`, `usePluginChanges().stagedInstall` takes the file or git address to stage, and a batch passed to `approve` can hold several of those installs. (FIX-3522)

Docs: `packages/workstation/README.md` (installing several plugins at once), `apps/docs/docs/reference/plugins.md` (`stagedInstall(from)`).
