# Release notes

An example kit. It adds four things to your team:

- **A worker, Release notes**, in `workforce/teams/teammates/workers/release-notes/WORKER.md`. Ask it
  for the notes for a release and give it the changes, or ask it to read them from the working
  folder.
- **A tool, `group-changes`**, in `workforce/blocks/group-changes.ts`. It sorts a list of changes into
  *Added*, *Changed* and *Fixed* by the word each starts with, and returns the notes as Markdown.
  Release notes is granted it by the `tools:` line in its `WORKER.md`.
- **A house style**, in `kit.ts`: a capability every teammate uses, so anyone on the team who writes
  release notes writes them the same way.
- **A Release notes page**, in `components.tsx`, listed in the sidebar under Pages. Paste a release's
  changes and it drafts the notes, through the `release-notes-drafts` flow `kit.ts` serves.

Copy this folder into your app folder's `kits/` and restart Teammates to run it. To send it to a
friend, run `teammates kit pack release-notes` there; they install the file with `teammates kit add`.
