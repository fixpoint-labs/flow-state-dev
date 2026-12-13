---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/orchestration": minor
---

Workforce reads its folder from every folder an app names, and no kit owns a folder (FIX-3172).

- **`directory` is gone, with no alias.** `defineKit` no longer takes `directory`, a kit's install is no longer handed `folder`, and `KitFolder` is removed. `workforce({ directory })` is a type error, and at runtime it is refused as unknown config. An app names its folders once instead: `createFlowState({ kits: [workforce()], folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot } })`, where `appRoot` is the folder that holds `workforce/`. With no `folders`, the kit reads no files.
- **Many folders, one roster.** The workforce kit reads `workforce/` in every scope: the user's `~/.flow-state/`, the repo's `.flow-state/`, each enabled plugin, and the app's own folder. On one worker id the later scope wins (the repo over the user). A worker's skills and packages come from the folder its `WORKER.md` is in.
- **A stray file no longer stops the app.** The claim pass that refused every unread file in a kit's folder is removed. A file under `workforce/` that no convention reads is now a line in the install report (stderr, and `getRuntime().installReport`), grouped by folder, and the app starts. Before, it stopped the app. A file that fails to load still stops it, named. A file in a worker's folder with no `WORKER.md` beside it stops it too.
- **`createFlowState({ root })` is refused by name.** It only told a kit's own folder where to resolve, and no kit owns a folder now. Passing it throws, naming `folders`. Delete the line; a folder kits read goes in `folders.scopes`.
- **One scope of each kind.** `folders.scopes` holding two scopes of one kind (two `folder` scopes) is refused at start, naming both paths.
- **An app's own folder is read only where a slot reaches** (`workforce/`, for Workforce). The rest of the app is never walked. A `.flow-state/` folder and its plugins are read whole.
- **New slots on the workforce kit**, one per convention: `workers`, `teams`, `skills`, `packages`, `resources`, `references`, and `code`. Each is filled from files and can be filled from code. When the app hands the kit its `generated` module, a code file `fsdev gen` registers that the module doesn't hold stops the app, saying "run `fsdev gen`".
- **`@flow-state-dev/workforce/loader`** now exports `workforceFileSlots`, `assembleRoster` and `readWorkforceRoster(folders)`, which reads the roster with nothing hired. These replace `readWorkforceFolder`.
- **A reference is served from the text read at start.** `ResourceDoc.filePath` becomes `text`, and an edit to a `references/` file reaches the app on its next start, not on the next request.
- **`readSkillsDirectory` and `importSkillsDirectory` are removed from `@flow-state-dev/orchestration`.** They are replaced by `skillsFromFiles(files)`, which builds skills from files and reads no disk. To load a skills folder, list it with `listFiles` from `@flow-state-dev/engine/folder`, then pass the files to `skillsFromFiles`.

Docs: the Workforce folder reference and the kits pages lose `directory`, and show `folders`. The stray-file rule changes from "stops the app" to "a report line". The skills guide swaps `readSkillsDirectory` for `listFiles` + `skillsFromFiles`.
