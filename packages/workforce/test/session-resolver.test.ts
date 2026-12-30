// FIX-3318 D4.
/**
 * A tell to `{ session }`: the app's session resolver (`hireWorkforce`'s
 * `messages.resolveSession`) turns the session it names into an id, which the
 * usual check then reads on its own record.
 *
 * Why it matters: an app has words for its sessions that a model can use
 * without knowing ids (Workstation's `main:<worker>`, a worker's one
 * conversation with the user), so work the user should be part of can land
 * where they read it. The resolver only names an id: a name it doesn't know
 * is still refused, and nothing is sent.
 *
 * Read from the store and the sessions' items, never from a tool's return alone.
 */
import { describe, expect, it } from "vitest";
import { mockGenerator, type MockGeneratorScriptEntry } from "@flow-state-dev/testing";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { WorkerManifest } from "../src";
import { bootBoardHost, boardWorkers, ORG, type BoardHost } from "./conversation-board-harness";
import { WORKER_MESSAGES_PATTERN } from "../src/messages/message-log";
import { pairBoardId } from "../src/messages/message-board";
import type { WorkerMessageResourceState } from "../src/messages/log-row";
import { deriveWorkerSessionId } from "../src/workers/derive-session-id";

/** A scripted model input as text, with its escapes dropped. */
const textOf = (input: unknown) => JSON.stringify(input).replaceAll("\\", "");

/** The first call whose input mentions `marker` calls `tell` with `args` once. */
function tellOnce(marker: string, args: Record<string, unknown>): MockGeneratorScriptEntry[] {
  let called = false;
  return [
    { when: (input: unknown) => called && textOf(input).includes(marker), then: { text: "" } },
    {
      when: (input: unknown) => {
        if (called || !textOf(input).includes(marker)) return false;
        called = true;
        return true;
      },
      then: { toolCalls: [{ toolCallId: `call-${marker}`, toolName: "tell", args }] }
    }
  ];
}

const fallback: MockGeneratorScriptEntry = { when: () => true, then: { text: "" } };

/** An app's resolver: `main:<worker>` is that worker's conversation with the user; anything else as given. */
async function mainResolver(ctx: BlockContext, session: string): Promise<string> {
  if (!session.startsWith("main:")) return session;
  const worker = session.slice("main:".length);
  const { userId, orgId } = ctx.session.identity as { userId: string; orgId: string };
  return deriveWorkerSessionId({ userId, orgId, flow: "agent", criteria: { worker } });
}

function boot(args: Record<string, unknown>, resolveSession?: typeof mainResolver) {
  const standard: WorkerManifest[] = [...boardWorkers(), { id: "helper-a", declared: { description: "Builds plugins." }, body: "You help.", skills: [] }];
  return bootBoardHost({
    standard,
    agentAnswer: mockGenerator({ script: [...tellOnce("Hand it over", args), fallback] }),
    ...(resolveSession === undefined ? {} : { hire: { messages: { resolveSession } } })
  });
}

/** Every message row in alice's log, oldest first. */
async function logMessages(h: BoardHost): Promise<WorkerMessageResourceState[]> {
  const runtime = await h.state.getRuntime();
  const entries = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, WORKER_MESSAGES_PATTERN.replace("*", ""));
  return Object.values(entries)
    .map((value) => value.state as WorkerMessageResourceState)
    .sort((a, b) => a.at - b.at);
}

/** The message boards in alice's scope, by id. */
async function boardIds(h: BoardHost): Promise<string[]> {
  const runtime = await h.state.getRuntime();
  const entries = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, "workforce/message-boards/");
  return Object.values(entries).map((value) => (value.state as { id: string }).id);
}

/** The received-message items a session holds, by text. */
async function receivedIn(h: BoardHost, sessionId: string): Promise<string[]> {
  return (await h.requestsOf(sessionId))
    .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
    .filter((item) => item.type === "data" && item.dataType === "workforce:received")
    .map((item) => item.data?.text ?? item.value?.text);
}

/** The tool outputs a session's requests hold, as text. */
async function outputsIn(h: BoardHost, sessionId: string): Promise<string[]> {
  return (await h.requestsOf(sessionId))
    .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
    .filter((item) => item.type === "tool_output")
    .map((item) => JSON.stringify(item.output ?? item.error));
}

/** Open otto's conversation (as an app's page does), then run helper-a's turn that tells. */
async function tellFromHelper(h: BoardHost): Promise<{ helper: string; otto: string }> {
  const otto = (await h.client("alice").ensureWorkerSession({ worker: "otto" })).id;
  const helper = (await h.client("alice").ensureWorkerSession({ worker: "helper-a" })).id;
  await h.post("alice", helper, "respond", { message: "Hand it over" }, "agent");
  await h.settled();
  return { helper, otto };
}

describe("an app's session resolver", () => {
  it("turns the session a tell names into the conversation it means, which takes the message on no board", async () => {
    const h = boot({ to: { session: "main:otto" }, text: "Plan the new plugin with the user." }, mainResolver);
    try {
      const { helper, otto } = await tellFromHelper(h);
      const messages = await logMessages(h);
      expect(messages.map((m) => [m.from, m.to, m.toSession, m.messageBoardId]), JSON.stringify(await outputsIn(h, helper))).toEqual([
        ["helper-a", "otto", otto, undefined]
      ]);
      expect(await boardIds(h)).toEqual([]);
      expect(await receivedIn(h, otto)).toEqual(["Plan the new plugin with the user."]);
    } finally {
      await h.dispose();
    }
  });

  it("leaves a name the default doesn't know as it is, so the check refuses it and nothing is sent", async () => {
    const h = boot({ to: { session: "main:otto" }, text: "Plan it with the user." });
    try {
      const { helper } = await tellFromHelper(h);
      expect(await logMessages(h)).toEqual([]);
      expect((await outputsIn(h, helper)).some((output) => output.includes("no_session"))).toBe(true);
    } finally {
      await h.dispose();
    }
  });

  it("isn't asked about a tell to a bare id, which still goes on the pair's board", async () => {
    let asked = 0;
    const counting: typeof mainResolver = (ctx, session) => ((asked += 1), mainResolver(ctx, session));
    const h = boot({ to: "otto", text: "FYI: the build is green." }, counting);
    try {
      const { otto } = await tellFromHelper(h);
      const [message] = await logMessages(h);
      expect(message).toMatchObject({ messageBoardId: pairBoardId("helper-a", "otto") });
      expect(message!.toSession).not.toBe(otto);
      expect(await receivedIn(h, otto)).toEqual([]);
      expect(asked).toBe(0);
    } finally {
      await h.dispose();
    }
  });
});
