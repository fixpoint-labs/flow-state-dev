# FIX-3551 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart TD
  I["FIX-3551"] --> D1["D1 · folder updates go in without asking"]
  D1 -.->|"rejected"| X1["approve each version<br/>the same pull already replaced Workstation"]
  I --> D2["D2 · at the next start"]
  D2 -.->|"rejected"| X2["restart as soon as a pull is seen<br/>stops work in progress"]
  I --> D3["D3 · a file install joins with one click"]
  D3 -.->|"rejected"| X3["match it by name<br/>could overwrite someone's own build"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A new version from the checkout's `plugins/` folder is installed without asking, unless it asks for something new

| | |
|---|---|
| **Instead of** | Asking for a yes on every new version, as every install does today |
| **Because** | The `git pull` that brought the plugin also brought Workstation's own code, which runs with the same rights and asks for no approval. A yes on the plugin alone protects nothing |
| **Locks in** | This folder is trusted as much as Workstation is. People will expect a pull to be enough, so taking it back later is a visible change |

*Something new* is a key it didn't take before or now sends elsewhere, any change to its libraries (their lockfile included), a library with an install script, even one you allowed before, another plugin that would have to be installed or turned on, or files it loads from your project (`flowState.workingRoot`). The pull brings none of these by itself. The answers come from the checks an install makes today, not a second comparison. Any of them, or a version this Workstation can't run, keeps the installed version and says why on its row.

![Does a new version from the folder need your yes? No, unless it asks for something new, chosen, beside yes, every time. Decides it: what the yes protects. Price: new plugin code runs unread on that machine. Flips if the folder ever holds code from outside our review](figures/d1-ask.svg)

**These stops read what the plugin declares. They don't contain its code.** A plugin isn't sandboxed: a new version can read your keys or your project's files without declaring either, and it goes in. `security-review` reads project files that way today. So does any code in Workstation from the same pull, which is why D1 trusts both.

It comes down to what a yes protects: the same pull already changed Workstation's own code.

**What would change my mind:** plan to take plugins from people outside the team into this folder.

<a name="d2"></a>
## D2 · Updates go in when Workstation next starts; it never restarts itself

| | |
|---|---|
| **Instead of** | Restarting as soon as a pull is noticed |
| **Because** | A restart stops coding runs and conversations in progress. A pull also changes Workstation's own code, so it needs a restart anyway, and one covers both |
| **Locks in** | Plugins follow the steps you already take after a pull: install, build and start Workstation. While it runs, the row says *Updates when Workstation next starts* |

![When does a pulled update go in? At the next start, chosen, beside at once by restarting itself. Decides it: work in progress. Price: one left running stays behind. Flips if a restart stops nothing](figures/d2-when.svg)

It comes down to work in progress: restarting by itself would stop it.

<a name="d3"></a>
## D3 · A plugin you installed from a file joins with one click, then updates itself

| | |
|---|---|
| **Instead of** | Updating any installed plugin whose name matches one in the folder |
| **Because** | A file carries a name and nothing that proves where it was built. It could be a trial or someone's own build, and nothing could tell it was changed |
| **Locks in** | Automatic updates follow copies that came from the folder, and only those |

"On by default" therefore starts at the first install or update from the folder. *Update all* does every installed plugin in one approval and one restart, except a file copy with a higher version than the folder's. That one has its own button.

![What happens to a plugin installed from a file? One click and then automatic, chosen, beside automatic by name. Decides it: a trial or own build under the same name. Price: one press of Update all. Flips if files carry proof of where they were built](figures/d3-files.svg)

It comes down to a trial build under the same name: matching by name would overwrite it.

## Decided, not asked

- **Changed here** means the enable says the copy came from Plugin Builder, or its files no longer match the hash it was enabled at. A mismatch doesn't count when the files are identical to the folder's version: a failed restart leaves new files beside the old hash, and that is not your edit. A Plugin Builder source always counts. The update step is the one automatic writer, so the check sits there. Nothing stores a second "modified" mark.
- **Replacing a changed copy** is an install like any other: you approve it, the card says it replaces your changes, and automatic updates are on again afterwards.
- **Your own "off" stays off**, through updates, turning the plugin off and on, replacing it, and a failed restart. So does where a copy came from. Both sit in one record per plugin beside its enable, which also takes in today's `broken` list. Removing the plugin removes its record.
- **A copy follows the checkout it was installed from**, recorded by its path. Your own plugins are shared by every checkout on the machine, so otherwise a worktree's unmerged version would reach them all.
- **Never to an older version by itself.** Checking out an old branch changes nothing. For a copy from the folder, the same version with other files is not an update; the CI check is what stops that from merging.
- **A build number marks a trial file, never a folder version.** While a pull request is open, each file sent for trying is the version it will merge as, plus a number: `1.0.0+1`, then `1.0.0+2`. It isn't part of the order, so those two count as the same version. The folder's `1.0.0` is the finished one, and a copy of `1.0.0+2` is offered it. The CI check refuses a build number in `plugins/`. This needs one small change first: today's version check in `manifest.ts` (`satisfiesSdkRange`) takes three numbers only, so packing and installing both refuse `1.0.0+2`.
- **A copy from a file is offered the folder's version whatever the numbers say.** Trial versions ran ahead: one may be `2.1.2` when the plugin merges as `1.0.0`. Its row shows both (*From a file, 2.1.2 · the folder has 1.0.0*) with *Switch to 1.0.0*. Several wait together for one approval and one restart. After that it follows the folder, so `1.0.1` arrives by itself. Settings and data stay, as in any install.
- **A plugin that is off isn't updated by itself.** Its row offers the version, which is also how a plugin that broke a start gets its fix.
- **An update that breaks the start turns that plugin off**, with the reason on its row, as FIX-3515 does for any plugin. The old version isn't restored, which keeps FIX-3227's "Enables, not trees". Off plugins aren't updated by themselves, so a bad version isn't tried twice.
- **The start that recovers from a failed restart installs no updates.** If that restart had updated plugins, they come back off, even when something else caused the failure. Their rows say so, and *Update all* turns them on again in one approval.
- **An update that can't be fetched or installed**, such as a library with no network, keeps the old version and never blocks the start.
- **A plugin that needs one you already have on** doesn't ask: you approved that plugin's code when you turned it on.
- **A plugin that loads files from your project** always asks. That is any whose manifest has `flowState.workingRoot`, such as `agents-skills`, and not a list of names. Its hash covers those files, and they aren't from our folder.
- **The page names a plugin, never a path.** The server picks the folder. One that can't be installed here is listed with the reason.
- **Updates need the same trust as installs**: nothing in an untrusted folder, and no one's own folder on a shared server.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Running folder plugins straight from the checkout, with no copy | The simplest: a pull is the update. But a running page would change under you, switching branches would change or remove plugins, and Plugin Builder would edit the checkout |
| A generated index file | A second list to keep right. Reading a few dozen small manifests is fast enough |
| Plugins from a `plugins/` folder in the project Workstation is opened on | That is another project's code, trusted by nobody here |
| Restoring the old version when an update breaks the start | It needs the old files kept, a mark that outlives the put-back, and a fresh process, because the running one has the new code cached. Turning the plugin off is the rule today, and the next version fixes it |
| A picture and the README on Discover | Needs new image and text reading, and neither committed plugin ships a picture. Icon, name and description are enough to choose |
| A build number as a prerelease, `1.0.0-build.2` | It would order by itself, but a plugin that needs `>=1.0.0` of another refuses it. Run with the installer's `semver`: `1.0.0+2` meets that range |
| A separate Discover entry on the left rail | Jake asked for it inside the Plugins section |

## Settled

- **The committed folder installs without a build step.** CONFIRMED on `main` `c009d4d2f`: for `models-gallery` 1.0.7 and `security-review` 1.4.0, the files that ship, copied as committed, pass the installer's own checks. Rebuilding each in a scratch folder changed only the file paths in the bundle's comments.
- **A pack's hash can't show that a file matches the folder.** CONFIRMED by the same run: those comments give the same code another hash. This is why D3 doesn't compare hashes.
- **`claude-skills` can't be added to this repository.** Found by the same run: `.claude/skills` is a link here, which the installer refuses. Discover will list it with that reason.

## Analysis

2027-01-01 · watermark 2027-01-01 (issue filed) · **Right approach, with changes.**

1. **Reuse** — the view and the update step extend existing pieces; the CI check is new. See [Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — [VS Code](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace) updates by itself, with a switch per extension. [Obsidian](https://obsidian.md/help/community-plugins) never does, for security. D1 sits between: automatic for our own folder only.
3. **Other shapes** — loading from the checkout; rightly dropped.
4. **New factors** — about 40 recent issues; FIX-3522 and FIX-3515 are built on.
5. **Necessity** — right size. The non-goal in `objectives.md` is handled.
6. **Ergonomics** — an author only raises a version.
7. **Concerns** — four, all folded: a failed restart turns an updated plugin off, now stated as the rule; several checkouts share one person's plugins; the spec promised more than a restart does after a pull; the goal check missed the switch.

## How it got here

- **Draft** — framed as the folder being both the catalog and the source of updates, over the existing installer and its enable record.
- **Analysis** — a copy follows one checkout, because all of a person's checkouts share one plugin folder. An update was to be undone when the start fails.
- **Review** — the undo is dropped: it couldn't work on the restart and load paths we have, and turning the plugin off is already the rule. One module and one record replace several. Any change to a plugin's libraries, an install script, and loading files from the project always ask. Codex's pass made plain that the stops read declarations and aren't a sandbox. The picture and README are cut.

- **Version reset** — Jake, 2027-01-01: versions of unmerged plugins start over, and a new file from the same pull request gets a build number. So a copy from a file can be ahead of the folder, and can move to it.

**Open: none.**
