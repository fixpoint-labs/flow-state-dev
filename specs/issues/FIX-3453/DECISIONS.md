# FIX-3453 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart TD
  I["FIX-3453"] --> D1["D1 · web tools stay on, and the agent is told"]
  D1 -.->|"rejected"| X1["turn them off<br/>coding tasks lose looking things up"]
  I --> D2["D2 · Cursor now, through a private home"]
  D2 -.->|"rejected"| X2["wait for Cursor to take a hook<br/>no date"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Codex and Cursor keep their web tools, and are told nothing checks them

| | |
|---|---|
| **Instead of** | Turning their web search and web fetch off in our coding tasks |
| **Because** | Looking things up is ordinary work for a coding task, on every run. An attack through a search result is rare, and comments and issues, where a stranger can aim at your repository, are now covered |
| **Locks in** | One unwarned way in, stated at the start of every Codex and Cursor task and in the docs |

![What happens to the web tools we can't check: keep them and say so, chosen, beside turning them off. Decides it: looking things up. Price: a hostile page arrives with no warning beside it](figures/d1-web-tools.svg)

It comes down to looking things up: turned off, every coding task loses it to stop a rare attack.

Neither can be warned from outside. Codex's search runs at OpenAI, and what it found never passes through this machine
([docs](https://learn.chatgpt.com/docs/hooks.md)). Cursor's web search and web fetch ran with no hook firing, on both the
version we use and the newest ([POC](poc/README.md)).

**What would change my mind:** you'd rather these agents looked nothing up than met an unchecked page. Then both go off,
and pages they fetch with `curl` are still checked.

<a name="d2"></a>
## D2 · Cover Cursor now, through a private home folder

| | |
|---|---|
| **Instead of** | Waiting until Cursor lets a program hand it a hook |
| **Because** | It works today on the version we use, and Cursor has published no date for anything better |
| **Locks in** | Each Cursor SDK upgrade re-runs the goal check before we take it. We already accept one exact version |

![When Cursor gets warnings: now through a private home, chosen, beside waiting for Cursor. Decides it: when the first warning arrives. Price: it leans on something Cursor doesn't promise](figures/d2-cursor-home.svg)

It comes down to when: waiting leaves Cursor tasks unwarned until another company acts.

Cursor's SDK reads hooks only from files ([docs](https://cursor.com/docs/sdk/typescript)). A file in the
repository would also load the repository's hooks. A file in your home would also run in your own Cursor. So Cursor's
process is told that home is a folder of ours.

**What would change my mind:** few of your coding tasks run on Cursor. Then Codex ships alone.

## Decided, not asked

- **Never the switch that trusts every hook.** Codex has one (`--dangerously-bypass-hook-trust`). It would also trust the
  repository's, which FIX-3453 rules out. We pass one fingerprint, for the hook we wrote.
- **A sandboxed run can't change our hook.** The hook runs outside Codex's sandbox, and Codex's fingerprint covers its
  command, not a file the command names. With the hook as a file in the temp folder, a sandboxed command replaced it and the
  replacement ran ([POC](poc/README.md)). So the hook's whole code goes in the command, for both agents. Cursor's folder
  holds that command in a file, so it sits outside the temp folder and every checkout, where no sandboxed run may write.
- **A hook that doesn't load is never silent.** Codex is asked before each run whether it will run our hook. If not, the run
  gets today's full line and the conversation says so. Cursor can't be asked. Its hook also fires when a session starts, so
  a first tool result with no such call means it didn't load, and the conversation says so. Cursor's agent isn't told: its
  line was already sent. This follows [FIX-3452 D2](../FIX-3452/DECISIONS.md#d2).
- **A read-only Cursor run is left as it is.** It has no shell, MCP or web tools, so there is nothing to check or to say.
- **A hook that can't reach our server says "not checked"** beside the text, itself.
- **The hook holds no key and sends nothing anywhere but our server.** A run can already read what its hook is given.
- **One hook program for both agents.** What differs is how each is told about it.
- **What counts as outside is decided on our server,** by the rule Claude Code's reads use: MCP tools, and commands naming
  `gh`, `curl` or `wget`. Cursor's extra files and edits are not outside.
- **`cursorAgent` without an `env` refuses `outsideText` when it is built.** It runs Cursor inside the server, where a private
  home would change the whole server's. `cursorHarness` always has an `env`.
- **A host that loads Cursor's own `user` settings can't also pass `outsideText`,** refused the same way: both want the home
  folder. `all` counts as `user`. Workstation loads none.
- **No SDK upgrade.** The versions we use already do this.
- **The convergence point for "every outside read is checked"** is the shared rule and the one check. Its writers are Claude
  Code's callbacks and this hook.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Put our own `gh`, `curl` and `wget` first on the agent's path, each printing the warning | Works for any agent. But it changes what those commands print, a login shell undoes it, and it misses MCP tools |
| Give Codex and Cursor a web search of ours and turn theirs off | Closes D1's gap, and needs a paid search key from every user. Worth its own issue if you want it |
| Put Codex's search on OpenAI's saved copy of the web, which [OpenAI says](https://learn.chatgpt.com/docs/config-file/config-basic.md) lowers this risk | It already is when Codex runs in its sandbox. With full access, Workstation's default, Codex 0.164.0 searches live pages even when told not to ([POC](poc/README.md)). Only "off" is obeyed |
| Write our hook into the checkout | It would show up in the person's changes, and Cursor would load the repository's hooks with it |
| Trust our hook in the user's Codex settings | It changes a file of theirs, for every Codex they run |

## Settled, and in flight

- **Settled: a warning reaches Codex's model** beside a command, a failing command and an MCP tool, with a trusted
  checkout's own hook staying off ([POC](poc/README.md)). Without the fingerprint, or with a wrong one, none arrives.
- **Settled: a warning reaches Cursor's model** beside the same three, and a subagent's command. The
  [report](https://forum.cursor.com/t/native-posttooluse-hooks-accept-and-log-additional-context-successfully-but-the-injected-context-is-not-surfaced-to-the-model/155689)
  that it doesn't no longer holds on 1.0.40.
- **Settled: long output.** Codex's hook gets the same cut text as its model. Cursor's gets all of a
  command's. Found while building: a long MCP answer (over about 40 KB) reaches Cursor's hook empty, so it is flagged unread.
- **Not run: a Mac.** Both POCs ran on Linux. The goal check runs once on a Mac.
- **Not run: whether a warned Codex or Cursor behaves better.** FIX-3452 measured three other readers: 32 of 225 obeyed
  unwarned, 2 of 225 warned.

## Analysis

2026-12-30 · watermark 2026-12-30, FIX-3452's analysis · by a separate reader, from the code and its own run of the Codex
POC · **Right approach, with changes.**

1. **Reuse** — `reuse-review`: extends the option and the shared rule; the hook program is genuinely new. *Folded.*
2. **Prior art** — [injscan](https://github.com/rstaewen/injscan) withholds flagged text in Claude Code. A
   [trusty-tools proposal](https://github.com/bobmatnyc/trusty-tools/issues/13130) warns instead. From search summaries only.
3. **Other shapes** — Codex's saved-copy search. Run, and not available with full access; see *Considered and dropped*.
4. **New factors** — 78 issue titles read. FIX-3096 plans to keep sandboxed runs off the app's port, so the hook's line is
   its own.
5. **Necessity** — serves "safe by default". The leaner version is Codex alone, which D2 offers.
6. **Ergonomics** — one familiar option. One surprise: `cursorAgent` needs `env`.
7. **Concerns** — *folded:* the promise to tell the agent when the hook didn't load had no way to work for Cursor.

## Notes for the implementer

- Codex puts the added text before the output it is about, and calls in one step share it. The line must name its own, as
  Claude Code's does.
- Set Codex's `additionalContextLimit` so the line is never moved to a file.
- Start the hook with the full path of Node, and load nothing but Node's own modules. Keep the command fixed and pass the run's address in the environment. The
  fingerprint can then be kept per Codex version. Whether Codex will run the hook is asked each run: a policy can change.
- Codex's hook runs outside its sandbox: it reached a local address that a sandboxed command couldn't. Run by hand, not kept.
- The run's commands can see the address too, so a fooled agent could post fake text and raise false flags. Limit it per run.
- Cursor keeps its agents under home. Link the private home's `projects` to the real one, or a continued task and
  `cursorStateRemover` lose them. Check a stored Cursor login the same way; only a key was tried.
- Cursor writes web results and long output to files, and its hook fires for that write. Not run: a later read of one.
- Codex with a command left running, and Codex's own subagents: not run.

## Notes from review

- Security review (Cursor, 2026-12-30): a sandboxed run could replace a hook kept in the temp folder and run code outside
  the sandbox. **Reproduced and fixed** above. It suggested the published package; that folder can be inside a checkout a run
  may write, so the code goes in the command instead.
- Direction review (Cursor) and Codex: no change asked.

## How it got here

- **After review** — the hook's code moved into its command, and Cursor's folder out of the temp folder.
- **Draft** — framed as "the same warning, two more agents". Both SDKs were run first, and both deliver it. What is left is
  their web tools, and a workaround for how Cursor finds hooks.
