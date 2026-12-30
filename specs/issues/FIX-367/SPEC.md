# FIX-367 · A resource's content can be a file

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **opens a picture an agent made, in a file list** | The bytes were saved as text, so the picture is broken | Sees the picture |
| **writes a plugin that keeps pictures or pages** | Writes its own folder, or puts base64 in a record, or makes a hidden conversation to hold uploads | Writes the file to a resource and reads it back, as with text |
| **deletes a brainstorm, a questionnaire or a row** | The plugin has to remember to delete the files too | Deleting the resource deletes its file |
| **shares an org resource with a file in it** | Only the person who saved the file can read it | Whoever may read the resource may read the file |
| **runs the app where the disk is wiped between requests** | An upload is refused, but a file the app itself saves is taken and later lost | Both are refused, with the reason. With a hosted blob store, both work |
| **has text content already** | Works | Works, unchanged. No database is refused or rebuilt |

## The goal, and how we'll know it's met

**An app or plugin keeps a picture, a page or a spreadsheet as a resource. Everyone allowed to
read that resource gets the same file back, on any server that shares its stores, until the
resource is deleted.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake, on UX Studio, 2026-12-29: "we are managing folders on our own … Should these be resources … if we use the file system directly, then when this runs on the cloud we might have issues." And [FIX-367](https://linear.app/fixpoint-labs/issue/FIX-367): a PNG made by a tool can't be shown in the artifact viewer |
| **Smaller, and rejected** | "A resource can store bytes." On one server's disk, readable only by who saved them and never deleted, that is the folder again |
| **Bigger, and not this issue's** | A hosted store (S3, Vercel Blob): [FIX-3446](https://linear.app/fixpoint-labs/issue/FIX-3446). Until it ships, a wiped-disk host refuses files instead of keeping them. Moving the plugins: their own PRs. A folder for a coding agent to open: still the app's to make |
| **Not done if** | It passes only for text-like bytes · only the flow that saved the file can read or delete it · someone who can't read the resource gets its file · a deleted resource leaves its file behind · both servers must share a folder · a wiped-disk host takes a file it will lose · text saved before this reads differently |

```mermaid
flowchart LR
  I["random PNG, HTML and font bytes"] --> W["flow A saves each to a resource"]
  W --> R["a second server, sharing only the stores"]
  R --> S["read over HTTP, as another person; then another flow deletes"]
  S -->|"same bytes, right refusals, nothing left"| P["PASS"]
  C["control: today's ways to keep a file"] -.-> W
  S -.->|"under a control"| F["must FAIL: bytes differ, or files left behind"]
```

The check compares bytes that came back over HTTP from a server that never wrote them.

| How we verify | |
|---|---|
| **Goal check** | `goals/resource-files/kept-read-and-gone/` · model n/a · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | `same-bytes` every file returns over HTTP byte for byte, with its media type · `who` an org member reads an org file they didn't save; a file its owner gets is refused, on the same request, to another user, to the same user id in another org, and, for a session's file, to the same session id in another tenant · `safe` a saved SVG and HTML page arrive as downloads · `replaced` after a second save the new bytes read back and one file is stored · `gone` files were stored, then a second flow deletes the entry, or the session goes, and none is · `refused` a router declared as wiped-disk, with a local store, fails the save by its named error and adds nothing to either store · `seen` in a page using the shipped client, a PNG entry decodes, and a text entry saved by today's code still reads |
| **Input** | Random bytes per run, one file near 20 MB. Two server processes share one SQLite file and a blob store that runs as a third process, reached only through the `BlobStore` interface. Any type or size up to the limit must pass |
| **Anti-game** | Hollow passes: reading back in the process that wrote, bytes that happen to be valid text, or counting references instead of stored files. Counts what the blob store holds |
| **Controls that must fail** | `GOAL_CONTROL=as-text` (saved with today's `writeContent`) must fail `same-bytes`. `GOAL_CONTROL=kept-by-hand` (saved with today's `keepBytesForUser`, its reference put in the resource) must fail `who` and `gone`. `GOAL_CONTROL=no-disk-check` must fail `refused`. Signals that go red alongside are listed as `alsoRed` |

## What changes

![Today three plugins keep files three ways: UX Studio in its own folder, Questionnaires as base64 in a record, Document Table in a hidden conversation. After, each saves to a resource, whose content is text or a file, and the file's bytes go to the app's blob store: local disk by default, a hosted store later](figures/what-changes.svg)

Three workarounds become one path. The app chooses where files live once, in the store profile's
`blobs` slot, which exists today.

**What a plugin writes:**

```diff
+ const files = defineResourceCollection({
+   pattern: "ux-studio-files/**", scope: "user", stateSchema: fileInfo, // has defaults
+   client: { content: { read: true } },
+ });

- await mkdir(folderOf(ctx, id), { recursive: true });
- await writeFile(join(folderOf(ctx, id), "screen.webp"), bytes);
+ const screen = await ctx.resources.files.getOrCreate(`${id}/screen.webp`);
+ await screen.writeFile({ bytes, mediaType: "image/webp" });

- const bytes = await readFile(join(folderOf(ctx, id), "screen.webp"));
+ const { bytes } = await screen.readFile();
```

**And the browser:** `client.getCollectionResourceFile(sessionId, "files", "b1/screen.webp")`
answers a `Blob`, beside today's `getCollectionResourceContent`.

**Docs:** extend `concepts/resources.md` (a resource's content can be a file) and
`build/send-files-with-a-message.md` (keeping one). Add the calls and routes to
`reference/resources.md`, `reference/client.md` and `reference/http-api.md`. In
`docs/architecture/resources-and-client-data.md`, update the content section. No new page.

## How a file moves

```mermaid
flowchart LR
  W["writeFile on a resource"] --> G["one content writer"]
  G -->|"bytes"| B["blob store, owned by this resource"]
  G -->|"a one-line reference"| C["content store"]
  R["file route"] -->|"same check as content"| C
  C --> B
```

The content store keeps a short reference where the text would be, so listing a hundred
pictures loads no pictures. The route finds the resource first and the file second.

## What stays as it is

- Text content: its calls, routes, templates and stored rows.
- Attachments on a message, `fsd-blob:` references and their route. A block can save an
  attachment's bytes to a resource, which makes a copy with its own life.
- The 20 MB limit. Every picture type a message can carry still shows inline.
- Models. Tools that read content say a resource is a file and what kind; none sends its bytes.

## What's already here, and the debt

The job is *keep a file for a record*. The framework has two ways now (session attachments, files
kept for a user), so this is the third; plugins made three more. Closest: `writeContent` on
`resource`, which this extends.

| Already here | What this does with it |
|---|---|
| `resource`, `collection`: content calls, `client.content` permissions, delete, eviction, change notices | **Extends.** A file is a second kind of content under the same rules |
| `store`: the `blobs` slot and `BlobStore` | **Builds on.** No change to the interface, so a hosted store needs nothing new for this |
| `ContentStore` and its four adapters | **Leaves alone.** They still store strings |
| `attachment`: `keepBytesForUser`, `discardAttachmentsForUser` | **Leaves alone**, for files a task keeps. Its missing wiped-disk check is fixed here ([D3](DECISIONS.md#d3)) |
| [FIX-2516 ER-2](../../epics/FIX-2516/DECISIONS.md#who-owns-what): a resource holds a reference, never bytes | **Keeps** |
| [FIX-2516 ER-3](../../epics/FIX-2516/DECISIONS.md#who-owns-what): a file is served only to who can read its owner | **Keeps, and applies to resources.** For them the extra test, that the reader also uploaded it, goes ([D2](DECISIONS.md#d2)) |
| FIX-367's own proposal: bytes in `ContentStore` | **Replaced** by a reference there. [FIX-824](../FIX-824/DECISIONS.md#considered-and-dropped) already turned bytes there down |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `writeFile`, `readFile` on a resource | `writeContent`, `readContent` | Those promise text to every caller. Same slot, permissions and notices |
| A file route per content route, and its client call | `GET …/content` · `GET /blobs/:id` | The first answers JSON. The second knows sessions and users, not resources |
| A resource as a file's owner | `session:` and `user:` owners | Same field on the same record; `user:` ties a file to one flow and one person |

| The debt | |
|---|---|
| **Removes** | The save that silently loses files on a wiped-disk host. Plugins can then drop their three workarounds |
| **Adds** | A third kind of file owner. Permanent by design |
| **Leaves** | No hosted blob store ([FIX-3446](https://linear.app/fixpoint-labs/issue/FIX-3446)) · a browser can't write a file straight into a resource: it sends an attachment (images, PDF, text) or, for a spreadsheet, base64 in an action · an agent's workspace leaves file entries out, and refuses to write over one · session resources shared down a line of sessions outlive a session delete today, and so will their files · a crash or two saves at once can leave an unlisted file, removed with its resource |

**Net: up, a little,** in what people use: two calls and a route. The build is bigger than that: every
place that writes, deletes or reads content moves behind [one writer and one
reader](DECISIONS.md#decided-not-asked).

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a file kept, read and deleted
like the rest of a resource. If wrong: plugins keep building folders.

**[The debt](#whats-already-here-and-the-debt), net up a little:** two calls and a route. If
wrong: public names we have to keep.

1. **[D3](DECISIONS.md#d3) · A host that loses its disk refuses to save a file.** If wrong:
   plugins that keep files don't work on such a host until a hosted store ships.
2. **[D1](DECISIONS.md#d1) · A file is a resource's content, one each.** If wrong: apps with many
   files per record write a small loop to delete them.
3. **[D2](DECISIONS.md#d2) · Who can read or delete a file follows the resource.** If wrong: a
   file in an org resource reaches everyone in the org who can read that resource.

**Open: none.** D3 is the one to weigh.

Feature · `core`, `engine`, `client`, plus small fixes in `workspace` and `workforce` · medium · no epic
