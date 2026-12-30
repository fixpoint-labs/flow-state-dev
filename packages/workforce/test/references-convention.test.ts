/**
 * The `references/` convention, end to end: a tree on disk, the loader, the
 * install half, `hireWorkforce`, and a live execution context.
 *
 * `BR-n` / `V-n` are the issue's rule and check numbers, kept so a finding can
 * be cited by one; every case states the rule it owns, so nothing here needs a
 * second document to read.
 *
 * **Three of these were RED before this convention existed**, and they are the
 * work. Each is written as the promise, on the real path, so a green is the
 * promise holding and not the harness agreeing with itself:
 *
 * - **V3 / BR-7** — an ungranted worker reads another team's handbook. The wall
 *   has to come from where the file sits, with no filter written by the app.
 * - **V2 / BR-11** — an ungranted worker overwrites the org handbook.
 * - **V2 / BR-1** — the write STICKS: the disk body was a first-boot seed, so
 *   the file in git stopped being what anyone read.
 *
 * **Two are the regressions that would ship silently**, and they matter more
 * than the reds:
 *
 * - **V4 / BR-14** — a worker with no `resources:` key still reaches every
 *   MUTABLE resource. Tightening that while making the wall work is the
 *   cheapest way to break the rest of this wave, and it would pass every check
 *   above.
 * - **V2b / BR-19** — a row written BEFORE the move still shadows the file. The
 *   seal stops new writes and cannot evict an old one, so a fresh-tree test
 *   passes either way and hides it. This is the case that needs a tree with
 *   history, which is why it builds one.
 *
 * Bodies are asserted with `toBe`, never `toContain`. `contentFile` hands the
 * engine the raw file, frontmatter and all, so a `toContain("ORG HANDBOOK v1")`
 * passes while every prompt in the product carries a block of YAML.
 */
import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { defineFlow, defineResource, handler, type DeclaredResources } from "@flow-state-dev/core";
import type { FlowInstance, JsonObject, ResourceRef } from "@flow-state-dev/core/types";
import { createExecutionContext, localBlobStores, type StoreRegistry } from "@flow-state-dev/engine";
import { createInMemoryStores, resourceContentOf } from "@flow-state-dev/engine/host";
import { readTree } from "./read-tree";
import { discoverResourceModules } from "../src/codegen/discover-resource-modules";
import { referencesFromDocs } from "../src/references-from-docs";
import { resourcesFromDocs } from "../src/resources-from-docs";
import {
  clearShadowedReferences,
  describeShadowedReferences,
} from "../src/clear-shadowed-references";
import { mintWorkers } from "../src/hire";
import type { WorkerManifest } from "../src/manifest";
import { WORKER_REFERENCES_KEY, placeOfReference } from "../src/worker-references";
import { WORKER_RESOURCES_KEY } from "../src/worker-resources";
import { workerConfigSchema } from "../src/worker-config";
import { workerDoor } from "./worker-door";

const ORG = "org_fix1467";
const USER = "user_fix1467";
const FLOW = "desk";

const ORG_HANDBOOK = "handbook";
const ENG_HANDBOOK = "teams/engineering/handbook";
const SALES_HANDBOOK = "teams/sales/handbook";
const ENG_SCRATCH = "teams/engineering/scratch";
const ADA_NOTES = "teams/engineering/workers/ada/notes";
const BOB_NOTES = "teams/engineering/workers/bob/notes";

/**
 * A VALID engineering placement. A worker id is team-qualified,
 * `"<teamId>.<name>"` — a `/` there is unroutable — so this worker's folder is
 * `teams/engineering/workers/ada/`, and that is the place the wall is derived
 * from. A bare `"ada"` would be an org worker (`org/workers/ada/`), which has no
 * team, so it would give the own-team / sibling-team distinction nothing to be
 * distinguished FROM.
 */
const ENG_WORKER = "engineering.ada";

/**
 * The installing flow, as the migration's storage coordinate needs it.
 *
 * `isolatesOrgState: false` is the ordinary case and the one the fixtures
 * build; the isolated case has its own check below, because it addresses a
 * different bucket and getting it wrong is silent.
 */
const INSTALLED_ON = { id: ENG_WORKER, isolatesOrgState: false };

const roots: string[] = [];

/** A workforce tree on disk, read by the real loader. */
async function tree(): Promise<string> {
  const app = await fs.mkdtemp(path.join(os.tmpdir(), "fix1467-"));
  roots.push(app);
  const root = path.join(app, "workforce");
  await writeInto(root, {
    "teams/engineering/workers/ada/WORKER.md": "---\ndescription: Ada.\n---\nAda.",
    "teams/engineering/workers/bob/WORKER.md": "---\ndescription: Bob.\n---\nBob.",
    "org/references/handbook.md": doc("The org handbook", "ORG HANDBOOK v1"),
    "teams/engineering/references/handbook.md": doc("Engineering handbook", "ENGINEERING HANDBOOK v1"),
    "teams/sales/references/handbook.md": doc("Sales handbook", "SALES HANDBOOK v1"),
    "teams/engineering/workers/ada/references/notes.md": doc("Ada's notes", "ADA NOTES v1"),
    "teams/engineering/workers/bob/references/notes.md": doc("Bob's notes", "BOB NOTES v1"),
    // The mutable neighbour BR-14 is about. Unchanged by this convention.
    "teams/engineering/resources/scratch.md":
      "---\ndescription: Engineering scratchpad\nllmReadable: true\nllmWritable: true\n---\nseed",
  });
  return root;
}

const doc = (description: string, body: string): string =>
  `---\ndescription: ${description}\nllmReadable: true\n---\n${body}`;

async function writeInto(root: string, files: Record<string, string>): Promise<void> {
  for (const [rel, body] of Object.entries(files)) {
    await fs.mkdir(path.join(root, path.dirname(rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), body, "utf8");
  }
}

afterAll(async () => {
  for (const root of roots) await fs.rm(root, { recursive: true, force: true });
});

const work = handler({
  name: "desk-work",
  inputSchema: z.object({}),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: async () => ({ ok: true }),
});

function flowWith(resources: DeclaredResources) {
  return defineFlow({
    kind: FLOW,
    cardinality: "collection",
    configSchema: workerConfigSchema(),
    resources: { ...resources } as DeclaredResources,
    actions: { ...workerDoor, run: work },
  });
}

/** A worker record as the loader produces one. */
function worker(id: string, declared: Record<string, unknown> = {}): WorkerManifest {
  return { id, declared: { flow: FLOW, description: id, ...declared }, body: "" };
}

type Handle = Pick<ResourceRef<JsonObject>, "readContent" | "writeContent" | "writeFile">;

async function ctxFor(flow: FlowInstance, stores: StoreRegistry = createInMemoryStores()) {
  const ctx = await createExecutionContext({
    flow,
    actionName: "respond",
    requestId: `req_${flow.id}`,
    sessionId: `sess_${flow.id}`,
    userId: USER,
    orgId: ORG,
    stores,
  });
  return { ctx, stores };
}

/**
 * The handle, or `undefined` when the worker cannot reach that ref at all.
 *
 * `ctx.resources.get` THROWS on an unregistered accessor rather than returning
 * nothing, so "unreachable" has to be caught to be asserted on.
 */
const handleFor = (ctx: { resources: { get(k: string): unknown } }, key: string): Handle | undefined => {
  try {
    return ctx.resources.get(key) as Handle;
  } catch {
    return undefined;
  }
};

/**
 * The whole path in one call: disk → loader → both install halves → worker flow →
 * hire → a live worker.
 *
 * **No install filter.** That is the point of V3: the app hands the worker flow every
 * document and every reference it loaded, and the cross-team wall has to come
 * from somewhere else.
 */
async function workerOn(root: string, workerRecord: WorkerManifest = worker(ENG_WORKER)) {
  const documents = resourcesFromDocs((await readTree(root)).documents);
  const references = referencesFromDocs((await readTree(root)).references);
  const hired = mintWorkers([workerRecord], {
    workerFlows: { [FLOW]: flowWith({ ...documents, ...references }) as never },
    documents,
    references,
  });
  return { worker: hired[0]!, documents, references };
}

// ---------------------------------------------------------------------------
// V1 · the reader
// ---------------------------------------------------------------------------

describe("V1 · the references/ slot loads at every level (BR-1, BR-18)", () => {
  it("walks org, team and worker references/, minting into the resources namespace", async () => {
    const read = await readTree(await tree());
    expect(read.references.map((d) => d.ref).sort()).toEqual(
      [ADA_NOTES, BOB_NOTES, ENG_HANDBOOK, ORG_HANDBOOK, SALES_HANDBOOK].sort(),
    );
  });

  it("carries each record's file text, as the walk read it — the thing the install half installs", async () => {
    const root = await tree();
    const org = (await readTree(root)).references.find((d) => d.ref === ORG_HANDBOOK)!;
    expect(org.text).toBe(await fs.readFile(path.join(root, "org/references/handbook.md"), "utf8"));
  });

  it("reads only its own folder: resources/ documents are not references", async () => {
    const { references, documents } = await readTree(await tree());
    expect(references.map((d) => d.ref)).not.toContain(ENG_SCRATCH);
    expect(documents.map((d) => d.ref)).toEqual([ENG_SCRATCH]);
  });

  it("BR-18 — a folder in references/ and a non-.md file are report lines, under their folders", async () => {
    const root = await tree();
    await writeInto(root, { "org/references/handbook-folder/REFERENCE.md": doc("x", "x"), "org/references/notes.txt": "loose" });
    const { references, report } = await readTree(root);
    expect(references.map((d) => d.ref)).not.toContain("notes");
    expect(report.skipped).toEqual([
      { folder: path.join(root, "org/references/handbook-folder"), files: ["REFERENCE.md"] },
      { folder: path.join(root, "org/references"), files: ["notes.txt"] },
    ]);
  });
});

// ---------------------------------------------------------------------------
// V2 · the read path — D1
// ---------------------------------------------------------------------------

describe("V2 · a reference is read from its file and sealed (D1)", () => {
  it("BR-11 RED→GREEN — an ungranted worker CANNOT write the org handbook", async () => {
    const { worker: ada } = await workerOn(await tree());
    const { ctx } = await ctxFor(ada);
    await expect(handleFor(ctx, ORG_HANDBOOK)!.writeContent("DEFACED")).rejects.toThrow(/read-only/i);
  });

  it("BR-1 RED→GREEN — after a write is attempted, the body is still the FILE's", async () => {
    const { worker: ada } = await workerOn(await tree());
    const { ctx, stores } = await ctxFor(ada);
    await expect(handleFor(ctx, ORG_HANDBOOK)!.writeContent("DEFACED")).rejects.toThrow();

    // A fresh context over the same store — a later request, a later deploy.
    const again = await ctxFor(ada, stores);
    expect(await handleFor(again.ctx, ORG_HANDBOOK)!.readContent()).toBe("ORG HANDBOOK v1");
  });

  it("BR-1 — the body is the DOCUMENT, not the file: no frontmatter leaks through", async () => {
    const { worker: ada } = await workerOn(await tree());
    const { ctx } = await ctxFor(ada);
    const body = await handleFor(ctx, ORG_HANDBOOK)!.readContent();
    // `contentFile` hands the engine the raw bytes. Exact equality is the only
    // assertion that catches the YAML block a `toContain` would wave through.
    expect(body).toBe("ORG HANDBOOK v1");
    expect(body).not.toContain("description:");
    expect(body).not.toContain("---");
  });

  it("BR-2 — an edit in git reaches the app's next start, which reads the file again", async () => {
    const root = await tree();
    const { worker: ada } = await workerOn(root);
    const { ctx, stores } = await ctxFor(ada);
    expect(await handleFor(ctx, ORG_HANDBOOK)!.readContent()).toBe("ORG HANDBOOK v1");

    await fs.writeFile(
      path.join(root, "org/references/handbook.md"),
      doc("The org handbook", "ORG HANDBOOK v2"),
      "utf8",
    );

    // The running app serves the text the walk read at its start...
    const again = await ctxFor(ada, stores);
    expect(await handleFor(again.ctx, ORG_HANDBOOK)!.readContent()).toBe("ORG HANDBOOK v1");
    // ...and the next start reads the file again, through the walk.
    const { worker: restarted } = await workerOn(root);
    const fresh = await ctxFor(restarted, stores);
    expect(await handleFor(fresh.ctx, ORG_HANDBOOK)!.readContent()).toBe("ORG HANDBOOK v2");
  });

  it("BR-3 — and NOT mid-request: a read already in flight does not see the edit", async () => {
    const root = await tree();
    const { worker: ada } = await workerOn(root);
    const { ctx } = await ctxFor(ada);
    const handle = handleFor(ctx, ORG_HANDBOOK)!;
    expect(await handle.readContent()).toBe("ORG HANDBOOK v1");

    await fs.writeFile(
      path.join(root, "org/references/handbook.md"),
      doc("The org handbook", "ORG HANDBOOK v2"),
      "utf8",
    );

    // Pinned deliberately, and asserted rather than left unsaid: the promise is
    // "the file is the source", per request. Anything that starts asserting
    // immediacy here is promising hot reload the substrate does not offer.
    expect(await handle.readContent()).toBe("ORG HANDBOOK v1");
  });

  it("BR-12 — a reference declaring `writable:` is refused by name, at EITHER value", async () => {
    for (const value of ["true", "false"]) {
      const root = await tree();
      await fs.writeFile(
        path.join(root, "org/references/handbook.md"),
        `---\ndescription: The org handbook\nwritable: ${value}\n---\nORG HANDBOOK v1`,
        "utf8",
      );
      const refused = await readTree(root).then(() => "loaded", (err: Error) => err.message);
      expect(refused).toContain('"workforce/org/references/handbook.md"');
      expect(refused).toContain("writable");
    }
  });

  it("BR-12 — and `llmWritable:` and `render:`, the other two halves of the seal", async () => {
    for (const key of ["llmWritable: true", "render: nope"]) {
      const root = await tree();
      await fs.writeFile(
        path.join(root, "org/references/handbook.md"),
        `---\ndescription: The org handbook\n${key}\n---\nORG HANDBOOK v1`,
        "utf8",
      );
      const refused = await readTree(root).then(() => "loaded", (err: Error) => err.message);
      expect(refused).toContain('"workforce/org/references/handbook.md"');
      expect(refused).toContain(key.split(":")[0]!);
    }
  });

  it("BR-13 — a resources/ document may still declare `writable:`. The shared list did not widen", async () => {
    const root = await tree();
    await fs.writeFile(
      path.join(root, "teams/engineering/resources/scratch.md"),
      "---\ndescription: Engineering scratchpad\nwritable: false\n---\nseed",
      "utf8",
    );
    const read = await readTree(root);
    expect(read.documents[0]!.declared["writable"]).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// V2b · BR-19, the migration hole
// ---------------------------------------------------------------------------

describe("V2b · BR-19 — a row written BEFORE the move shadows the file", () => {
  /**
   * Era 1: the handbook lives under `resources/`, and something writes it.
   * Era 2: it moves to `references/` and is sealed.
   *
   * The seal stops new writes. It cannot evict the row already there, and that
   * row still wins — so the git-is-source promise does not hold for a tree with
   * history until the row is cleared. A fresh tree passes either way, which is
   * exactly why this builds one with a past.
   */
  async function treeWithHistory(
    stores: StoreRegistry = createInMemoryStores(),
    write: (handbook: Handle) => Promise<void> = (handbook) => handbook.writeContent("WRITTEN BEFORE THE MOVE"),
  ) {
    const app = await fs.mkdtemp(path.join(os.tmpdir(), "fix1467-hist-"));
    roots.push(app);
    const root = path.join(app, "workforce");

    // Era 1 — mutable, under resources/.
    await writeInto(root, {
      "org/resources/handbook.md": doc("The org handbook", "ORG HANDBOOK v1"),
    });
    const documents = resourcesFromDocs((await readTree(root)).documents);
    const before = mintWorkers([worker(ENG_WORKER)], {
      workerFlows: { [FLOW]: flowWith(documents) as never },
      documents,
    });
    const era1 = await ctxFor(before[0]!, stores);
    await write(handleFor(era1.ctx, ORG_HANDBOOK)!);

    // Era 2 — the file moves into references/ and is sealed.
    await fs.rm(path.join(root, "org/resources/handbook.md"));
    await writeInto(root, {
      "org/references/handbook.md": doc("The org handbook", "ORG HANDBOOK v1"),
    });
    return { root, stores };
  }

  it("the hole is real — sealing alone leaves the stale row serving forever", async () => {
    const { root, stores } = await treeWithHistory();
    const { worker: ada } = await workerOn(root);
    const { ctx } = await ctxFor(ada, stores);
    // Not an aspiration: this is what a `git mv` on its own buys. The next case
    // is what makes it wrong.
    expect(await handleFor(ctx, ORG_HANDBOOK)!.readContent()).toBe("WRITTEN BEFORE THE MOVE");
  });

  it("RED→GREEN — after the migration the file wins, and it says what it cleared", async () => {
    const { root, stores } = await treeWithHistory();
    const { worker: ada, references } = await workerOn(root);

    const result = await clearShadowedReferences({
      references,
      orgId: ORG,
      content: resourceContentOf(stores),
      installedOn: INSTALLED_ON,
    });

    // Observable, not silent: the migration names the ref it unshadowed and
    // hands back the body that had been served in the file's place.
    expect(result.checked).toEqual([ORG_HANDBOOK]);
    expect(result.cleared).toEqual([
      { ref: ORG_HANDBOOK, shadowedContent: "WRITTEN BEFORE THE MOVE" },
    ]);

    expect(result.dryRun).toBe(false);
    expect(describeShadowedReferences(result)).toContain("have been cleared");

    const { ctx } = await ctxFor(ada, stores);
    expect(await handleFor(ctx, ORG_HANDBOOK)!.readContent()).toBe("ORG HANDBOOK v1");
  });

  it("clears a row whose content is a file, says which file, and leaves none stored", async () => {
    const blobRoot = await fs.mkdtemp(path.join(os.tmpdir(), "fix1467-blobs-"));
    roots.push(blobRoot);
    const { blobs } = await localBlobStores({ rootDir: blobRoot }).resolve({} as never);
    const { root, stores } = await treeWithHistory({ ...createInMemoryStores(), blobs }, (handbook) =>
      handbook.writeFile({ bytes: new Uint8Array([1, 2, 3]), mediaType: "application/pdf", filename: "handbook.pdf" })
    );
    const { references } = await workerOn(root);
    const bodies = async () => (await fs.readdir(blobRoot)).filter((name) => name.endsWith(".bin"));
    expect(await bodies()).toHaveLength(1);

    const result = await clearShadowedReferences({
      references,
      orgId: ORG,
      content: resourceContentOf(stores),
      installedOn: INSTALLED_ON,
    });

    expect(result.cleared).toEqual([{ ref: ORG_HANDBOOK, shadowedContent: "[file handbook.pdf, application/pdf, 3 bytes]" }]);
    expect(await bodies()).toEqual([]);
  });

  it("dryRun reports the same finding and changes nothing", async () => {
    const { root, stores } = await treeWithHistory();
    const { worker: ada, references } = await workerOn(root);

    const result = await clearShadowedReferences({
      references,
      orgId: ORG,
      content: resourceContentOf(stores),
      installedOn: INSTALLED_ON,
      dryRun: true,
    });
    expect(result.cleared.map((r) => r.ref)).toEqual([ORG_HANDBOOK]);
    // The result says it was a preview, and the sentence an operator reads says
    // WOULD. A preview that claims completion is worse than no preview: it is
    // read as a finished migration and the stale body stays live.
    expect(result.dryRun).toBe(true);
    const sentence = describeShadowedReferences(result);
    expect(sentence).toContain("dry run");
    expect(sentence).toContain("WOULD be cleared");
    expect(sentence).not.toContain("have been cleared");

    const { ctx } = await ctxFor(ada, stores);
    expect(await handleFor(ctx, ORG_HANDBOOK)!.readContent()).toBe("WRITTEN BEFORE THE MOVE");
  });

  it("is idempotent, and a clean tree reports nothing cleared", async () => {
    const root = await tree();
    const { references } = await workerOn(root);
    const stores = createInMemoryStores();

    const first = await clearShadowedReferences({
      references,
      orgId: ORG,
      content: resourceContentOf(stores),
      installedOn: INSTALLED_ON,
    });
    expect(first.cleared).toEqual([]);
    expect(first.checked.length).toBe(5);

    const second = await clearShadowedReferences({
      references,
      orgId: ORG,
      content: resourceContentOf(stores),
      installedOn: INSTALLED_ON,
    });
    expect(second.cleared).toEqual([]);
  });

  it("never touches a resources/ document's row — the mutable path keeps its history", async () => {
    const root = await tree();
    const { worker: ada, references } = await workerOn(root);
    const { ctx, stores } = await ctxFor(ada);
    await handleFor(ctx, ENG_SCRATCH)!.writeContent("scratch edit");

    await clearShadowedReferences({
      references,
      orgId: ORG,
      content: resourceContentOf(stores),
      installedOn: INSTALLED_ON,
    });

    const again = await ctxFor(ada, stores);
    expect(await handleFor(again.ctx, ENG_SCRATCH)!.readContent()).toBe("scratch edit");
  });
});

// ---------------------------------------------------------------------------
// V3 · the derived wall — D2
// ---------------------------------------------------------------------------

describe("V3 · the wall comes from the tree, with no filter written by the app (D2)", () => {
  it("BR-1 — an ungranted worker reads the org's references and its own team's", async () => {
    const { worker: ada } = await workerOn(await tree());
    const { ctx } = await ctxFor(ada);
    expect(await handleFor(ctx, ORG_HANDBOOK)!.readContent()).toBe("ORG HANDBOOK v1");
    expect(await handleFor(ctx, ENG_HANDBOOK)!.readContent()).toBe("ENGINEERING HANDBOOK v1");
  });

  it("BR-7 RED→GREEN — and CANNOT read another team's, with no install filter", async () => {
    const { worker: ada } = await workerOn(await tree());
    const { ctx } = await ctxFor(ada);
    // Not an empty read and not a null body: the ref is not reachable at all.
    expect(handleFor(ctx, SALES_HANDBOOK)).toBeUndefined();
  });

  it("BR-1 — its own worker folder is reachable", async () => {
    const { worker: ada } = await workerOn(await tree());
    const { ctx } = await ctxFor(ada);
    expect(await handleFor(ctx, ADA_NOTES)!.readContent()).toBe("ADA NOTES v1");
  });

  it("BR-9 — a SIBLING worker's folder on the same team is not", async () => {
    const { worker: ada } = await workerOn(await tree());
    const { ctx } = await ctxFor(ada);
    // The walk inherits downward only. A sibling's folder is not above anyone.
    expect(handleFor(ctx, BOB_NOTES)).toBeUndefined();
  });

  it("BR-10 — width comes from the tree: moving the file up reaches both teams", async () => {
    const root = await tree();
    // The sales handbook moves to the org level. Nothing else changes — no
    // grant, no install-side override, because there is none to write.
    await fs.rm(path.join(root, "teams/sales/references/handbook.md"));
    await writeInto(root, { "org/references/company.md": doc("Company-wide", "COMPANY v1") });

    for (const workerId of ["engineering.ada", "sales.sam"]) {
      const { worker: hired } = await workerOn(root, worker(workerId));
      const { ctx } = await ctxFor(hired);
      expect(await handleFor(ctx, "company")!.readContent()).toBe("COMPANY v1");
    }
  });

  it("BR-4 — a `references:` list narrows within the wall", async () => {
    const { worker: ada } = await workerOn(
      await tree(),
      worker(ENG_WORKER, { [WORKER_REFERENCES_KEY]: [ENG_HANDBOOK] }),
    );
    const { ctx } = await ctxFor(ada);
    expect(await handleFor(ctx, ENG_HANDBOOK)!.readContent()).toBe("ENGINEERING HANDBOOK v1");
    expect(handleFor(ctx, ORG_HANDBOOK)).toBeUndefined();
  });

  it("BR-4 / BP-031 — and can never widen past it: naming a sibling team refuses", async () => {
    await expect(
      workerOn(await tree(), worker(ENG_WORKER, { [WORKER_REFERENCES_KEY]: [SALES_HANDBOOK] })),
    ).rejects.toThrow(/cannot add one from outside|is not a reference/i);
  });

  it("BR-5 — present-and-empty is restricted to nothing, and is not absent", async () => {
    const { worker: ada } = await workerOn(
      await tree(),
      worker(ENG_WORKER, { [WORKER_REFERENCES_KEY]: [] }),
    );
    const { ctx } = await ctxFor(ada);
    expect(handleFor(ctx, ORG_HANDBOOK)).toBeUndefined();
    expect(handleFor(ctx, ENG_HANDBOOK)).toBeUndefined();
    // …and the mutable neighbour is untouched by a references: key.
    expect(await handleFor(ctx, ENG_SCRATCH)!.readContent()).toBe("seed");
  });

  it("BR-6 — a ref matching no file refuses at hire, naming it", async () => {
    await expect(
      workerOn(await tree(), worker(ENG_WORKER, { [WORKER_REFERENCES_KEY]: ["teams/engineering/hanbdook"] })),
    ).rejects.toThrow(/hanbdook/);
  });

  it("a malformed `references:` refuses rather than resolving to nothing", async () => {
    await expect(
      workerOn(await tree(), worker(ENG_WORKER, { [WORKER_REFERENCES_KEY]: "teams/engineering/handbook" })),
    ).rejects.toThrow(/is a LIST/);
  });
});

// ---------------------------------------------------------------------------
// V4 · the second path (BP-035) — BR-14, the regression that must not happen
// ---------------------------------------------------------------------------

describe("V4 · BR-14 — the mutable path is untouched", () => {
  it("a worker with NO `resources:` key still reaches every mutable resource", async () => {
    const { worker: ada } = await workerOn(await tree());
    const { ctx } = await ctxFor(ada);
    // A `resources:` grant is optional NARROWING, never a precondition for
    // reach. Breaking this breaks every app in the monorepo, and it would pass
    // every reference check above.
    expect(await handleFor(ctx, ENG_SCRATCH)!.readContent()).toBe("seed");
  });

  it("…and can still WRITE it. The wall seals references, not resources", async () => {
    const { worker: ada } = await workerOn(await tree());
    const { ctx, stores } = await ctxFor(ada);
    await handleFor(ctx, ENG_SCRATCH)!.writeContent("scratch edit");
    const again = await ctxFor(ada, stores);
    expect(await handleFor(again.ctx, ENG_SCRATCH)!.readContent()).toBe("scratch edit");
  });

  it("a mutable resource is NOT walled by the tree — a sibling team's stays reachable", async () => {
    const root = await tree();
    await writeInto(root, {
      "teams/sales/resources/pipeline.md": doc("Sales pipeline", "pipeline seed"),
    });
    const { worker: ada } = await workerOn(root);
    const { ctx } = await ctxFor(ada);
    // Deliberate, and the boundary of this change: D2 derives a wall for
    // REFERENCES. Tightening the mutable path is a different decision with a
    // different blast radius, and this spec does not make it.
    expect(await handleFor(ctx, "teams/sales/pipeline")!.readContent()).toBe("pipeline seed");
  });

  it("#1943's `resources:` narrowing still works, alongside the wall", async () => {
    const { worker: ada } = await workerOn(
      await tree(),
      worker(ENG_WORKER, { [WORKER_RESOURCES_KEY]: [ENG_SCRATCH] }),
    );
    const { ctx } = await ctxFor(ada);
    expect(await handleFor(ctx, ENG_SCRATCH)!.readContent()).toBe("seed");
    // The wall still applies to the references beside it.
    expect(handleFor(ctx, SALES_HANDBOOK)).toBeUndefined();
    expect(await handleFor(ctx, ORG_HANDBOOK)!.readContent()).toBe("ORG HANDBOOK v1");
  });

  it("an app with no references/ folder reaches every document, including a sibling team's", async () => {
    const app = await fs.mkdtemp(path.join(os.tmpdir(), "fix1467-noref-"));
    roots.push(app);
    const root = path.join(app, "workforce");
    await writeInto(root, {
      "teams/engineering/resources/scratch.md": doc("Scratch", "seed"),
      "teams/sales/resources/pipeline.md": doc("Sales pipeline", "pipeline seed"),
      "org/resources/coc.md": doc("Code of conduct", "coc seed"),
    });
    const documents = resourcesFromDocs((await readTree(root)).documents);
    const hired = mintWorkers([worker(ENG_WORKER)], {
      workerFlows: { [FLOW]: flowWith(documents) as never },
      documents,
    });
    const { ctx } = await ctxFor(hired[0]!);

    // The whole map, cross-team included, exactly as before this convention
    // existed. Asserted as reach rather than as "no map was passed", because
    // reach is the thing an app would lose and a minted worker's `resources`
    // is the worker flow's merged map either way.
    for (const [ref, body] of [
      [ENG_SCRATCH, "seed"],
      ["teams/sales/pipeline", "pipeline seed"],
      ["coc", "coc seed"],
    ] as const) {
      expect(await handleFor(ctx, ref)!.readContent()).toBe(body);
    }
  });
});

// ---------------------------------------------------------------------------
// BR-15 · one basename, two slots
// ---------------------------------------------------------------------------

describe("BR-15 · a ref claimed by both slots is refused at both doors", () => {
  it("the app refuses to start, naming both paths", async () => {
    const root = await tree();
    await writeInto(root, {
      "org/resources/handbook.md": doc("The org handbook", "a second handbook"),
    });
    const refused = await readTree(root).then(() => "loaded", (err: Error) => err.message);
    expect(refused).toContain("both claim the ref");
    expect(refused).toContain("org/references/handbook.md");
    expect(refused).toContain("org/resources/handbook.md");
  });

  it("the codegen door refuses a resources/ MODULE colliding with a references/ document", async () => {
    const root = await tree();
    // Same level, same basename, different slot — one ref between them, and a
    // directory apart, so the within-folder listing cannot see the pair.
    await writeInto(root, { "org/resources/handbook.ts": "export default {};\n" });
    const found = await discoverResourceModules(root);
    const collision = found.problems.find((p) => p.includes("cannot share a ref"));
    expect(collision).toBeDefined();
    expect(collision).toContain("org/resources/handbook.ts");
    // Names the file that actually claims the ref, not a resources/ path that
    // does not exist.
    expect(collision).toContain("org/references/handbook.md");
  });

  it("hireWorkforce throws for a hand-built catalog that never passed the loader", () => {
    const shared = defineResource({
      ref: ORG_HANDBOOK,
      scope: "org",
      stateSchema: z.object({}).passthrough(),
      default: {},
      content: "x",
    });
    expect(() =>
      mintWorkers([worker(ENG_WORKER)], {
        workerFlows: { [FLOW]: flowWith({ [ORG_HANDBOOK]: shared }) as never },
        documents: { [ORG_HANDBOOK]: shared },
        references: { [ORG_HANDBOOK]: shared },
      }),
    ).toThrow(/both a document and a reference/);
  });
});

// ---------------------------------------------------------------------------
// BR-16 / BR-17 · migration coexistence
// ---------------------------------------------------------------------------

describe("BR-16 / BR-17 · both folders at one level, each by its own rules", () => {
  it("a tree with references/ and resources/ side by side reads both", async () => {
    const root = await tree();
    await writeInto(root, {
      "teams/engineering/resources/scratch.md": doc("Scratch", "seed"),
      "teams/engineering/references/handbook.md": doc("Engineering handbook", "ENGINEERING HANDBOOK v1"),
    });
    const { worker: ada } = await workerOn(root);
    const { ctx, stores } = await ctxFor(ada);

    // The reference: sealed, served from the file.
    await expect(handleFor(ctx, ENG_HANDBOOK)!.writeContent("x")).rejects.toThrow(/read-only/i);
    // The document beside it: writable, and the row becomes the source.
    await handleFor(ctx, ENG_SCRATCH)!.writeContent("evolved");
    const again = await ctxFor(ada, stores);
    expect(await handleFor(again.ctx, ENG_SCRATCH)!.readContent()).toBe("evolved");
    expect(await handleFor(again.ctx, ENG_HANDBOOK)!.readContent()).toBe("ENGINEERING HANDBOOK v1");
  });
});

// ---------------------------------------------------------------------------
// The wall's two bypasses, both asserted as the NEGATIVE
// ---------------------------------------------------------------------------

describe("the wall places a reference by its minted ref, not by its accessor key", () => {
  /**
   * An app may expose one definition under a second key. The alias is still the
   * engineering handbook, but its KEY is a single segment — which reads as an
   * org-level ref, and would hand a team's handbook to every worker in the
   * company. Asserted as the negative, because a happy-path check would have
   * stayed green straight through this.
   */
  async function withAlias(workerId: string) {
    const root = await tree();
    const documents = resourcesFromDocs((await readTree(root)).documents);
    const references = referencesFromDocs((await readTree(root)).references);
    const aliased: DeclaredResources = {
      ...references,
      // A single-segment alias of a TEAM document — the widening shape.
      companyHandbook: references[ENG_HANDBOOK]!,
    };
    const hired = mintWorkers([worker(workerId)], {
      workerFlows: { [FLOW]: flowWith({ ...documents, ...aliased }) as never },
      documents,
      references: aliased,
    });
    return await ctxFor(hired[0]!);
  }

  it("RED→GREEN — a sibling team's worker cannot reach an aliased engineering handbook", async () => {
    const { ctx } = await withAlias("sales.sam");
    expect(handleFor(ctx, "companyHandbook")).toBeUndefined();
  });

  it("…and the team's own worker still can, so the wall narrowed rather than broke", async () => {
    const { ctx } = await withAlias(ENG_WORKER);
    expect(await handleFor(ctx, "companyHandbook")!.readContent()).toBe(
      "ENGINEERING HANDBOOK v1",
    );
  });

  it("an entry with no minted ref to place is unreachable, not org-wide", () => {
    // The safer reading. A definition this module cannot locate is denied, not
    // published to everyone — the direction a permission boundary must fail in.
    expect(placeOfEntryIsUnplaceable()).toBe(true);
  });
});

/** A hand-built entry carrying no `ref`, as an odd catalog might hold. */
function placeOfEntryIsUnplaceable(): boolean {
  // Exercised through the exported placer: a ref that is not a shape the
  // convention mints has no place, and the wall reads "no place" as "no reach".
  return placeOfReference("teams/only-two") === undefined;
}

describe("a reserved path segment is still a legal document name", () => {
  // `teams` and `workers` are both reserved segments AND names `validateSegment`
  // admits, so `org/references/teams.md` mints the bare ref `teams`. Reading
  // that as a broken `teams/` path made an ordinary org document reach nobody.
  // Handled as a class — length decides the shape, never the spelling.
  it.each(["teams", "workers"])(
    "RED→GREEN — an org reference named %s reaches every worker",
    async (name) => {
      const root = await tree();
      await writeInto(root, {
        [`org/references/${name}.md`]: doc(`An org document named ${name}`, `ORG ${name} v1`),
      });
      const { worker: ada } = await workerOn(root);
      const { ctx } = await ctxFor(ada);
      expect(await handleFor(ctx, name)!.readContent()).toBe(`ORG ${name} v1`);
    },
  );

  it("and the structural readings still hold beside them", () => {
    expect(placeOfReference("teams/eng/handbook")).toEqual({ team: "eng", worker: undefined });
    expect(placeOfReference("teams/eng/workers")).toEqual({ team: "eng", worker: undefined });
    expect(placeOfReference("teams/eng/workers/ada/notes")).toEqual({
      team: "eng",
      worker: "ada",
    });
    expect(placeOfReference("workers/ada/notes")).toEqual({ team: undefined, worker: "ada" });
  });
});

describe("a reference cannot isolate itself", () => {
  it("`flowIsolation` is refused, which is what keeps the migration's bucket knowable", async () => {
    const root = await tree();
    await fs.writeFile(
      path.join(root, "org/references/handbook.md"),
      "---\ndescription: The org handbook\nflowIsolation: true\n---\nORG HANDBOOK v1",
      "utf8",
    );
    const refused = await readTree(root).then(() => "loaded", (err: Error) => err.message);
    expect(refused).toContain('"workforce/org/references/handbook.md"');
    expect(refused).toContain("flowIsolation");
  });

  it("a resources/ document may still declare it — the shared list did not widen", async () => {
    const root = await tree();
    await fs.writeFile(
      path.join(root, "teams/engineering/resources/scratch.md"),
      "---\ndescription: Scratch\nflowIsolation: true\n---\nseed",
      "utf8",
    );
    const read = await readTree(root);
    expect(read.documents[0]!.declared["flowIsolation"]).toBe(true);
  });
});

describe("the migration addresses the right bucket, or refuses", () => {
  it("an isolated org scope is a DIFFERENT bucket, and the migration uses it", async () => {
    const root = await tree();
    const { references } = await workerOn(root);
    const stores = createInMemoryStores();
    const isolated = { id: ENG_WORKER, isolatesOrgState: true };

    // A row written where an isolated flow would store it.
    await stores.content.set("org", `${ORG}:${isolated.id}`, ORG_HANDBOOK, "WRITTEN BEFORE");

    // Addressed as non-isolated, the row is invisible — the silent-miss shape.
    const missed = await clearShadowedReferences({
      references,
      orgId: ORG,
      content: resourceContentOf(stores),
      installedOn: INSTALLED_ON,
    });
    expect(missed.cleared).toEqual([]);

    // Told the truth about the flow, it finds and clears it.
    const found = await clearShadowedReferences({
      references,
      orgId: ORG,
      content: resourceContentOf(stores),
      installedOn: isolated,
    });
    expect(found.scopeId).toBe(`${ORG}:${isolated.id}`);
    expect(found.cleared.map((r) => r.ref)).toEqual([ORG_HANDBOOK]);
    expect(await stores.content.get("org", `${ORG}:${isolated.id}`, ORG_HANDBOOK)).toBeUndefined();
  });

  it("refuses loudly for an id the engine would escape, rather than reading the wrong cell", async () => {
    const root = await tree();
    const { references } = await workerOn(root);
    const stores = createInMemoryStores();

    await expect(
      clearShadowedReferences({
        references,
        orgId: "org:weird",
        content: resourceContentOf(stores),
        installedOn: INSTALLED_ON,
      }),
    ).rejects.toThrow(/Cannot address/i);

    // The flow id is the other component of an isolated bucket, so it is
    // checked too — but only when it is actually part of the key.
    await expect(
      clearShadowedReferences({
        references,
        orgId: ORG,
        content: resourceContentOf(stores),
        installedOn: { id: "kind:worker", isolatesOrgState: true },
      }),
    ).rejects.toThrow(/flow id/i);

    // …and not when it is not: a colon in an id nothing joins is harmless.
    const fine = await clearShadowedReferences({
      references,
      orgId: ORG,
      content: resourceContentOf(stores),
      installedOn: { id: "kind:worker", isolatesOrgState: false },
    });
    expect(fine.scopeId).toBe(ORG);
  });
});


// ---------------------------------------------------------------------------
// The wall's own off-switch: forgetting to hand it the catalog
// ---------------------------------------------------------------------------

describe("the wall cannot be turned off by omission", () => {
  /**
   * An app spreads `referencesFromDocs(...)` into its flow but forgets to pass
   * the same map to `hireWorkforce` as `references`.
   *
   * D1 survives that — the seal rides on the definition, so the files stay
   * read-only and still read from disk. **D2 does not.** Nothing is recognised
   * as a reference, so the wall applies to nothing and every worker reaches every
   * team's handbook.
   *
   * That is this convention's own problem statement one level up: the wall it
   * exists to derive would be back to a line the app has to remember, and its
   * absence would be as silent as the filter's was. Refused instead, naming the
   * option, the same way the migration refuses an address it cannot compute.
   */
  async function hireWithoutCatalog(workerRecord = worker(ENG_WORKER)) {
    const root = await tree();
    const documents = resourcesFromDocs((await readTree(root)).documents);
    const references = referencesFromDocs((await readTree(root)).references);
    return mintWorkers([workerRecord], {
      workerFlows: { [FLOW]: flowWith({ ...documents, ...references }) as never },
      documents,
      // `references` deliberately NOT passed. This is the whole case.
    });
  }

  it("RED→GREEN — refuses rather than hiring a worker with no wall", async () => {
    await expect(hireWithoutCatalog()).rejects.toThrow(/references/);
  });

  it("the refusal names the option the app is missing, so it is actionable", async () => {
    await expect(hireWithoutCatalog()).rejects.toThrow(/hireWorkforce/);
  });

  it("a PARTIAL catalog is refused too — the hole is the same size", async () => {
    const root = await tree();
    const documents = resourcesFromDocs((await readTree(root)).documents);
    const all = referencesFromDocs((await readTree(root)).references);
    // Everything except the sales handbook, which would then be walled by
    // nothing and reachable by every worker.
    const partial = Object.fromEntries(
      Object.entries(all).filter(([ref]) => ref !== SALES_HANDBOOK),
    );
    expect(() =>
      mintWorkers([worker(ENG_WORKER)], {
        workerFlows: { [FLOW]: flowWith({ ...documents, ...all }) as never },
        documents,
        references: partial,
      }),
    ).toThrow(new RegExp(SALES_HANDBOOK));
  });

  it("an app with no references at all is untouched — no catalog, no refusal", async () => {
    const app = await fs.mkdtemp(path.join(os.tmpdir(), "fix1467-none-"));
    roots.push(app);
    const root = path.join(app, "workforce");
    await writeInto(root, {
      "teams/engineering/resources/scratch.md": doc("Scratch", "seed"),
    });
    const documents = resourcesFromDocs((await readTree(root)).documents);
    const hired = mintWorkers([worker(ENG_WORKER)], {
      workerFlows: { [FLOW]: flowWith(documents) as never },
      documents,
    });
    const { ctx } = await ctxFor(hired[0]!);
    expect(await handleFor(ctx, ENG_SCRATCH)!.readContent()).toBe("seed");
  });
});

describe("an org worker's own references/ reach that worker alone", () => {
  it("an org WORKER's references/ sits beside the org level, not above a team worker", async () => {
    const root = await tree();
    await writeInto(root, {
      "org/workers/build/WORKER.md": "---\ndescription: Build.\n---\nBuild.",
      "org/workers/build/references/runbook.md": doc("Build runbook", "BUILD RUNBOOK v1"),
    });
    const { worker: ada } = await workerOn(root);
    const { ctx } = await ctxFor(ada);
    expect(handleFor(ctx, "workers/build/runbook")).toBeUndefined();
  });

  it("the org worker at that folder reads it, with the org's, and no team's", async () => {
    const root = await tree();
    await writeInto(root, {
      "org/workers/build/WORKER.md": "---\ndescription: Build.\n---\nBuild.",
      "org/workers/build/references/runbook.md": doc("Build runbook", "BUILD RUNBOOK v1"),
    });
    const { worker: build } = await workerOn(root, worker("build"));
    const { ctx } = await ctxFor(build);
    expect(await handleFor(ctx, "workers/build/runbook")!.readContent()).toBe("BUILD RUNBOOK v1");
    expect(await handleFor(ctx, ORG_HANDBOOK)!.readContent()).toBe("ORG HANDBOOK v1");
    // An org worker has no team: no team's folder is above it.
    expect(handleFor(ctx, ENG_HANDBOOK)).toBeUndefined();
    expect(handleFor(ctx, ADA_NOTES)).toBeUndefined();
  });

  it("another org worker does not read it", async () => {
    const root = await tree();
    await writeInto(root, {
      "org/workers/build/WORKER.md": "---\ndescription: Build.\n---\nBuild.",
      "org/workers/build/references/runbook.md": doc("Build runbook", "BUILD RUNBOOK v1"),
    });
    const { worker: deploy } = await workerOn(root, worker("deploy"));
    const { ctx } = await ctxFor(deploy);
    expect(handleFor(ctx, "workers/build/runbook")).toBeUndefined();
    expect(await handleFor(ctx, ORG_HANDBOOK)!.readContent()).toBe("ORG HANDBOOK v1");
  });
});

