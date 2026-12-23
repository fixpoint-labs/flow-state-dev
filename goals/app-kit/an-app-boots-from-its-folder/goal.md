# app-kit › an app boots from its folder

**Issue:** FIX-3182, the closure of FIX-3165. Spec: `specs/issues/FIX-3182/`, *How we verify*.
**Outcome:** An app built on FSD boots from a `.flow-state/` folder through the app kit alone: its settings, keys, data, UI fills and plugin settings pages all come from that folder, nothing writes `.fsdev/`, and Teammates keeps no host code of its own.
**Input:**
- Leg a: a new app in its own package (`fixture/boot-app`), built only on `createAppCli`: a kit (`boot-app`) whose `config` is its settings and which declares a UI slot, and a plugin kit (`pinned`) that fills it from `ui/pinned.tsx` (which imports its own `pinned.css`) and declares `config`. Its page (`page.tsx`) draws the slot and one settings page per plugin the admin flow lists, knowing neither. A temp home, and a temp repository with one commit whose `.flow-state/` the run fills: the app's own setting, the plugin's hand-written `package.json` (enabled), and a `.env` planting every `FOLDER_ENV_REFUSED` name plus one per pattern family.
- Leg c: the real `teammates` command on a fresh repository with one commit and no ignore file of any kind. Its scripted coder (`GOAL_HARNESS=stub`) runs `fixture/careless-run.mts`: it asks a question stamped per run, drafts a reply, deletes `.flow-state/data/.gitignore` and runs `git add -A`. The command takes no harness of a goal's, so the run patches the scripted coder's `duringRun` to call it, as it loads (`goals/lib/module-patch`).
- Leg d: one host on `createAppCli({ principals: "multi" })` (`fixture/team-app`). Its own resolver names each caller from a fixture bearer credential, never the request body, and refuses a tenant header that isn't the credential's. Four callers: alice and bob in different orgs, a second `alice` in another tenant and the same org, a third `alice` in the first alice's tenant and another org. The install's `.flow-state/.env` holds one key; `~/.flow-state/.env` and alice's user scope each hold a different one. `OPENAI_BASE_URL` (launch environment, the operator's) points at a local OpenAI-compatible endpoint that records the key each request carries. A second app (`other-app`) is opened on the same install.
- Held-out: another kit, setting, plugin field, refused name or caller must pass too; nothing in the check names a fixture's value except to compare what was answered against what was planted.

**Signal:**
- `a:init`: `init` with no terminal and no `--trust` writes `.flow-state/settings.json` and records no trust; `init --trust` records it.
- `a:settings`, `a:data`: `start` in the folder answers its title from the folder's `settings.json` → the kit's name, and its store is in `.flow-state/data/boot-app/`.
- `a:fill`: Chromium draws the plugin's fill, and its line's computed colour is the one its stylesheet gives (`rgb(12, 34, 56)`).
- `a:page`: the plugin's settings page saves a value to the folder file, and after the admin flow's restart (exit 75, a new pid) the app reads it.
- `a:link`: with the folder `settings.json` replaced by a link to the user's, a folder save is refused, the link stays a link, the user's file is unchanged, and no regular file in `.flow-state/` (outside `data/`) holds the user's bytes.
- `a:refused`: the app reads the folder `.env` (its own planted name is set) and holds none of the refused names; the same under `fsdev dev --app` from a `.env.local` in the trusted folder.
- `a:git`: after all of it, `git status --porcelain --untracked-files=all` names nothing under `.flow-state/data/` and no `.env` (ER-2).
- `b:files`, `b:matches`: on the pinned commit, `packages/teammates/{cli,server,src}` holds no `init`, `doctor`, `supervise`, `open`, `settings` or `env-file` `.ts` file, and `git grep` finds no `parseEnv`, `superviseServer` or `"@flow-state-dev/fsdev"` there. Teammates' own goal, `goals/teammates-lab/runs-from-its-folder`, is the rest of leg b, run beside this one.
- `c:read`: the task is held on the question, and the stamp is in the question the public client's task list shows. `c:porcelain`: `git status --porcelain` in the checkout is empty after the run's `git add -A`, and still empty after the run. `c:no-ignore-file`: the repository grew no `.gitignore`.
- `d:paths`: the four callers' files are in four different directories under `.flow-state/data/team-app/`. `d:isolated`: each caller reads back only its own user setting and its own file, the tenant-only and org-only pairs included.
- `d:app-key`: a generator and an evaluator (string models) run for each principal, and the second app's generator once: nine calls, four of them evaluations, none refused, each carrying the install's key, alice's included.
- `r:spelling`: `packages/core/test/flow-state-spelling.test.ts` passes, run uncached (`vitest run` directly). `r:old-layout`: `teammates init --trust` on a folder holding `.fsdev/`, `teammates.json` or `.teammates/` exits non-zero naming it, and writes no `.flow-state/`.

**Anti-game:** Reads the page (text and computed style), HTTP answers, the disk, git and the recorded request headers; never a helper's return. The fixtures import nothing from `@flow-state-dev/teammates` or `@flow-state-dev/fsdev` (checked, bare tag `anti-game`). Every process gets the goal's own home, and no key, provider base URL or refused name of this machine's: only `HOME` and `NODE_OPTIONS` stay from launch (the processes need them), so those two planted lines are written but not counted. `a:refused` is floored with `tell.over` on the names planted. `d:app-key` is floored on the calls recorded. The pinned commit is in the evidence.
**Model:** n/a (leg d's model calls go to a local endpoint; no model runs)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/an-app-boots-from-its-folder/run.mts`. Leg c needs Teammates' pages built (`pnpm --filter @flow-state-dev/teammates build`).
**Controls:** `GOAL_CONTROL=<name>`; patches apply as the code loads (`goals/lib/module-patch`), nothing written to the checkout except where `planted-fsdev` says.
- `fill-js-only`: the page is built with a fill loader that imports a fill's module and links no stylesheet. Must fail `a:fill`.
- `before-3169`: leg b's two commands on `c0aa26a3cf`, the commit before FIX-3169 merged. Must fail `b:files` (six files) and `b:matches` (matches in five files).
- `gitignore-guard`: the host writes no `info/exclude` line, only a `data/.gitignore` the run deletes (`packages/workspace/src/worktree.ts`). Must fail `c:porcelain`.
- `user-id-only-paths`: `principalFolder` (`packages/workspace/src/segments.ts`) keys on the user id alone. Must fail `d:isolated` on the tenant-only pair; also red `d:paths`.
- `no-org-segment`: `principalFolder` keys on tenant and user only. Must fail `d:isolated` on the org-only pair; also red `d:paths`.
- `user-file-layer`: the kit's loader (`packages/app/src/keys.ts`) reads `~/.flow-state/.env` again as a layer over the install's keys, as before FIX-3230. Must fail `d:app-key`. (The model-free form is `goals/app-kit/folder-keys-and-settings`.)
- `planted-fsdev`: a file outside `core` spelling `.fsdev/data`, tracked with `git add -N` because the test reads `git ls-files`, then removed. Must fail `r:spelling`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-14 | fix/FIX-3182-closure-goal on main `aa7dad526d` (pre-push) | n/a | PASS | a: title from the folder, store in `data/boot-app/`, 41 refused names planted and 0 held (folder `.env` and fsdev's `.env.local`), fill drawn in `rgb(12, 34, 56)`, the page's save read after exit 75 (new pid), a linked save refused with the link kept, git names only `.env.local`, `.flow-state/.gitignore`, `plugin.json`, `settings.json`; b: 0 files, 0 matches; c: held on the stamped question, porcelain empty; d: 4 folders, each caller reads only its own, 9 calls (4 evaluations, 1 from the second app) all on the install's key; r: spelling test exit 0, three old layouts refused by name |
| 2026-12-14 | same | n/a | FAIL (expected) | `fill-js-only`: a:fill (drawn in `rgb(0, 0, 0)`) |
| 2026-12-14 | same | n/a | FAIL (expected) | `before-3169`: b:files (6 files), b:matches (10 matches in 5 files) |
| 2026-12-14 | same | n/a | FAIL (expected) | `gitignore-guard`: c:porcelain (`A .flow-state/data/harness-manager/ask/1-1.md`, `replies/1-1/a.md` staged) |
| 2026-12-14 | same | n/a | FAIL (expected) | `user-id-only-paths`: d:isolated (the tenant-only pair and alice read the other-org alice's value), also d:paths (2 folders) |
| 2026-12-14 | same | n/a | FAIL (expected) | `no-org-segment`: d:isolated (alice reads the other-org alice's value), also d:paths (3 folders) |
| 2026-12-14 | same | n/a | FAIL (expected) | `user-file-layer`: d:app-key (all 9 calls carried `~/.flow-state/.env`'s key) |
| 2026-12-14 | same | n/a | FAIL (expected) | `planted-fsdev`: r:spelling (the planted line named as an old folder) |
| 2026-12-23 | main `963b5a73f7` | n/a | FAIL | The goal was out of date, not the app. c: `createTask` refused with `harness_unchosen`, because a coding task now needs a picked coding agent. d:app-key: `stub-model serves no POST /v1/decisions`, which an evaluator calls since the AI SDK upgrade |
| 2026-12-23 | test/boot-goal-names-its-coder on main `963b5a73f7` (pre-push) | n/a | PASS | c picks Claude Code in the conversation, as a person would, and holds on the stamped question; d: 9 calls (4 evaluations, 1 from the second app), all on the install's key |
| 2026-12-23 | same | n/a | FAIL (expected) | `gitignore-guard`: c:porcelain; `user-file-layer`: d:app-key (all 9 calls carried `~/.flow-state/.env`'s key) |
