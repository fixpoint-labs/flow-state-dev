# FIX-3516 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3516"] --> D1["D1 · saved on the server, beside the artifacts"]
  D1 -.->|"rejected"| X1["the browser's own storage<br/>empty again after each desktop relaunch"]
  I --> D2["D2 · the data belongs to the artifact, every version opens onto it"]
  D2 -.->|"rejected"| X2["each version starts empty<br/>every change to an app loses its entries"]
  I --> D3["D3 · 200,000 characters at most"]
  D3 -.->|"rejected"| X3["one million<br/>a longer read before every start"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · What an app saves lives on the server, in a record per artifact beside the user's artifacts

| | |
|---|---|
| **Instead of** | The browser's own storage, keyed by artifact, written by the page |
| **Because** | The user's case is tracking over time. The desktop app opens on a new address each launch, so storage tied to the address starts empty ([FIX-3286](https://linear.app/fixpoint-labs/issue/FIX-3286)), and a second computer sees nothing. The artifacts themselves already live on the server, so the data stays with what it belongs to. Tenet 3: reuse the record kind the plugin has |
| **Locks in** | An app's data is kept, limited and deleted with the user's artifacts, and a backup or export of a user's records includes it. Every start of an app waits for one read |

| Question | Answer |
|---|---|
| **Who owns the value?** | The user who owns the artifact. Not another user, not the install |
| **Where is it persisted?** | A user-scoped collection record keyed by artifact id, read lazily like `artifact-content/*` |
| **Who can change it?** | The app running in that user's page, through the page. Nothing else writes it: Maker gets no tool |
| **Which apps read it?** | That artifact's own app. Its page on the newest version reads and writes. Other frames get a read-only copy, and pictures none |
| **What happens to values that exist today?** | There are none: today's data is memory only and is lost on reload. Nothing to migrate (BP-034) |

<img src="figures/d1-where.svg" width="940" alt="Where what an app saves lives: on the server beside the artifacts, chosen, beside the browser's own storage. Decides it: the desktop app relaunches. Price: one read before the app starts. The closed box is a tie" />

It comes down to the desktop relaunch: browser storage is empty on each new address, the server record is still there.

**What would change my mind:** every user on one browser at a fixed address and never a second
computer. Then the browser's storage is enough and the server record is needless.

<a name="d2"></a>
## D2 · The data belongs to the artifact, not a version: every new version, including a restore, opens onto it

| | |
|---|---|
| **Instead of** | Data per version: each version starts empty, or copies the last one's |
| **Because** | The user's tracker only works if "ask Maker to add a column" keeps the logged updates. Per version, every change to an app deletes its history. Tenet 3: one record, not one per version |
| **Locks in** | A new version's code must read what an older one wrote. Maker is told so in the app instruction, and old key names must keep working. *Start fresh* on the app clears the record and leaves the versions. Every frame is read-only by default: comparison, an older version, the edit preview, the template page and the gallery. Pictures get no data, so a gallery of 300 reads nothing. One site writes, the artifact's own page on its newest version, so old code never writes over newer-shaped data |

<img src="figures/d2-versions.svg" width="940" alt="What happens to saved data when a new version is saved: the artifact keeps it for every version, chosen, beside each version starting empty. Decides it: Maker changes the app. Price: new code can meet old-shaped data. Comparing two versions is a tie" />

It comes down to Maker changing the app: per version loses the user's entries at every change.

**What would change my mind:** evidence that most apps are throwaway, so carrying data forward is
rarely wanted. Then per version, with a copy-forward button, costs less.

<a name="d3"></a>
## D3 · One artifact's app saves 200,000 characters at most, keys and values together

| | |
|---|---|
| **Instead of** | One million characters |
| **Because** | The record is read before the app starts, so its size is the start-up wait of every app. 200,000 is the number a version's content already holds (`LIMITS.content`), which is a known-good size for the same page. A log of one line per update holds a couple of thousand updates |
| **Locks in** | A number Maker's instruction and the refusal state. Raising it later is cheap and safe for every app; lowering it would refuse data already saved |

<img src="figures/d3-limit.svg" width="940" alt="How much one artifact's app may save: 200,000 characters, chosen, beside one million. Decides it: the read before the app starts. Price: a long log is refused sooner. A full storage error is a tie" />

It comes down to the read before start: five times the limit is five times the wait, for every app.

**What would change my mind:** a real app reaching 200,000 characters. Then the number goes up and
nothing else changes.

## Decided, not asked

- **Changes go per key**, not as the whole record. Set, remove and clear are applied in one
  read-modify-write in the server, so two windows of one app merge instead of the later one
  winning. **Convergence points:** `change`-style funnel for the record (the one writer, with
  the cap checked there) and `dropped`/`remove` for deletion. Every path that removes an artifact
  (`remove`, `moveInto` for the joined-in one, `clearSample`, the sample's own clean-up) must pass through `change()`,
  which diffs artifact ids, since `dropped()` sees content keys only. Deletion follows the list save
  and is best effort, as content's is. A joined-in artifact's data goes with it; the target's stands.
- **The page flushes pending changes when it is hidden or unloaded**, so a reload straight after a write keeps it.
- **The artifact id comes from what the page shows**, never from the box's message. Caller-controllable
  input (BP-031, tenet 8). A message that isn't a map of text to text, or that would pass the limit, is refused and
  the page tells the user in words; the app sees a storage-full error, as in a browser.
- **A failed read starts nothing blank.** If the page can't read the record, the app opens with a
  notice and *Retry*, or in a run-without-saving mode. Starting empty would look like lost data.
- **Reads stay synchronous.** The record is read before the page builds the app's frame and filled
  into its storage at start; apps call `localStorage` as they do now. The page keeps a mirror of
  its own writes, so *Restart* reopens onto them, not onto the first read.
- **Writes are ordered and bounded.** One queue per frame, each change within the 200,000-character
  limit (action inputs are recorded). Assigning a key, deleting one and `length` work as in a browser.
  The prelude raises the storage-full error itself. The server refuses a write for an artifact that
  is gone, so a late write cannot bring back a record.
- **Sample apps** save like any other, and their data goes when the sample does.
- **`LIMITS.data` is named**, not borrowed from `LIMITS.content`. The committed bundle is rebuilt.
- **`sessionStorage` is left as it is**, in memory. It means "this session".
- **Templates, exports and the saved-as-template copy carry no data.** A template is what makes an
  artifact work, apart from its subject.
- **The prelude is the only place the box's storage is defined**, and the frame's sandbox and
  policy are not touched. The goal check's control switches this one site back to memory-only.

## Considered and dropped

| Alternative | Why not |
|---|---|
| The page's browser storage | D1. Empty again after each desktop relaunch, and invisible on a second computer |
| Maker writes the data into the app as a new version on each entry | Each log line becomes a version, the limit of 30 versions drops the oldest, and every save is a model run. Versions are history of the app, not its data |
| Let apps call the network or a server themselves | The box is closed on purpose: the sandbox exists to stop exactly that |
| A data tool for Maker | Nothing asks for it yet. It would be the way for Maker to answer "what did I log this week" and is named as bigger in the spec, not built |

## Analysis

2026-12-31 · watermark: #6876 at `b01919648c` · **Right approach, with four folds.**

1. **Reuse** — the record helper is shared with #7100's comments, not copied; the read view is
   new. Folded into [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Code check** — no sandbox, policy or export blocker; the srcdoc carries the data inline.
   Folded: read-only by default with one write site; deletion by artifact id inside `change()`;
   a bounded, ordered write queue with the quota raised in the prelude; the #7100 collision and
   the gallery cost.
3. **Other shapes** — the browser's storage, and data as Maker's versions; both in *Considered and dropped*.
4. **Goal** — read blind. Folded: a longer *not done if*, a write by the app's own button, and a
   second control (`browser-only`). Recorded: the real Release Tracker's source was not read.
5. **Necessity** — earns its place: the named user cannot do the job without it.

## How it got here

- **Draft** — framed as "an app keeps what its user enters, for the user, across sessions";
  server record per artifact, read before start, changes sent per key; mapped onto
  `artifact-content/*`, `change()` and the prelude's storage shim. The build depends on #6876.
- **Review before the gate** — two fresh reads (code, goal) moved which frames write, the deletion
  point and the write queue. No decision card changed.

**Open: none.**
