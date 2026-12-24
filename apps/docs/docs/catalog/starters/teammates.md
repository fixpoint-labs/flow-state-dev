---
title: Teammates
type: catalog
description: "An app you install from npm: a small team you talk to one worker at a time, which hands work around and runs coding tasks in the background."
---

# Teammates

Teammates is an app where you talk to a small team one worker at a time. A worker is a named agent with a job, briefed in a Markdown file. The screen calls a worker you talk to a teammate. Each gets a single long conversation, listed on the left of the screen.

The workers hand each other work as tasks, and code changes run in the background in their own copy of your repository. You install the `teammates` command and run it in a folder of your own. To change its source instead, [run it from the repository](../../start/run-a-starter.md).

## What you get

The screen has the worker list on the left, the open conversation in the centre and the open worker's panel on the right, with its **Tasks**, **Pull requests** and **Routines**. On a narrow screen the panel opens as a drawer.

| Worker | What it does |
| --- | --- |
| Chief of Staff | Where you start. It hands work to the others and starts coding tasks. |
| Researcher | Finds facts in your files and on the web, and says where each came from. |
| Writer | Drafts and tightens copy from your files or a page it fetches. |
| Plugin Manager | Changes Teammates itself by planning [plugins](#change-teammates-itself) with you. |

Four more run only in the background: the coders **Claude Code**, **Codex** and **Cursor**, and Plugin Builder.

## Install it

You need Node 24 or later, git for coding, and a model key.

```bash title="Terminal"
npm install -g @flow-state-dev/teammates
cd my-repo
teammates init .              # answer y to trust the folder
export OPENAI_API_KEY=...     # or AI_GATEWAY_API_KEY
teammates start
```

`teammates start` serves the app at `http://localhost:4400` and opens your browser. `--port` picks another port, and Ctrl+C stops it. The default model is `openai/gpt-6-luna`.

The team works in the git repository that holds the folder. `teammates init my-team` makes a new folder, and a repository in it, if you have nothing for it to work on yet. With no folder named, `init` and `start` use the current one if it is already a Teammates folder, and `~/Teammates` if not.

| Path in the folder | What it holds | In git |
| --- | --- | --- |
| `.flow-state/settings.json` | Settings, under `teammates` | Commit it |
| `.flow-state/.env` | Keys | Ignored |
| `.flow-state/data/teammates/` | Conversations and coding runs | Ignored |

Trust matters because some settings run commands. In a folder you haven't trusted, those settings and `.flow-state/.env` go unused, so a freshly cloned repository can't run anything.

`teammates doctor` says whether the folder is trusted and its settings read, whether coding is on, which coding agents are signed in and whether there is a GitHub token. A line that isn't ready says what to do.

## Give the team work

Tell Chief of Staff: "Ask Researcher for our launch date, then help me outline the post."

It files a task for Researcher, and a card appears in the conversation. The card names Researcher and carries a status note that follows what it is doing. Open it to read the work. The answer goes back to Chief of Staff, which uses it in its reply.

Workers also tell each other news, which shows as a **Messaged** line and waits for no reply. [Messaging between workers](../workforce/messaging.md) has more.

## Start a coding task

Tell Chief of Staff: "Fix the typo in the README's first line."

The task runs in its own git worktree, so your branch and working tree stay as they are. Name an agent ("have Codex do this") and that coder gets it. Name none and it goes to the **Preferred coder** of the teammate filing the task, set in **Edit teammate**. With none set, the only coder that is ready gets it, and with several ready you are asked. A coder that isn't set up gets nothing: you're told what to run.

| Coder | Sign-in |
| --- | --- |
| Claude Code | Your `claude` login, or `ANTHROPIC_API_KEY` |
| Codex | `codex login`, or `CODEX_API_KEY` |
| Cursor | `CURSOR_API_KEY` |

Chief of Staff can hand coding off from the start. To let another teammate do it, tick coders under **Can hand coding to** in **Edit teammate**.

A run that committed something waits for your review. **Open pull request** pushes its branch, **Merge locally** merges its commits into your checked-out branch, and **Request changes** sends your words back for another run. [Harness runs](../../reference/harness-runs.md) covers reviews and pull requests.

With git missing, or no repository around the folder, coding is off and the team only talks, researches and writes. The screen says why.

## Change it

### Settings and keys

**Settings**, in the sidebar, edits the team's settings and sets provider keys, which it saves to `.flow-state/.env`. A saved change offers a restart button, which applies it. If the change stops Teammates from starting, it is undone and the screen says what failed.

You can also write the same settings into the folder:

```json title=".flow-state/settings.json"
{
  "teammates": {
    "name": "Day shift",
    "setup": "pnpm install --frozen-lockfile",
    "checks": ["pnpm test"]
  }
}
```

| Setting | What it sets |
| --- | --- |
| `name`, `user` | The team's name on screen, and who the app acts as (`you` by default) |
| `model`, `models` | The model the team answers on, and the others a teammate may be given |
| `coding`, `pluginManager` | `false` turns off coding, or takes Plugin Manager and Plugin Builder off the team |
| `setup`, `checks` | A command each new worktree runs first, and commands a run must pass |
| `pass`, `claudeUserSettings` | Names of keys every coding run is handed, and whether Claude Code also loads your `~/.claude` (without hooks) |
| `runTimeoutMs` | The longest one coding run may take |

`coding`, `setup`, `checks`, `pass`, `claudeUserSettings` and `user` apply only in a trusted folder. An unknown key or a bad value stops the start, naming it. Every setting but `pluginManager` can be pinned by a variable set where you start Teammates, such as `TEAMMATES_MODEL` or `TEAMMATES_RUN_TIMEOUT_MS`. `TEAMMATES_CHECKS` splits on `;`.

Researcher's web search needs a [search provider's key](../../reference/environment.md).

### Workers

**Edit teammate** replaces a worker's instructions with your own copy, and **Reset to default** removes it. **Hire a teammate** adds one with no restart.

To keep a worker in files, add `teams/teammates/workers/<name>/WORKER.md` under `.flow-state/workforce/` in a trusted folder, or under `~/.flow-state/workforce/` for all your folders. [Make it yours](../../start/make-it-yours.md#add-a-worker) writes a proofreader this way. After a restart the worker is on the list and Chief of Staff can hand it work. Built-in names are taken, so pick a new one. A [WORKER.md](../../reference/worker-md.md) can also name the tools the worker may call.

### A GitHub account for the agents

By default a run commits and comments as you, and it ignores comments from the account it posts as, so it never hears yours. To give the agents their own account, set `TEAMMATES_AGENT_GITHUB_TOKEN`, `TEAMMATES_AGENT_GIT_NAME` and `TEAMMATES_AGENT_GIT_EMAIL` where you start Teammates. Set all three or none. Then add your login to the [trusted reviewers](../../build/webhooks/github-reviews.md), with `GITHUB_REVIEWERS` or by asking Chief of Staff.

## Change Teammates itself

Ask for a change to the app, such as a teammate with a new tool or a sidebar section. The Plugin Manager worker plans it with you, the Plugin Builder worker writes a draft in the background, and a card appears in the conversation. **Show the change** opens the diff and lists what the code reaches outside Teammates. Nothing runs until you press **Approve and restart**. This needs a trusted folder.

To write a [plugin](../../build/plugins.md) yourself, see the [slots Teammates opens](./teammates-plugins.md). `teammates add` installs one.

## What it installs

The app is the `workforce` and `harnesses` [kits](../../concepts/kits-and-slots.md) plus its own `teammates` kit, over a SQLite store. A kit is a feature an app installs. One install brings the Claude Code, Codex and Cursor SDKs and the OpenAI and Anthropic model providers.

## Limits

- The app serves one user. There are no group chats, and each worker has one conversation.
- Coding tasks work in the one repository that holds the folder. A folder is refused if its git repository also contains your home directory.

## Next

- [Deploy Teammates on a server](../../build/deploy/teammates.md): reach it from other machines, behind a password.
- [Plugin slots](./teammates-plugins.md): add your own screens and tabs.
- [Workers](../../concepts/workers.md): what a worker is and what its file sets.
