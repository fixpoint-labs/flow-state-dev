# FIX-367 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart TD
  I["FIX-367: a resource's content can be a file"] --> D1["D1: one file per resource, as its content"]
  D1 -.->|"a second list, with its own rules"| X1["a set of named files on each resource"]
  I --> D2["D2: access and life follow the resource"]
  D2 -.->|"an org file only its saver can open"| X2["they follow the person and flow that saved it"]
  I --> D3["D3: a host that loses its disk refuses"]
  D3 -.->|"the file is gone by the next visit"| X3["save it anyway"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A file is a resource's content, one each

| | |
|---|---|
| **Instead of** | Each resource also carrying a set of named files |
| **Because** | A collection is already a set of named things: names, listing, permissions, limits and delete all exist. A second list inside a resource would need its own copy of each ([tenet 2](../../../docs/philosophy.md)) |
| **Locks in** | `writeFile` and `readFile` on a resource. Content is text or a file, and the last write wins, whichever it is |

![D1: chosen, a file is the resource's content and many files are a collection; instead of, each resource carries a set of named files. Decided by what has to be built twice. Price: deleting a record with many files is a loop](figures/d1-content.svg)

It comes down to what has to be built twice. Questionnaires and Document Table keep one file per
record. UX Studio keeps many, and deletes them by listing `b1/`.

**What would change my mind:** a second app that keeps many files per record. Then deleting by
prefix belongs on the collection, for every kind of entry.

<a name="d2"></a>
## D2 · Who can read or delete a file follows the resource

| | |
|---|---|
| **Instead of** | Today's rule for kept files: only the person who saved it reads it, and only the flow that saved it deletes it |
| **Because** | People share the resource, so its file must come with it. UX Studio saves from three flows. Tried on main: another flow's delete reports success and deletes nothing |
| **Locks in** | A file has no permission of its own. Content read permission on an org resource shows its files to every member the resource shows itself to |

![D2: chosen, access and life follow the resource; instead of, they follow the person and flow that saved the file. Decided by an org member opening a shared resource. Price: no way to hide one file inside a readable resource](figures/d2-owner.svg)

It comes down to an org member opening a shared resource: they'd see the record and not its file.

| Question | Answer |
|---|---|
| **Who owns the value?** | The resource, by the exact address its content is stored under: storage scope, scope id and key, as the content path has already resolved them, never worked out again. For a user or org that is `resolveResourceScopeId`. For a session's own content it is the session's key plus its `incarnationToken`, new at each birth. For content a session shares with its child sessions (`sharedToLineage`) it is the `lineage` scope and lineage id, with no token, so parent and child reach one file |
| **Where is it persisted?** | Bytes in the profile's blob store; a one-line reference in the content store |
| **Who can change it?** | Whoever can write that resource's content on the server |
| **Which apps read it?** | Every flow that declares the resource; browsers, with `client.content.read` |
| **What happens to values that exist today?** | Nothing: text stays text. Files plugins keep in folders aren't carried over by the framework |

<a name="d3"></a>
## D3 · A host that loses its disk refuses to save a file

| | |
|---|---|
| **Instead of** | Saving it anyway |
| **Because** | A refusal is seen the first time. A lost file is found days later, by a user. Uploads already refuse. Tried on main: files a block saves don't |
| **Locks in** | Every way to keep a file asks the same question first: uploads, resources, and files kept for a user. On Vercel, that means a hosted blob store |

![D3: chosen, refuse and say why; instead of, save it anyway. Decided by the user's next visit. Price: no files on such a host until a hosted store exists](figures/d3-refuse.svg)

It comes down to the next visit: refused, the user knew; saved, the picture is gone.

Teammates' own Docker deploy is not such a host: its data folder is on a volume. A container
with no volume can't be told apart, and still loses files.

## Decided, not asked

- **One content writer.** Every write and delete of resource content goes through it: a run's
  writes, deletes and evictions, the browser's create, update and delete routes, the default
  write flow's delete, the session delete and rebirth, and Workforce's
  `clearShadowedReferences`, which is handed it in place of the store. It alone adds and removes
  files. It deletes by the resource's address, whether or not this run had loaded the content;
  today a run skips content it hadn't loaded, which would bring an old file back.
- **One content reader.** Every reader goes through it, so none shows the reference as text:
  the content routes, `/state` prefetch, the debug views, templates, `render`, `readContentRaw`.
- **A session id used again starts clean.** Today the "you uploaded it" test guards this for
  attachments, and D2 drops it. So the owner of a session's own file includes its
  `incarnationToken`, and a late save from the deleted one is never readable in the next. Not its
  lineage: a dispatched child made again gets the same one. A file shared across a lineage lives
  exactly as long as text shared there does.
- **An agent can't replace a file with text.** The workspace projection reads "no text" as "no
  entry" today and would write over a picture. It reports a conflict instead.
- **Save the bytes, then the reference, then drop the old file.** A crash can leave an extra file,
  never a reference to nothing.
- **The reference is marked, and text can't imitate it.** `writeContent` refuses text in the
  reference's form. A forged one would reach only files the same resource owns.
- **`readFile` on text, or on nothing, is refused by name. `readContent` on a file answers null,** and `…/content` adds the file's type, name and size.
  That is the one place a viewer learns which it is; the bytes come only from the file route.
- **Only PNG, JPEG, WebP and GIF open in the browser.** Everything else is a download, SVG and HTML
  included, and nothing is sniffed. An SVG can carry a script. The attachment route
  shows any `image/*` today, safe for uploads, which allow just those four, but not for files a
  block keeps. Both routes take this one rule.
- **No blob store, no files.** The save is refused by name.
- **Runs learn the host's disk state** from the same record the upload route reads. A BullMQ
  worker has no such record and can't refuse.
- **A template or projected resource can't hold a file.** Its content comes from elsewhere.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Do nothing; plugins use `keepBytesForUser` | It is internal, tied to one flow and one person, and leaves cleanup to the plugin |
| `writeContent` takes bytes too | `readContent` would answer text or bytes, and every caller of it would have to check |
| A column that says "this is a file" | SQLite and Postgres refuse a database that lacks a new column, so every install would start again |
| Bytes in the content store | Reading one scope would load every file in it ([FIX-824](../FIX-824/DECISIONS.md#considered-and-dropped)) |
| A folder resource backed by the disk | It is the folder again: one server, one disk |
| Keep the "you uploaded it" test for a session's files | Two rules for one kind of file. The session's birth in the owner covers the case it guarded |
| The file's id as its web address | An id would act as a key. The resource's address is checked on each read |

## Settled

On main `81dd14bb5`, one throwaway engine test, passed and removed:

- Image, CSS and font bytes come back unchanged from the blob store. **CONFIRMED**
- A wiped-disk host refuses uploads and takes a block's files. **CONFIRMED** (D3)
- Another flow can read a kept file, and its delete does nothing. **CONFIRMED** (D2)

## Analysis

2026-12-29 · watermark 2026-11-05, when FIX-2516 assessed the issue · by a separate reader, from
the code, no tests run · **Right approach, with changes.**

1. **Reuse** — `reuse-review`: every *Adds* row extends an existing piece. See
   [Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — [Rails](https://api.rubyonrails.org/v6.1/classes/ActiveStorage/Attached/Model.html)
   deletes files with their record, though it also allows many per record.
   [Convex](https://docs.convex.dev/file-storage/delete-files) leaves deletes to the app.
3. **Other shapes** — a set of files per resource; loses, as D1 says.
4. **New factors** — the Artifacts plugin (FIX-3411) fits as one entry per version.
5. **Necessity** — earns its place at this size.
6. **Ergonomics** — two calls and a client call. *Folded: what `readFile` does on text.*
7. **Concerns** — four, all *folded*: the workspace overwrite, one reader, deletes that skip
   unloaded content, session ids used again. Smaller ones are in the notes.

## Notes for the implementer

From the analysis, not design:

- List a session's entries before deleting its files; `deleteOwner` takes one exact owner.
- Test both session cases: a child reads a file its parent saved in a `sharedToLineage` resource,
  and a deleted dispatched child's late save isn't readable by the child made again at the same id.
- `readFile` re-reads the store, since a run's cached reference may be replaced by another run.
- The file route reads one key, not the whole scope as `…/content` does.
- A route ending in `/file` hides a state read of a topic named `…/file`, as `/content` does.

## How it got here

- **Draft** — framed as *a record's file has no home*, not *the content store lacks bytes*. Files
  become a kind of content, stored through the attachments' blob store.
- **Analysis** — one content reader joined the one writer; session rebirth and the agent workspace
  were added to what the change must cover.
- **Review 1** — a file's owner is the content's own stored address, never a bare id, so two orgs or
  tenants can't share one. Only four picture types open in the browser.

**Open: none.**
