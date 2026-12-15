# Project Objectives

This file is where Flow State's objectives and priorities live. Agents read it at startup
(`AGENTS.md`), epics name the objective and ranked priority they serve before their gate
(`epic-lifecycle`), and `analysis` asks whether a spec serves one. It changes by PR, and the
Linear initiative "Flow State 0.x release" mirrors it: when the two disagree, this file wins.

## The objective

**Ship Flow State, the app the Teammates, app kit and plugins work built, as a 0.x release
that someone outside the project can install, run and extend — by `<SET A DATE>`.**

| | |
|---|---|
| **Winning when** | Every item in [Definition of shipped](#definition-of-shipped) is true |
| **Lead measure** | **Items true over the six in the definition.** Not epics closed, not PRs merged: an item is true when someone can check it, not when work toward it landed |
| **Now** | 0 of 6 true (Dec 15, 2026). The name is decided and not yet applied; nothing is on npm |
| **Kill line** | If a clean machine can't go from `npx` to a working team in one sitting with the docs alone, the release isn't late, it's mis-scoped: cut scope back toward that path rather than adding features around it |

> **The date is a blank on purpose.** It is a business call, and a guessed finish line reads as
> an agreed one.

## Decided (owner, 2026-12-15)

- **The app is called Flow State.** "Teammates" stays as the word for the agents in it. "Flow
  State OS" waits for the later app with separate spaces.
- **The release is 0.x**, not 1.0.
- **Outside the release gate:** the macOS desktop app (FIX-3156) ships with it only if it is
  ready, and the Plugin Builder (FIX-3167) comes after.
- **This release replaces the old Public Launch cut** (Linear project "Public Launch").

## Objectives

### 1. Ship the app

Get Flow State into people's hands. Work that doesn't move an item in the definition below
waits, however good it is.

### 2. Let the app pull the framework

Framework work happens when the app, or the API it publishes, needs it. The app is the real
usage the framework's earlier objective asked for; it now sets the order of framework work.

### 3. Make it extendable by others

Someone outside the project can add a plugin to the app and write one, from the docs alone.

### 4. Safe by default, explainable in one page

A plugin runs with your rights, and the docs say so plainly. The security model fits on one
page that a user can read before they add a plugin.

## Definition of shipped

1. The name is applied everywhere a user sees it, before the first publish.
2. The public packages and the app are on npm as 0.x.
3. The clean-machine check (FIX-3162) passes again, against npm, on macOS and Linux.
4. The security baseline is done: FIX-3246, FIX-3247 and FIX-3245, plus the one-page map from
   FIX-3249.
5. The docs cover install, a first team, adding a plugin and writing one, and the README, docs
   and landing page tell one story.
6. The release is announced.

## Ranked priorities

When two pieces of work compete for the same time, the higher one goes first.

1. **Name and rename** — apply "Flow State" before anything is published under another name
2. **Security baseline** — item 4 above
3. **Publish** — the packages and the app on npm (FIX-1187, FIX-1192)
4. **Docs and landing page** — item 5 above
5. **Tidy status** — close what is done (FIX-3165), sort the backlog against this list
6. **macOS desktop app** — only if ready; never holds the release
7. **Launch** — the announcement

## Not now

Not wrong, just not before the release ships. Work on these is surfaced before it starts, not
refused.

- The Plugin Builder (FIX-3161, FIX-3243), FIX-3228, FIX-3168, FIX-3232, FIX-3231, FIX-3229
- A second app
- Framework simplification the published API doesn't need
- Projects outside the release initiative, moved to Backlog on Dec 15, 2026

## Non-goals (for now)

- A plugin registry, marketplace or discovery service. Plugins come from a folder or a package;
  a third-party ecosystem beyond that stays out (see the `Kit` and `Plugin` glossary entries)
- Production deployment guides or infrastructure tooling beyond running the app on a server
  behind sign-in
- Performance optimization beyond correctness

## Keep it honest

Don't paper over gaps. If something doesn't work well, fix it or document the limitation
clearly. A release that hides a limitation costs more trust than one that names it.
