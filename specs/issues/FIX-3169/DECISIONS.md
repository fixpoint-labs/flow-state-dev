# FIX-3169 · Decisions

[Spec](SPEC.md) · **Decisions**

The app kit's contract (FIX-3165, FIX-3176, FIX-3181), FIX-3151 D1, D7 and D8, and the
agreements on the Linear issue are inputs here, not cards. One call is this issue's. Two more
would amend an approved rule, so they go back to the EM with a recommendation.

## The tree

```mermaid
flowchart TD
  I["FIX-3169"] --> D1["D1 · work in the folder opened · git init it if it is not a repository"]
  D1 -.->|"rejected · a second working folder nobody can find"| X1["a hidden workspace under data/teammates"]
  I --> OT["Open · a command setting saved in Settings"]
  OT -.->|"recommended"| OT1["the operator's save re-records trust"]
  OT -.->|"or"| OT2["it waits for teammates init"]
  I --> OK["Open · where a typed key is saved"]
  OK -.->|"recommended"| OK1["the person's ~/.flow-state/.env"]
  OK -.->|"or"| OK2["the folder's .flow-state/.env"]
```

Solid edges are what you sign. Dashed edges are what lost, or what is still open.

<a name="d1"></a>
## D1 · Teammates works in the folder it opens; a folder that isn't a git repository becomes one on first start

| | |
|---|---|
| **Instead of** | Today's fallback moved: a folder that isn't a repository gets a workspace Teammates keeps under `.flow-state/data/teammates/workspace` |
| **Because** | The issue: "Teammates works in the folder it was started in". With a hidden workspace, `~/Teammates` (the default every new install opens) holds only settings, and the team's work sits where nobody looks. One folder means what the team made is the folder you opened. `ownWorkspace` already makes a repository with one commit; this aims it at the working root |
| **Locks in** | `~/Teammates` and a server's `/data/app` are git repositories whose first commit holds `.flow-state/settings.json` and its `.gitignore` (`.env` and `data/` stay out, FIX-3165 ER-2). Teammates runs `git init` only in the folder it opened, and only when no repository holds it already; inside one, the team works in that repository |

![D1, where the team works when the folder isn't a repository: make the folder one, chosen, beside a hidden workspace under data. Decides it: where the team's work is. Price: a folder you start in gains a .git](figures/d1-working-folder.svg)

It comes down to where the work is: a hidden workspace keeps it where nobody looks.

**What would change my mind:** people starting Teammates in folders they don't want under git,
such as a home folder or Documents. Then a folder that isn't a repository gets the hidden
workspace, and the banner says so.

<a name="open-trust"></a>
## Open · A command setting saved on the Settings screen: apply it at the restart, or wait for `teammates init`?

**Returned to the EM:** option (a) amends FIX-3176's *Decided, not asked* line "Trust has one
writer, `grantTrust`, and `init` is its only caller", which rests on FIX-3165 A1 (b).

**Plain terms.** A trusted folder records a fingerprint of its command settings (`setup`,
`checks`, `harness`, `user`). When those change, Teammates stops using the new values until
someone confirms them with `teammates init`, so a pulled commit can't slip a new command in.
The Settings screen saves to the same file. Today an operator who changes `checks` there gets
it at the restart. After the move, they get the old value until they run `init` in a terminal,
and on a Docker server that means `docker exec`.

**The trade-off.**
- **(a) The operator's save counts as confirming it.** The Settings flow is operator-only and
  checks the operator's identity (FIX-3180's condition (a)), so it records the new fingerprint
  as `init` would. A change that arrives by `git pull` is still held.
- **(b) It waits for `init`.** No new writer of trust. The screen says "saved; run
  `teammates init` to apply". Server operators need a shell for every command change.

**My recommendation: (a).** The person who would confirm at `init` is the person saving. The
hold exists for changes nobody looked at, and a save on the screen is looked at.

**What would change my mind:** the Settings screen being reachable by anyone but the operator,
for example several users on one server. Then (b).

**What being wrong costs:** (a) wrongly, a stolen operator session can change a command without
a terminal, which it can already do by editing any other setting. (b) wrongly, every command
change on a server needs a shell, and people learn to run `init --trust` without reading it.

![Open, for the EM: does a command setting saved on the Settings screen apply at the restart? Recommended: the operator's save re-records trust. Or: it waits for teammates init. Decides it: who has already looked at the change. Price: a second writer of the trust record](figures/open-settings-trust.svg)

It comes down to who has looked at the change: on the screen, the operator has.

<a name="open-keys"></a>
## Open · A key typed into Teammates: saved to the person's file, or the folder's?

**Returned to the EM:** the recommendation amends FIX-3151 ER-5, "Nothing the app writes leaves
the app folder".

**Plain terms.** Teammates' first-run screen and Settings ask for a model key. Today it goes to
the app folder's `.env.local`. After the move there are two files: the person's
`~/.flow-state/.env` and the folder's `.flow-state/.env`. The person's file always wins, and
works in every folder. The folder's file only fills names the person's file doesn't set, and
can't be written until the folder is trusted.

**The trade-off.**
- **(a) The person's file.** A key typed once works in every folder, trusted or not, and never
  sits in a repository's folder. A key meant for one project only goes in that folder's `.env`
  by hand. ER-5 is reworded to "the folder and the person's `~/.flow-state/`", which the app
  kit's trust record already writes.
- **(b) The folder's file.** ER-5 stands. On a folder not yet trusted, first run can't save a
  key and says so, and a key the person already has in their own file wins over it anyway.

**My recommendation: (a).** The app kit's key order already makes the person's file the key's
home (FIX-3165 D7); saving to the folder writes a key that any other key of theirs overrides.

**What would change my mind:** teams that need a different key per project as the normal case.

**What being wrong costs:** (a) wrongly, someone with two projects on two accounts edits a file
by hand. (b) wrongly, a fresh clone's first run can't take a key until `init --trust`.

![Open, for the EM: where a key typed into Teammates is saved. Recommended: the person's ~/.flow-state/.env. Or: the folder's .flow-state/.env. Decides it: which file the app kit reads first. Price: ER-5 is reworded](figures/open-key-scope.svg)

It comes down to read order: the person's file wins, so a key saved to the folder is overridden.

<a name="out-of-scope"></a>
## Out of scope, pending the product owner

**What `serve` becomes.** Whether `fsdev serve` (the app kit's host) becomes the private app
server (app pages, the shared sign-in, restart) in place of `teammates serve`'s front door
(`packages/teammates/server/gateway.ts`) is open with the PM. This spec designs around neither
answer. `serve` keeps its gateway, sign-in, password hash and refusals; it changes only where it
reads the folder, the settings and the opt-ins, and that it fronts the app kit's `start` child
instead of Teammates' own supervisor.

## Decided, not asked

- **The `teammates` kit** is declared by whichever of FIX-3169 and FIX-3179 merges first; its
  `config` is this issue's (FIX-3165 seam): today's fields less `workdir` and `port`.
  `trustedOnly` marks `user`, `harness`, `setup` and `checks` (FIX-3176). `workdir`'s mark goes
  with the setting: the working root is where `teammates` starts, never a value a folder sets.
- **The old layout is refused by name; no dual-read, no migration** (BP-034; FIX-3151's
  2026-12-10 amendment). The convergence point is the app kit's `.fsdev` check in
  `openAppFolder`, widened to a list the app adds to and run by `init`, `start` (parent and
  child) and `doctor`. Teammates adds `teammates.json`, `.teammates/`, and `kits/` only when it
  holds a `*/kit.json` (#6284's draft): a working root is now any repository.
- **Every `TEAMMATES_*` variable is read from `launchEnv`, never `process.env`.** Start-up puts a
  trusted folder's `.env` into `process.env`, and the trust fingerprint covers the settings file
  only, so `TEAMMATES_CHECKS` there would run an unconfirmed command. `TEAMMATES_WORKDIR`,
  `TEAMMATES_APP` and `TEAMMATES_PORT` go, with their callers.
- **`serve` reads its opt-ins and `TEAMMATES_PASSWORD_HASH` from the launch environment** and
  deletes #6322's `startedWith` (FIX-3176 D2). The folder-file refusal test stays, with the file
  at `.flow-state/.env` and `~/.flow-state/.env`. The shipped `launchEnv()` is the process half;
  `--dotenv` is read beside it.
- **Docker keeps `/data/app` and `/data/sign-in.hash` and sets `HOME=/data/home`**, so trust and
  the operator's `~/.flow-state/` survive a new container. The entrypoint runs `init --trust` only
  when it makes the folder (the issue: a server trusts its folder at `init`); `install.sh` too.
- **`serve` and `hash-password` stay Teammates' commands**, routed by its entry beside
  `createAppCli` until a command mount lands. `serve` fronts the app kit's `start` on loopback:
  no second restart parent.
- **`defaultPort: 4400`** on `createAppCli`, so the address people keep still works.
- **The starter team stays the package's `workforce/` folder** (FIX-3173 left it here).
- **Settings moves onto FIX-3180's flow, and `teammates-admin`, `recover.ts` and the keys adapter
  go, only once that flow is on `main` meeting FIX-3151's (a)–(d).** FIX-3169 builds none of them.
- **`doctor`'s git and GitHub lines** become `readiness` rows.

## Dependencies

- **FIX-3173 (#6353 at `127405a`, in review).** This builds on `resolveTrust`, `grantTrust` and
  `trustedOnly` as on `main` at `8128b0e`; #6353 edits `trust.ts` and `trusted-only.ts`, and a
  changed signature or fingerprint is followed here, with the untrusted leg re-run. #6353 adds no
  command mount; when one lands, `serve` and `hash-password` move onto it.
- **FIX-3180 (in development) blocks the Settings move.** Needed: the flow writes the app's own
  kit key (`settings.json` → `teammates`), not only `plugins.<name>`; its key action takes the
  scope the [open key question](#open-keys) settles; condition (c) is not on `main` today: FIX-3181
  merged without it. No landed PR owns (c); assignment is pending the FIX-3165 coordinator's decision.
- **FIX-3177.** No `.fsdev` spelling changes here; a file both touch is rebased by the second to
  merge (its review N7). **FIX-3170:** the same for the goals.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Rewrite `teammates-admin` onto the kit until FIX-3180 lands | Code written to be deleted |
| Refuse any `kits/` by name | Every repository is now a working root |
| A `teammates migrate` command | BP-034: refused, never migrated |
| The starter team as a plugin | It ships with the package and isn't shared |

## Analysis

2026-12-11 · watermark 2026-12-10 (FIX-3165 merged) · **Right approach, with changes.** Run by
the author: this session has no sub-agent tool, so it is not an independent pass.

1. **Reuse** — every *Adds* row extends `app-cli` or composes `kit`.
2. **Prior art** — direnv and VS Code: per-folder config, trust by path (FIX-3176 D1).
3. **Other shapes** — the hidden workspace (D1); keeping `teammates-admin` (dropped).
4. **New factors** — FIX-3181 merged without (c), a port default or a command mount; FIX-3180
   specs no write for an app's own kit key. Each is a dependency line.
5. **Necessity** — FIX-3165's leg b requires it.
6. **Ergonomics** — one folder fewer, one setting fewer; an old folder is told where things go.
7. **Concerns** — command changes on the Settings screen stall behind `init`: open, returned to the EM.

## How it got here

- **Draft** — framed as Teammates swapping onto the app kit's folder, keys, trust and CLI; the
  working root becomes the repository (D1); two rule amendments returned to the EM; `serve`'s
  shape left to the PM.

**Open: two, both returned to the EM.**
