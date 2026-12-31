/**
 * FIX-1068: a lineage address must not be reachable by another owner.
 *
 * A shared resource is addressed by the lineage ROOT, and the child carries only
 * the root's bare session id. Session ids are caller-chosen, and a session can
 * be deleted — so the id a surviving child points at can be created again, by
 * someone else. Nothing reloads the root record on the read path (deliberately:
 * that is what makes the lookup O(1)), so whatever now sits at that address is
 * what the child reads and writes.
 *
 * The collision is not between two shared addresses. It is between a child's
 * shared address and an ORDINARY session-scoped resource belonging to whoever
 * holds the recreated id, because both resolved to the same bare session key.
 * Matching refs then read, and write, the new owner's rows.
 *
 * The fix is structural rather than a check: the lineage address carries the
 * authoritative owner (tenant + user) alongside the root id, and lives in its
 * own key namespace. A reused id under a different owner therefore names a
 * different address — the collision stops being expressible instead of being
 * caught.
 *
 * The sequence below is the real one: sessions created and deleted through the
 * public routes, and the child minted by the actual dispatch seam. No root id is
 * hand-forged, because a hand-forged one would prove only that the address is
 * derived from what it says it is derived from.
 */
import { defineFlow, defineResource, handler } from "@flow-state-dev/core";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { createExecutionContext, createFlowRegistry } from "../src";
import { createInMemoryStores } from "../src/host";
import { handleCreateSession, handleDeleteSession } from "../src/routes/session-routes";
import type { StoreRegistry } from "../src/stores/types";
import type { ResourceRef } from "@flow-state-dev/core/types";
import { spawnChild } from "./context/seam-harness";

/** One session-scoped resource, shared down the lineage. */
const notes = defineResource({
  scope: "session",
  sharedToLineage: true,
  ref: "notes",
  stateSchema: z.object({ body: z.string().default("") })
});

/**
 * A private session-scoped resource under the SAME ref is not expressible — the
 * flow builder refuses two session declarations on one ref. So the collision
 * this test reproduces is the realistic one: the recreated session is the same
 * flow, and its own ordinary `notes` sits at the bare session key that
 * the surviving child's shared address also resolves to.
 */
const flow = defineFlow({
  kind: "lineage-owner-flow",
  actions: { run: { inputSchema: z.string(), block: handler({ name: "noop", execute: () => "ok" }) } },
  // The entry the dispatch seam admits a child on.
  internal: { actions: { work: { block: handler({ name: "work", execute: () => "ok" }) } } },
  resources: { notes }
})();

const ROOT_ID = "sess_shared_root";

type NotesContext = Awaited<ReturnType<typeof createExecutionContext>> & {
  resources: { notes: ResourceRef<{ body: string }> };
};

async function contextFor(
  stores: StoreRegistry,
  sessionId: string,
  userId: string,
  requestId: string
): Promise<NotesContext> {
  return (await createExecutionContext({
    flow,
    actionName: "run",
    requestId,
    sessionId,
    userId,
    orgId: DEFAULT_ORG_ID,
    stores
  })) as NotesContext;
}

/** Create a session through the public route — a caller-chosen id, as in production. */
async function createSession(
  stores: StoreRegistry,
  registry: ReturnType<typeof createFlowRegistry>,
  sessionId: string,
  userId: string
): Promise<void> {
  const res = await handleCreateSession(
    new Request("http://x/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId, userId })
    }),
    { kind: "create_session", flowKind: flow.kind },
    { registry, stores }
  );
  expect(res.status).toBe(201);
}

/** Dispatch a child of `ROOT_ID` for Alice through the real seam; return its id. */
async function dispatchFromRoot(stores: StoreRegistry): Promise<string> {
  return spawnChild(stores, flow, "research", {
    identity: {
      userId: "u_alice",
      tenantId: undefined,
      // The running request's organization, inherited by the child (BR-11) and
      // matching what the create-session route binds the root to.
      orgId: DEFAULT_ORG_ID,
      sessionId: ROOT_ID,
      requestId: "req_root",
      lineageId: (await stores.session.get(ROOT_ID))!.lineageId!
    }
  });
}

describe("FIX-1068: a recreated root id under a different owner is a different address", () => {
  it("does not let a surviving child read or write the new owner's session resources", async () => {
    const stores = createInMemoryStores();
    const registry = createFlowRegistry();
    registry.register(flow);

    // 1. User A opens a conversation and puts something in the shared resource.
    await createSession(stores, registry, ROOT_ID, "u_alice");
    const parent = await contextFor(stores, ROOT_ID, "u_alice", "req_1");
    await parent.resources.notes.patchState({ body: "alice's private notes" });

    // 2. It dispatches background work. The child is minted by the real seam,
    //    so its lineage root is genuinely this session's.
    const childId = await dispatchFromRoot(stores);

    // 3. Alice's conversation is deleted. The child outlives it — which is the
    //    whole point of a dispatch — and still points at the deleted id.
    const deleted = await handleDeleteSession(
      new Request(`http://x/sessions/${ROOT_ID}`, { method: "DELETE" }),
      { kind: "delete_session", sessionId: ROOT_ID },
      { registry, stores }
    );
    expect(deleted.status).toBe(204);

    // 4. Someone else creates a session and picks the same id — ids are the
    //    caller's to choose, and this one is now free.
    await createSession(stores, registry, ROOT_ID, "u_mallory");
    const mallory = await contextFor(stores, ROOT_ID, "u_mallory", "req_2");
    await mallory.resources.notes.patchState({ body: "mallory's private notes" });

    // 5. Alice's surviving child resolves its shared resource.
    const child = await contextFor(stores, childId, "u_alice", "req_3");

    // It must not be able to READ Mallory's row...
    expect(child.resources.notes.state.body).not.toBe("mallory's private notes");

    // ...and it must not be able to WRITE over it either. The write below is the
    // more serious half: a read leaks, a write corrupts.
    await child.resources.notes.patchState({ body: "written by alice's child session" });
    const malloryAgain = await contextFor(stores, ROOT_ID, "u_mallory", "req_4");
    expect(malloryAgain.resources.notes.state.body).toBe("mallory's private notes");
  });

  it("keeps one owner's lineage working across the whole chain", async () => {
    // The address change must not cost the feature: a parent and its child still
    // resolve the same resource, which is the thing the owner asked for.
    const stores = createInMemoryStores();
    const registry = createFlowRegistry();
    registry.register(flow);

    await createSession(stores, registry, ROOT_ID, "u_alice");
    const parent = await contextFor(stores, ROOT_ID, "u_alice", "req_1");
    await parent.resources.notes.patchState({ body: "from the conversation" });

    const childId = await dispatchFromRoot(stores);

    const child = await contextFor(stores, childId, "u_alice", "req_3");
    expect(child.resources.notes.state.body).toBe("from the conversation");

    await child.resources.notes.patchState({ body: "from the child session" });
    const parentAgain = await contextFor(stores, ROOT_ID, "u_alice", "req_4");
    expect(parentAgain.resources.notes.state.body).toBe("from the child session");
  });
});


/**
 * FIX-1068: two incarnations of one session id are two lineages.
 *
 * Deleting a session frees its id, and the same account can create it again. The
 * address is derived from the root's id, so without something separating
 * incarnations the new conversation lands on the deleted one's bucket. Same
 * owner, so nothing leaks across accounts — but the OLD lineage's descendants
 * are still alive and still writing there, and two live lineages sharing one
 * bucket corrupt each other rather than merely surprising someone.
 *
 * The incarnation nonce is minted per record and inherited by descendants, so
 * the surviving child keeps addressing the lineage it was dispatched into.
 */
describe("FIX-1068: a recreated session id is a new lineage", () => {
  it("keeps a surviving descendant off the recreated session's bucket", async () => {
    const stores = createInMemoryStores();
    const registry = createFlowRegistry();
    registry.register(flow);

    await createSession(stores, registry, ROOT_ID, "u_alice");
    const first = await contextFor(stores, ROOT_ID, "u_alice", "req_1");
    await first.resources.notes.patchState({ body: "first conversation" });

    const childId = await dispatchFromRoot(stores);

    // The conversation is deleted; its background work keeps running.
    const deleted = await handleDeleteSession(
      new Request(`http://x/sessions/${ROOT_ID}`, { method: "DELETE" }),
      { kind: "delete_session", sessionId: ROOT_ID },
      { registry, stores }
    );
    expect(deleted.status).toBe(204);

    // The same person starts a new conversation and reuses the id.
    await createSession(stores, registry, ROOT_ID, "u_alice");
    const second = await contextFor(stores, ROOT_ID, "u_alice", "req_2");

    // The new conversation must start empty — it is not a continuation of the
    // deleted one, and the old lineage's rows are not its to read.
    expect(second.resources.notes.state.body).toBe("");

    await second.resources.notes.patchState({ body: "second conversation" });

    // The surviving descendant writes into the lineage it belongs to, and that
    // write must not land on the new conversation's rows.
    const child = await contextFor(stores, childId, "u_alice", "req_3");
    await child.resources.notes.patchState({ body: "from the old lineage" });

    const secondAgain = await contextFor(stores, ROOT_ID, "u_alice", "req_4");
    expect(secondAgain.resources.notes.state.body).toBe("second conversation");
  });
});
