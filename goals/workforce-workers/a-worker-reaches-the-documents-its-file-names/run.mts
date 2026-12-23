/**
 * Goal check — a worker's model reaches the documents its own file names, and
 * nothing else, on one shared copy of its flow.
 *
 * One workforce tree, read by the real loader. Three workers on one flow,
 * registered once: one granting a document read-only, one granting another
 * `rw`, and one naming no documents at all. Each opens a session on the one
 * copy, created naming it, and runs core's model-facing document tools (list,
 * read, write, search, the discovery door) and an app tool built on core's
 * lookup, as its model would. What each reached is graded off what the tools
 * answered.
 *
 * Real path, no mocking, no model. See goal.md for the contract.
 *
 * Built on the goal DSL: setup boots the tree and opens a session per worker on
 * the one copy; legs a–f are goal.md's (a)–(f), each under its own tags.
 *
 * Run: pnpm tsx goals/workforce-workers/a-worker-reaches-the-documents-its-file-names/run.mts
 * Control: GOAL_CONTROL=no-visibility-rule (the flow sets no rule) must FAIL
 * `b:lists-second`: the first worker's model lists the second's document.
 */
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import { workerFlow } from "@flow-state-dev/workforce";
import { join } from "node:path";
import { fixtureDir, installWorkers, loadFixture, readTree, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { DESK_FLOW, buildDesk } from "./fixtures/flows";
import { errorText } from "@flow-state-dev/core/helpers";

type SeatFixture = { id: string; reaches: string[]; writes: string[] };
type Fixture = {
  userId: string;
  note: string;
  documents: string[];
  store: string;
  seats: { lead: SeatFixture; cfo: SeatFixture; chief: SeatFixture };
  control: { dir: string; id: string; ref: string };
};

stripIntentOverrides();

const fixture = loadFixture<Fixture>(import.meta.url);
const workers = [fixture.seats.lead, fixture.seats.cfo, fixture.seats.chief];
const tree = (name: string): string => join(fixtureDir(import.meta.url), name);
/** A document's uri, as core's tools name it: every document is org-scoped. */
const uri = (ref: string): string => `org/${ref}`;
const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort();
const same = (a: readonly string[], b: readonly string[]): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
/** The documents among `uris`, as refs. */
const documentsIn = (uris: readonly string[]): string[] =>
  sorted(uris.filter((u) => fixture.documents.some((ref) => uri(ref) === u)).map((u) => u.slice("org/".length)));

/** What the kit reads of `root`, and the copies it serves over it, as an app's start does. */
async function boot(root: string, control: string) {
  const declared = await readTree(root);
  const { copies } = await installWorkers(root, {
    [DESK_FLOW]: workerFlow((installation) => buildDesk(installation, { withoutRule: control === "no-visibility-rule" })),
  });
  return { declared, copies };
}

await goal("workforce-workers › a seat reaches the documents its file names", { model: "n/a" })
  .control("no-visibility-rule", { mustFail: ["b:lists-second"], alsoRed: ["b:grants", "c:read", "c:found", "c:wrote", "d:writes", "e:distinct"] })
  .setup(async ({ control, defer }) => {
    // A file the kit can't read refuses here, as it stops an app's start.
    const { declared, copies } = await boot(tree("workforce"), control);
    const desks = copies.filter((copy) => copy.kind === DESK_FLOW);
    const desk = desks[0] as FlowInstance;
    const state = createFlowState({
      flows: copies,
      stores: { default: { primary: inMemoryStores() } },
    } as never);
    defer(() => state.dispose());
    const runtime = await state.getRuntime();
    const router = await state.getRouter();

    /** Open a session on the one desk copy, naming `worker`. */
    const open = async (worker: string): Promise<string> => {
      const sessionId = `s_${worker.replace(/\W/g, "_")}`;
      const path = [DESK_FLOW, "sessions"];
      const res = await router.POST(
        new Request(`http://goal/api/flows/${path.join("/")}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ userId: fixture.userId, sessionId, state: { workerId: worker } }),
        }),
        { params: { path } },
      );
      if (res.status !== 201) throw new Error(`the session naming "${worker}" was not created: ${res.status} ${await res.text()}`);
      return sessionId;
    };
    /** Run one of the copy's tools in `sessionId`, as its worker's model would. */
    const tool = async (sessionId: string, actionName: string, input: unknown) => {
      const result = await runAction({
        orgId: DEFAULT_ORG_ID,
        flow: desk,
        actionName,
        input,
        userId: fixture.userId,
        sessionId,
        stores: runtime.stores,
        runtimeConfig: { ...runtime.runtimeConfig, logger: silentLogger },
      });
      const error = result.error as { message?: unknown } | undefined;
      return { output: result.output as any, error: error === undefined ? undefined : String(error.message ?? error) };
    };

    const seen: Record<string, string[]> = {};
    const sessions: Record<string, string> = {};
    for (const worker of workers) sessions[worker.id] = await open(worker.id);
    return { declared, copies, desks, tool, seen, sessions };
  })
  .leg("a", "the workforce kit reads the tree; one copy of the flow runs every worker", ({ declared, copies, desks, fail }) => {
    if (!same(declared.workers.map((w) => w.id), workers.map((w) => w.id))) {
      fail("workers", `the tree produced workers ${JSON.stringify(declared.workers.map((w) => w.id))}, wanted ${JSON.stringify(workers.map((w) => w.id))}`);
    }
    if (!same(declared.documents.map((d) => d.ref), fixture.documents)) {
      fail("documents", `the tree produced documents ${JSON.stringify(declared.documents.map((d) => d.ref))}, wanted ${JSON.stringify(fixture.documents)}`);
    }
    if (desks.length !== 1 || desks[0]!.id !== DESK_FLOW) {
      fail("one-copy", `${desks.length} copies of "${DESK_FLOW}" registered (${desks.map((c) => c.id).join(", ")}), wanted one, at its kind`);
    }
    if (copies.some((copy) => workers.some((w) => w.id === copy.id))) fail("not-at-worker", "a copy was registered at a worker's id");
  })
  .leg("b", "each worker's model lists, globs, greps and discovers exactly the documents its own file grants", async ({ tool, seen, sessions, fail }) => {
    for (const worker of workers) {
      const sessionId = sessions[worker.id]!;
      const listed = await tool(sessionId, "read", {});
      const globbed = await tool(sessionId, "glob", {});
      const grepped = await tool(sessionId, "grep", { pattern: "#" });
      const discovered = await tool(sessionId, "discover", {});
      for (const [name, answered] of Object.entries({ listed, globbed, grepped, discovered })) {
        if (answered.error !== undefined) fail("tool", `${worker.id}: ${name} failed: ${answered.error}`);
      }
      const lists = documentsIn(listed.output?.uris ?? []);
      seen[worker.id] = lists;
      const views: Record<string, string[]> = {
        lists,
        "glob finds": documentsIn(globbed.output?.uris ?? []),
        "grep finds": documentsIn((grepped.output?.matches ?? []).map((m: { uri: string }) => m.uri)),
        "discover names": fixture.documents.filter((ref) => JSON.stringify(discovered.output ?? {}).includes(uri(ref))),
      };
      for (const [view, refs] of Object.entries(views)) {
        if (!same(refs, worker.reaches)) {
          fail("grants", `${worker.id}'s model ${view} ${JSON.stringify(refs)}, its file grants ${JSON.stringify(worker.reaches)}`);
        }
      }
      // The control's named assertion: the first worker's model must not list the second's document.
      if (worker === workers[0]) {
        const theirs = workers[1]!.reaches.filter((ref) => !worker.reaches.includes(ref));
        const leaked = lists.filter((ref) => theirs.includes(ref));
        if (leaked.length > 0) fail("lists-second", `the first worker's model lists the second's document: ${worker.id} lists ${JSON.stringify(leaked)}`);
      }
    }
  })
  .leg("c", "a document it isn't granted answers as one that doesn't exist", async ({ tool, sessions, fail }) => {
    const missing = "org/no-such-document";
    for (const worker of workers) {
      const sessionId = sessions[worker.id]!;
      for (const ref of fixture.documents) {
        const read = await tool(sessionId, "read", { uri: uri(ref) });
        const peeked = await tool(sessionId, "peek", { uri: uri(ref) });
        if (worker.reaches.includes(ref)) {
          if (read.error !== undefined || typeof read.output?.content !== "string") fail("reads-granted", `${worker.id} can't read ${ref}, which its file grants: ${read.error}`);
          if (peeked.output?.found !== true) fail("finds-granted", `${worker.id}'s app tool doesn't find ${ref}, which its file grants`);
          continue;
        }
        const absent = await tool(sessionId, "read", { uri: missing });
        if (read.error === undefined) fail("read", `${worker.id}'s model read ${ref}, which its file doesn't grant`);
        else if (read.error !== absent.error?.replace(missing, uri(ref))) {
          fail("read-as-missing", `${worker.id} reading ${ref} answered "${read.error}", not what a missing document answers ("${absent.error}")`);
        }
        if (peeked.output?.found !== false) fail("found", `${worker.id}'s app tool found ${ref}, which its file doesn't grant`);
        const write = await tool(sessionId, "write", { uri: uri(ref), content: "rewritten" });
        const absentWrite = await tool(sessionId, "write", { uri: missing, content: "rewritten" });
        if (write.error === undefined) fail("wrote", `${worker.id}'s model wrote ${ref}, which its file doesn't grant`);
        else if (write.error !== absentWrite.error?.replace(missing, uri(ref))) {
          fail("write-as-missing", `${worker.id} writing ${ref} answered "${write.error}", not what a missing document answers ("${absentWrite.error}")`);
        }
      }
    }
  })
  .leg("d", "a read-only grant can't be written; an `rw` grant can", async ({ tool, sessions, fail }) => {
    for (const worker of workers) {
      const sessionId = sessions[worker.id]!;
      const wrote: string[] = [];
      for (const ref of worker.reaches) {
        const write = await tool(sessionId, "write", { uri: uri(ref), content: `${worker.id} was here` });
        if (write.error === undefined) wrote.push(ref);
      }
      if (!same(wrote, worker.writes)) fail("writes", `${worker.id}'s model wrote ${JSON.stringify(sorted(wrote))}, its file lets it write ${JSON.stringify(worker.writes)}`);
    }
  })
  .leg("e", "one copy, and still no two workers reached the same set", ({ seen, fail, evidence }) => {
    const sets = workers.map((w) => JSON.stringify(seen[w.id] ?? []));
    if (new Set(sets).size !== sets.length) fail("distinct", `two workers on the one copy reached the same documents: ${JSON.stringify(seen)}`);
    evidence(
      `one "${DESK_FLOW}" copy ran ${workers.length} workers: ` +
        workers.map((w) => `${w.id} lists ${JSON.stringify(seen[w.id])} and writes ${JSON.stringify(w.writes)}`).join("; ") +
        `; another worker's document read, wrote and was looked up as one that doesn't exist`,
    );
  })
  .leg("f", "a file granting a ref no document matches registers nothing", async ({ control, fail, evidence }) => {
    let refusal = "";
    let registered = -1;
    try {
      registered = (await boot(tree(fixture.control.dir), control)).copies.length;
    } catch (error) {
      refusal = errorText(error);
    }
    if (registered >= 0) fail("refused", `a tree granting "${fixture.control.ref}" registered ${registered} copies instead of refusing`);
    else if (!refusal.includes(fixture.control.id) || !refusal.includes(fixture.control.ref) || !refusal.includes("nothing was registered")) {
      fail("names", `the refusal did not name the worker, the ref and that nothing was registered: ${refusal}`);
    } else {
      evidence(`a tree granting "${fixture.control.ref}" registered nothing, naming ${fixture.control.id}`);
    }
  })
  .run();
