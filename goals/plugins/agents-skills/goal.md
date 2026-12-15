# plugins › agents-skills and claude-skills reach every worker, as enabled

**Issue:** FIX-3174
**Outcome:** A repo's `.agents/` skills and `AGENTS.md`, and its `.claude/` skills, reach every worker with no copy, and only as they were when the operator last enabled them.
**Input:** The bundled `agents-skills` and `claude-skills` plugins (`packages/workforce/plugins/`), packed and added with the fixture app's own command (`fixture/app.mts`, `createAppCli` with nothing of its own). Each working root is made with `init --trust` and holds an `.agents` skill, a `.claude` skill, `AGENTS.md`, a worker in its `.flow-state/workforce/`, and what no plugin may read: a fake key in `.claude/settings.local.json`, `.claude/settings.json`, `.mcp.json`, a subagent in `.claude/agents/` and a command in `.claude/commands/` (each holding the key). `$HOME/.flow-state/workforce/` holds a worker of the person's own; the fixture `helper` plugin hires a third. The fixture host (`fixture/host.mts`) is the workforce kit over `resolveScopes`, the trust record, the enables `add` wrote and `checkPlugin`. Held out: two skill sets, each must pass.
**Signal:** Read through `fsdev run probe roster`, stdin and stdout not a terminal: each served worker's skills, the references the installation serves, the exit code and stderr.
- `a:fills`: after `add` with a yes on a terminal (`script`), `desk` (the folder's), `mine` (the user scope's) and `helper` (another plugin's) each hold the `.agents` skill and the `.claude` skill; the `agents` reference serves `AGENTS.md`.
- `b:changed`: one changed byte in the `.agents` skill: no worker holds it, `agents` is not served, `claude-skills` still fills, and stderr names `agents-skills` "not enabled … its files changed since it was added". Then `add` with no terminal adds nothing, and `init --trust` changes nothing: both re-checked the same way.
- `b:confirm`: `add` with a yes again shows the changed file, and the skill is back with the changed text.
- `c:untrusted`: the same repo copied where nobody trusted it fills nothing from either plugin, and stderr lists it not trusted.
- `d:secret`: the fake key is in none of the outputs read (every served value, every stderr, everything `add`, `pack` and `init` printed).
- `e:link`: with `.claude/skills` a link to `.agents/skills`, `add claude-skills` fails naming the link; `agents-skills` alone fills every worker.
- `f:dup`: one skill name in both real folders, or in `.agents/skills/` and the folder's org skills, fails the start, naming both copies.
- `g:named-secret`: a third-party plugin whose `workingRoot` names `.claude/settings.local.json` is refused by `add`, naming the path; placed by hand with an enable written for it, the gate lists it "not enabled", naming the path, and nothing of it is served.
**Anti-game:** Assert on the served workers and references, the exit code and stderr, never on the walk's or `add`'s return and never on a mocked file system. Every graded list is floored with `tell.over`.
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/plugins/agents-skills/run.mts`
**Controls:** each patches the code as the app loads it (`goals/lib/module-patch`), so nothing is written to the checkout.
- `GOAL_CONTROL=plugin-folder-hash`: the enable hash is the plugin folder's only. Must fail `b:changed`.
- `GOAL_CONTROL=same-root-skills`: no library skills; a worker gets skills from its own root only. Must fail `a:fills`.
- `GOAL_CONTROL=no-allow-list`: `workingRoot` may name any path. Must fail `g:named-secret`.
- Today's `main` fails `a:fills`: its `plugin.json` schema refuses `workingRoot` by name, so neither plugin packs or adds (read off `main`'s `manifest.ts`, not run).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-15 | impl/FIX-3174 (pre-push) | n/a | FAIL | Every start with `agents-skills` enabled stops: the references reader refuses `AGENTS.md` with no frontmatter ("a resource file needs at least a `description`"). So `a:fills`, `b:confirm`, `e:link` and `f:dup` fail at start; `b:changed`, `c:untrusted`, `d:secret` (key in none of 42 outputs) and `g:named-secret` (add and gate, naming the path) hold. A spec blind spot, reported, not decided here |
| 2026-12-15 | same, diagnostic: the fixture's `AGENTS.md` given frontmatter (not committed) | n/a | PASS | Every leg. a:fills both sets: desk, mine and helper each hold both skills; `agents` served. b:changed three times "its files changed since it was added"; b:confirm serves "Do release-notes!". c:untrusted roster `["mine"]`. e:link "Symlinked path \".claude/skills\" — refused for safety", agents-skills alone fills all three. f:dup names both copies in both cases. g:named-secret refused by add and gate. d:secret: the key in none of 46 outputs |
| 2026-12-15 | same diagnostic | n/a | FAIL (expected) | `plugin-folder-hash`: b:changed only, the changed skill reached desk, mine and helper. `same-root-skills`: a:fills, every worker holds `[]` (and b, e, f, which need a skill to reach anyone). `no-allow-list`: g:named-secret only, `add` enabled it |
| 2026-12-15 | impl/FIX-3174 (a reference with no frontmatter read under "The <name> reference"; fixture `AGENTS.md` with none) | n/a | **PASS** | Every leg, both skill sets. a:fills: desk, mine and helper each hold both skills; `agents` serves "Ship small. Review every change." b:changed three times "its files changed since it was added"; b:confirm serves "Do release-notes!". c:untrusted roster `["mine"]`. e:link names `.claude/skills`, agents-skills alone fills all three. f:dup names both copies in both cases. g:named-secret refused by add and gate. d:secret: the key in none of 46 outputs |
| 2026-12-15 | same | n/a | FAIL (expected) | `plugin-folder-hash`: b:changed only. `same-root-skills`: a:fills (and b, e, f). `no-allow-list`: g:named-secret (`add` enabled it, the settings file served as reference `key`) and d:secret (the key reached 2 outputs) |
