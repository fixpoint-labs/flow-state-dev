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
| **Lead measure** | **Items true over the seven in the definition.** Not epics closed, not PRs merged: an item is true when someone can check it, not when work toward it landed |
| **Now** | 0 of 7 true (Dec 15, 2026). The name is decided and not yet applied; nothing is on npm |
| **Kill line** | If a clean machine can't go from the one start command to a working team in one sitting with the docs alone, the release isn't late, it's mis-scoped: cut scope back toward that path rather than adding features around it |

> **The date is a blank on purpose.** It is a business call, and a guessed finish line reads as
> an agreed one.

## Decided (owner, 2026-12-15)

- **The app is called Flow State.** "Teammates" stays as the word for the agents in it. "Flow
  State OS" waits for the later app with separate spaces.
- **The release is 0.x**, not 1.0.
- **Outside the release gate:** the macOS desktop app (FIX-3156) ships with it only if it is
  ready, and the Plugin Builder (FIX-3167) comes after.
- **This release replaces the old Public Launch cut** (Linear project "Public Launch").
- **Hold on new general-purpose framework concepts** until the release ships, unless a concrete
  product requirement shows one is needed. See [Rules for the release](#rules-for-the-release).

## Objectives

### 1. Ship the app

Get Flow State into people's hands. Work that doesn't move an item in the definition below
waits, however good it is.

### 2. Let the app pull the framework

Framework work happens when the app, or the API it publishes, needs it. The app is the real
usage the framework's earlier objective asked for; it now sets the order of framework work.

### 3. Simple to start and to reason about

One obvious way to start. Chat and knowledge work stand on their own, with the coding
environment as an option you add. Every setup step and every concept a user must hold in mind
is a cost the work has to justify.

### 4. Make it extendable by others

Someone outside the project can add a plugin to the app and write one, from the docs alone.

### 5. Safe by default, explainable in one page

A plugin runs with your rights, and the docs say so plainly. The security model fits on one
page that a user can read before they add a plugin.

## Definition of shipped

1. The name is applied everywhere a user sees it, before the first publish.
2. The public packages and the app are on npm as 0.x.
3. There is one documented way to start Flow State, and it takes a clean machine to a running
   app. The clean-machine check (FIX-3162) passes again with it, against npm, on macOS and Linux.
4. Chat and knowledge work run without the coding environment, which is an optional add-on.
5. The security baseline is done: FIX-3246, FIX-3247 and FIX-3245, plus the one-page map from
   FIX-3249.
6. The docs have three onboarding paths, one each for users, extension developers and framework
   contributors, and the README, docs and landing page tell one story.
7. The landing page shows a real Teammates workflow, and the release is announced.

## Ranked priorities

When two pieces of work compete for the same time, the higher one goes first.

1. **Name and rename** — apply "Flow State" before anything is published under another name
2. **Security baseline** — item 5 above
3. **One obvious way to start** — item 3 above
4. **Separate chat and knowledge work from the coding environment** — item 4 above
5. **Cut setup and concept load** — streamline what a user must set up and hold in mind to use
   the product; applies to every UX change, and wins ties against adding a feature
6. **Publish** — the packages and the app on npm (FIX-1187, FIX-1192)
7. **Onboarding paths and docs** — item 6 above
8. **Landing page with a real Teammates workflow** — item 7 above
9. **Tidy status** — close what is done (FIX-3165), sort the backlog against this list
10. **macOS desktop app** — only if ready; never holds the release
11. **Launch** — the announcement

## Rules for the release

- **No new general-purpose framework concepts** until the release ships, unless a concrete
  product requirement shows one is needed. A spec that adds one names the requirement; one that
  can't is refused at the gate. Extending an existing concept is not a new concept.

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
