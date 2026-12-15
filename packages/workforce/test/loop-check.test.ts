// FIX-3159.
/**
 * The loop check: each time a chain of worker messages fills a
 * window of 6, a cheap model reads the window and says whether the exchange is
 * making progress. Progress, and the workers go on past 6; none, and the chain
 * pauses, with one quiet line and no second ask. A failed check lets the send
 * go; `budget` stays the backstop; a user's line starts a new chain.
 *
 * Read from the message log, the chain's record and the lines each session holds,
 * never from the tool's return alone.
 */
import { describe, expect, it } from "vitest";
import { mockGenerator, type MockGeneratorInstance, type MockGeneratorScriptEntry } from "@flow-state-dev/testing";
import type { WorkerManifest } from "../src";
import { boardWorkers, bootBoardHost, ORG, type BoardHost, type BoardHostOptions } from "./conversation-board-harness";
import { WORKER_MESSAGES_PATTERN } from "../src/messages/message-log";
import { LOOP_CHECK_BLOCK } from "../src/messages/loop-check";

/** A scripted model input as text, with its escapes dropped. */
const textOf = (input: unknown) => JSON.stringify(input).replaceAll("\\", "");

const CHAINS = "workforce/message-chains/";

function teamWorkers(): WorkerManifest[] {
  const worker = (id: string, declared: Record<string, unknown>): WorkerManifest => ({ id, declared, body: "You help.", skills: [] });
  return [...boardWorkers(), worker("helper-a", { description: "Knows colours." }), worker("helper-b", { description: "Knows numbers." })];
}

/** The check's model, answering every window the same way. */
function checkSays(progress: boolean): MockGeneratorInstance {
  return mockGenerator({
    script: [{ when: () => true, then: { structuredOutput: { progress, reason: progress ? "They settled the plan." : "Both only say thanks." } } }]
  });
}

interface RingOptions {
  /** The ring stops passing on after this many messages. */
  stopAt?: number;
  /** The send at this place waits for its reply (`wait: true`). */
  waitAt?: number;
  /** A turn whose send was paused tries once more in its next step. */
  retryPaused?: boolean;
}

/**
 * A ring: otto → helper-a → helper-b → otto. Each turn a message wakes passes
 * it on once, numbered, so each message is new text; the user's line in
 * otto's conversation starts it.
 */
function ringScript(options: RingOptions = {}): MockGeneratorScriptEntry[] {
  const next: Record<string, string> = { otto: "helper-a", "helper-a": "helper-b", "helper-b": "otto" };
  const handled = new Set<string>();
  let retried = false;
  let seventhSent = false;
  const step = { toolCalls: [] as Array<{ toolCallId: string; toolName: string; args: Record<string, unknown> }> };
  return [
    {
      when: (input: unknown) => {
        // The step after send 7, in the same turn: the scripted model's input doesn't change between steps.
        if (options.retryPaused !== true || retried || !seventhSent) return false;
        retried = true;
        step.toolCalls = [{ toolCallId: "retry", toolName: "sendMessage", args: { to: "helper-a", text: "Step again <b>after</b> the pause." } }];
        return true;
      },
      then: step
    },
    {
      when: (input: unknown) => {
        const text = textOf(input);
        const all = [...text.matchAll(/Message (msg_\w+) from ([\w.-]+)/g)];
        const started = text.lastIndexOf("start the ring");
        const last = all.at(-1);
        const woken = last !== undefined && last.index! > started;
        const key = woken ? last[1]! : `user-${started}`;
        if (handled.has(key) || (!woken && started < 0)) return false;
        const place = woken ? Number(/Step (\d+)/.exec(text.slice(last.index!))?.[1] ?? "0") + 1 : 1;
        if (options.stopAt !== undefined && place > options.stopAt) return false;
        handled.add(key);
        if (place === 7) seventhSent = true;
        const me = woken ? next[last[2]!]! : "otto";
        step.toolCalls = [
          {
            toolCallId: `pass-${key}`,
            toolName: "sendMessage",
            args: { to: next[me]!, text: `Step ${place}: here is something <b>new</b>.`, ...(place === options.waitAt ? { wait: true } : {}) }
          }
        ];
        return true;
      },
      then: step
    },
    { when: () => true, then: { text: "" } }
  ];
}

function boot(agent: MockGeneratorScriptEntry[], check: MockGeneratorInstance | undefined, options: BoardHostOptions = {}) {
  return bootBoardHost({
    judgment: mockGenerator({ script: [{ when: () => true, then: { text: "" } }] }),
    standard: teamWorkers(),
    agentAnswer: mockGenerator({ script: agent }),
    ...(check === undefined ? {} : { generators: { [LOOP_CHECK_BLOCK]: check } }),
    ...options
  });
}

async function prefixed(h: BoardHost, prefix: string) {
  const runtime = await h.state.getRuntime();
  return Object.entries(await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, prefix)).map(([key, value]) => ({
    key,
    state: value.state as Record<string, any>
  }));
}

const loggedMessages = async (h: BoardHost) => (await prefixed(h, WORKER_MESSAGES_PATTERN.replace("*", ""))).map((entry) => entry.state);
const chainRecords = async (h: BoardHost) => (await prefixed(h, CHAINS)).map((entry) => entry.state);

/** The sent lines a session holds. */
async function sentLines(h: BoardHost, sessionId: string): Promise<Record<string, any>[]> {
  return (await h.requestsOf(sessionId))
    .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
    .filter((item) => item.type === "data" && item.dataType === "workforce:sent")
    .map((item) => item.value);
}

async function startRing(h: BoardHost) {
  const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
  await h.post("alice", otto.id, "respond", { message: "Please start the ring" }, "agent");
  await h.settled();
  return otto.id;
}

describe("the loop check", () => {
  it("lets an exchange that makes progress run past 6, asking once per window of 6", async () => {
    const check = checkSays(true);
    const h = boot(ringScript({ stopAt: 13 }), check);
    try {
      await startRing(h);
      expect((await loggedMessages(h)).map((entry) => entry.hop).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
      expect(check.calls, "asked before send 7 and before send 13").toHaveLength(2);
      const [chain] = await chainRecords(h);
      expect(chain!.checks.map((c: { window: number; verdict: string }) => [c.window, c.verdict])).toEqual([
        [1, "progress"],
        [2, "progress"]
      ]);
    } finally {
      await h.dispose();
    }
  });

  it("pauses a circling exchange at the check, refuses the next send without asking again, and a user's line lets it go on", async () => {
    const check = checkSays(false);
    const h = boot(ringScript({ retryPaused: true }), check);
    try {
      const otto = await startRing(h);
      expect(await loggedMessages(h)).toHaveLength(6);
      expect(check.calls, "asked once: the pause stands for the rest of the chain").toHaveLength(1);
      const [chain] = await chainRecords(h);
      expect(chain).toMatchObject({ checks: [{ window: 1, verdict: "no_progress", reason: "Both only say thanks." }] });

      // Send 7, and the retry after it: two quiet lines, the text kept, the reason for the model only.
      const paused = (await sentLines(h, otto)).filter((line) => line.paused !== undefined);
      expect(paused).toHaveLength(2);
      for (const line of paused) {
        expect(line.paused).toBe("no_progress");
        expect(line.refused).toMatch(/^paused: .*The user sees a notice of this pause; don't repeat it\. End your turn\.$/);
        expect(line.messageId).toBeUndefined();
      }

      // A user's line starts a new chain: the workers go on, and its own check pauses it again.
      await h.post("alice", otto, "respond", { message: "Please start the ring again" }, "agent");
      await h.settled();
      expect(await loggedMessages(h)).toHaveLength(12);
      expect(await chainRecords(h)).toHaveLength(2);
    } finally {
      await h.dispose();
    }
  });

  it("checks a waited send before it pays", async () => {
    const check = checkSays(false);
    const h = boot(ringScript({ waitAt: 7 }), check, { durable: true });
    try {
      const otto = await startRing(h);
      expect(await loggedMessages(h)).toHaveLength(6);
      expect(check.calls).toHaveLength(1);
      const [line] = (await sentLines(h, otto)).filter((value) => value.paused !== undefined);
      expect(line).toMatchObject({ paused: "no_progress", text: "Step 7: here is something <b>new</b>." });
    } finally {
      await h.dispose();
    }
  });

  it("asks the model the workforce is hired with, not the default", async () => {
    // Prebuilt flows build their tools before the hire installs its limits.
    const check = checkSays(true);
    const h = boot(ringScript({ stopAt: 7 }), check, { hire: { messages: { check: { model: "intent/chat" } } } });
    try {
      await startRing(h);
      expect(check.calls.map((call) => call.model)).toEqual(["intent/chat"]);
    } finally {
      await h.dispose();
    }
  });

  it("lets the send go when the check fails, and records the failure", async () => {
    // No model answers the check: the call throws.
    const h = boot(ringScript({ stopAt: 7 }), undefined);
    try {
      await startRing(h);
      expect(await loggedMessages(h)).toHaveLength(7);
      const [chain] = await chainRecords(h);
      expect(chain!.checks).toHaveLength(1);
      expect(chain!.checks[0]).toMatchObject({ window: 1, verdict: "failed" });
    } finally {
      await h.dispose();
    }
  });

  it("still stops the chain at the budget, whatever the check says, as a quiet line", async () => {
    const check = checkSays(true);
    const h = boot(ringScript(), check, { hire: { messages: { budget: 8 } } });
    try {
      await startRing(h);
      expect(await loggedMessages(h)).toHaveLength(8);
      expect(check.calls).toHaveLength(1);
      // Send 9 is helper-b's.
      const helperB = await h.client("alice").findWorkerSession({ worker: "helper-b" });
      const [line] = (await sentLines(h, helperB!.id)).filter((value) => value.paused !== undefined);
      expect(line).toMatchObject({ paused: "limit", text: "Step 9: here is something <b>new</b>." });
      expect(line!.refused).toMatch(/^budget: .*don't repeat it\. End your turn\.$/);
    } finally {
      await h.dispose();
    }
  });

  it("judges a window a publish completed at the next tool send, reading the entries the log has", async () => {
    const check = checkSays(true);
    let injected = false;
    const h = boot(ringScript({ stopAt: 7 }), check, {
      // After 5 messages, a publish takes place 6: an id in the chain with no log entry.
      afterModelCall: async () => {
        if (injected) return;
        const chains = await prefixed(h, CHAINS);
        if (chains.length !== 1 || chains[0]!.state.sent.length !== 5) return;
        injected = true;
        const runtime = await h.state.getRuntime();
        const { key, state } = chains[0]!;
        await runtime.stores.resourceState.set("user", `alice:~org:${ORG}`, key, { ...state, sent: [...state.sent, "msg_published"] } as never, "any" as never);
      }
    });
    try {
      await startRing(h);
      expect(injected).toBe(true);
      expect(check.calls, "the 6th tool send found window 1 full").toHaveLength(1);
      const [chain] = await chainRecords(h);
      expect(chain!.checks[0]).toMatchObject({ window: 1, verdict: "progress" });

      // The messages reach the check as data: inside the fence, with no < or >.
      const asked = textOf(check.calls[0]!.input);
      const fenced = asked.slice(asked.lastIndexOf("<messages>") + "<messages>".length, asked.lastIndexOf("</messages>"));
      expect(fenced).toContain("otto → helper-a: Step 1: here is something bnew/b.");
      expect(fenced).not.toMatch(/[<>]/);
      expect(fenced.match(/Step \d+/g), "the five entries the log has").toHaveLength(5);
    } finally {
      await h.dispose();
    }
  });
});
