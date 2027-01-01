/**
 * `hire` and `fire` from a conversation (`hireWorkersMixin`): the roster's
 * own writes. Only a turn the user's own message started can hire or fire,
 * and each waits for their yes: what they approve is the whole hire,
 * instructions included. Anything the write would refuse is refused first. The app's model list and the key-shaped check
 * sit on the roster's write itself, so the Hire form gets them too.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GeneratorModel, SuspensionRecord } from "@flow-state-dev/core/types";
import type { HireChecks } from "../src/workers/hire-blocks";
import { hireQuestion, hireWorkersMixin } from "../src/workers/roster-tools";
import { boardWorkers, bootBoardHost, messageOf } from "./conversation-board-harness";

type Step = Awaited<ReturnType<GeneratorModel["generateStep"]>>;
type Call = { cue: string; toolName: string; args: Record<string, unknown> };

/** otto calls `toolName` with `args` on a user's message that says `cue`. */
const callOn = (cue: string, toolName: string, args: Record<string, unknown>): Call => ({ cue, toolName, args });

/**
 * otto as a step model: on a user's message that says a call's cue it makes
 * that call, and after a tool's answer (kept in `results`) it stops. Driven step by step, a turn
 * parked in the call's approval resumes at that call.
 */
function stepModel(calls: Call[], tools: Record<string, string[]>, results: string[], prompts: string[]): GeneratorModel {
  return {
    modelId: "otto-step",
    async generate() {
      throw new Error("the agent turn is driven step by step");
    },
    async generateStep(options): Promise<Step> {
      // Whose turn, by otto's own instructions: the tools it was handed.
      const seen = JSON.stringify(options.messages);
      tools[seen.includes("You do what you're asked.") ? "otto" : "other"] = (options.tools ?? []).map((tool) => tool.name);
      prompts.push(seen);
      const last = options.messages.at(-1) as { role?: string } | undefined;
      if (last?.role === "tool") results.push(JSON.stringify(last));
      const call = last?.role === "user" ? calls.find((c) => JSON.stringify(last).includes(c.cue)) : undefined;
      if (call === undefined) return { text: "", finishReason: "stop" };
      return { toolCalls: [{ toolCallId: `${call.toolName}-${call.cue}`, toolName: call.toolName, args: call.args }], finishReason: "tool-calls" };
    }
  } as GeneratorModel;
}

const analyst = {
  id: "analyst",
  description: "Explains the metrics.",
  instructions: "You explain what a metric means, citing the file.",
  settings: { model: "openai/gpt-6-luna" }
};

/** A host where otto, which picks the mixin, makes the calls `script` scripts; `checks` is the app's hire config. */
function open(calls: Call[], checks: HireChecks = {}) {
  const tools: Record<string, string[]> = {};
  const results: string[] = [];
  const prompts: string[] = [];
  const h = bootBoardHost({
    durable: true,
    standard: boardWorkers({ otto: { mixins: { hireWorkers: ["tools"] } }, lead: { delegates: ["otto"] } }),
    agentUses: (installation) => [hireWorkersMixin(installation, checks)],
    hire: { hire: checks },
    agentModel: stepModel(calls, tools, results, prompts)
  });
  /** alice's conversation with `worker`. */
  const conversation = async (worker = "otto") => (await h.create("alice", "agent", { state: { workerId: worker } })).body.session!.id as string;
  /** alice says `message` to `session`; the approvals now waiting, and what the tool answered. */
  const say = async (session: string, message: string) => {
    await h.post("alice", session, "respond", { message }, "agent");
    await h.settled();
    const runtime = await h.state.getRuntime();
    const pending = (await runtime.stores.suspensions.list({ status: "pending" })) as SuspensionRecord[];
    const outputs = (await h.requestsOf(session))
      .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
      .filter((item) => item.type === "tool_output" && ["hire", "fire"].includes(item.toolCall?.name));
    return { pending, said: JSON.stringify(outputs) };
  };
  /** alice answers `asked` as Inbox does. */
  const answer = async (asked: SuspensionRecord, action: "approve" | "reject") => {
    await h.fsd("alice").flow(asked.flowId ?? asked.flowKind).request(asked.requestId).resume({ suspensionId: asked.suspensionId, action });
    await h.settled();
  };
  /** alice files a task for otto from her conversation with lead: otto's turn on it is no message of hers. */
  const file = async (goal: string) => {
    const conversation = await h.conversation("alice", "lead");
    const filed = await h.act("alice", conversation, "createTask_tasks", { goal, assignee: "otto" });
    if (filed.error !== undefined) throw new Error(`filing failed: ${JSON.stringify(filed.error)}`);
    await h.settled();
    const runtime = await h.state.getRuntime();
    return (await runtime.stores.suspensions.list({ status: "pending" })) as SuspensionRecord[];
  };
  const roster = async () => (await h.client("alice").roster()).filter((worker) => !worker.standard).map((worker) => worker.id);
  return { h, tools, conversation, say, file, answer, roster, said: () => results.join("\n"), prompts };
}

afterEach(() => vi.unstubAllEnvs());

describe("hire from a conversation", () => {
  // Text the worker read in the user's own turn (a fetched page, a file) can ask for a hire, so the user approves each one.
  it("asks the user, naming the hire; writes nothing on Reject, and the whole hire on Approve", async () => {
    const lab = open([callOn("Hire an analyst", "hire", { ...analyst, settings: { ...analyst.settings, tools: ["hire"] } }), callOn("Hire it now", "hire", analyst)]);
    try {
      const otto = await lab.conversation();
      const asked = await lab.say(otto, "Hire an analyst.");
      expect(asked.pending).toHaveLength(1);
      expect(asked.pending[0]!.message).toContain('"analyst"');
      expect(asked.pending[0]!.message).toContain("agent");
      expect(asked.pending[0]!.message).toContain("with tools hire");
      expect(await lab.roster(), "nothing is written before the user's yes").toEqual([]);
      await lab.answer(asked.pending[0]!, "reject");
      expect(await lab.roster()).toEqual([]);

      const again = await lab.say(otto, "Hire it now.");
      await lab.answer(again.pending[0]!, "approve");
      expect(await lab.roster()).toEqual(["analyst"]);
      const stored = await (await lab.h.state.getRuntime()).stores.resourceState.getByPrefix("user", "alice:~org:acme", "workforce/workers/");
      expect(Object.values(stored)[0]?.state).toMatchObject({ flow: "agent", instructions: analyst.instructions, settings: analyst.settings });
    } finally {
      await lab.h.dispose();
    }
  });

  // A hired worker's coding agent and delegates decide what may run for it: the yes covers them, so the question names them.
  it("names the delegates it would get, before anything is written", async () => {
    const lab = open([callOn("Hire a planner", "hire", { ...analyst, settings: { ...analyst.settings, delegates: ["otto"] } })]);
    try {
      const asked = await lab.say(await lab.conversation(), "Hire a planner.");
      expect(asked.pending[0]?.message).toBe('Hire worker "analyst" on flow "agent", handing tasks to otto?');
      expect(asked.pending[0]?.data).toMatchObject({ delegates: ["otto"] });
    } finally {
      await lab.h.dispose();
    }
  });

  it.each([
    [{ harness: "codex" }, 'Hire worker "x" on flow "coder", running codex?'],
    [{ delegates: "all", delegatesExcept: ["a.cursor", "a.codex"] }, 'Hire worker "x" on flow "coder", handing tasks to every worker except a.cursor, a.codex?'],
    [{ delegates: "all" }, 'Hire worker "x" on flow "coder", handing tasks to every worker?'],
    [{ delegates: ["a.cursor", "a.codex"], delegatesExcept: ["a.cursor"], tools: ["read"] }, 'Hire worker "x" on flow "coder" with tools read, handing tasks to a.codex?'],
    [{ delegates: [] }, 'Hire worker "x" on flow "coder"?']
  ])("asks about %j as what the hire would get", (settings, question) => {
    expect(hireQuestion("x", "coder", settings)).toBe(question);
  });

  // A task's turn, a delivered message or a routine is no message of the user's: text read there could ask for a hire.
  it("refuses on a turn the user's own message didn't start, and writes nothing", async () => {
    const lab = open([callOn("Hire an analyst", "hire", analyst)]);
    try {
      expect(await lab.file("Hire an analyst.")).toHaveLength(0);
      expect(await lab.roster()).toEqual([]);
      expect(lab.said()).toContain("only on a turn the user's own message started");
    } finally {
      await lab.h.dispose();
    }
  });

  it.each([
    ["a standard worker's id", { ...analyst, id: "otto" }, /standard worker/],
    ["a key in its instructions", { ...analyst, instructions: "Use sk-abcdefghijklmnop1234 to call it." }, /shaped like an API key/],
    ["a flow it can't run on", { ...analyst, flow: "nope" }, /nope/]
  ])("refuses %s before asking, and writes nothing", async (_case, args, reason) => {
    const lab = open([callOn("Hire an analyst", "hire", args)]);
    try {
      const { pending, said } = await lab.say(await lab.conversation(), "Hire an analyst.");
      expect(pending).toHaveLength(0);
      expect(said).toMatch(reason);
      // The model wrote the key into its call; the refusal never repeats it.
      expect(said.slice(said.indexOf('"error"'))).not.toContain("sk-abcdefghijklmnop1234");
      expect(await lab.roster()).toEqual([]);
    } finally {
      await lab.h.dispose();
    }
  });

  it("refuses an id already on the user's roster before asking", async () => {
    const lab = open([callOn("Hire an analyst", "hire", analyst)]);
    try {
      await lab.h.hire("alice", { id: "analyst", description: "The first one." });
      const { pending, said } = await lab.say(await lab.conversation(), "Hire an analyst.");
      expect(pending).toHaveLength(0);
      expect(said).toContain("already on the user's roster");
    } finally {
      await lab.h.dispose();
    }
  });

  it("is a tool only of the worker that picks it", async () => {
    const lab = open([]);
    try {
      await lab.say(await lab.conversation(), "hello");
      expect(lab.tools.otto).toEqual(expect.arrayContaining(["hire", "fire"]));
      await lab.h.hire("alice", { id: "plain", description: "No mixins." });
      await lab.say(await lab.conversation("plain"), "hello");
      expect(lab.tools.other).not.toContain("hire");
      expect(lab.tools.other).not.toContain("fire");
    } finally {
      await lab.h.dispose();
    }
  });
});

describe("fire from a conversation", () => {
  it("asks the user, keeps the worker on Reject, and removes it on Approve", async () => {
    const lab = open([callOn("Fire the analyst", "fire", { id: "analyst" }), callOn("Fire it now", "fire", { id: "analyst" })]);
    try {
      await lab.h.hire("alice", { id: "analyst", description: "Explains the metrics." });
      const otto = await lab.conversation();
      const asked = await lab.say(otto, "Fire the analyst.");
      expect(asked.pending[0]!.message).toContain('"analyst"');
      await lab.answer(asked.pending[0]!, "reject");
      expect(await lab.roster()).toEqual(["analyst"]);
      const again = await lab.say(otto, "Fire it now.");
      await lab.answer(again.pending[0]!, "approve");
      expect(await lab.roster()).toEqual([]);
    } finally {
      await lab.h.dispose();
    }
  });

  it("refuses a standard worker before asking", async () => {
    const lab = open([callOn("Fire otto", "fire", { id: "otto" })]);
    try {
      const { pending, said } = await lab.say(await lab.conversation(), "Fire otto.");
      expect(pending).toHaveLength(0);
      expect(said).toContain("standard worker");
    } finally {
      await lab.h.dispose();
    }
  });
});

describe("the app's model list, on the roster's own hire", () => {
  const checks = { models: ["openai/gpt-6-luna"] };

  it("refuses a model the app doesn't list, naming the list", async () => {
    const lab = open([], checks);
    try {
      vi.stubEnv("OPENAI_API_KEY", "set");
      const error = messageOf((await lab.h.hire("alice", { id: "analyst", settings: { model: "openai/gpt-6-sol" } })).error);
      expect(error).toContain('"openai/gpt-6-sol"');
      expect(error).toContain("openai/gpt-6-luna");
      expect(await lab.roster()).toEqual([]);
    } finally {
      await lab.h.dispose();
    }
  });

  // The hiring worker guessed a model twice and learned the list only from the refusal: the list it may pick from is on its turn, and a refusal offers only those.
  it("tells a worker with hire the models it can name now, and a refusal offers only those", async () => {
    const lab = open([], { models: ["openai/gpt-6-luna", "anthropic/claude-opus-5-5"] });
    try {
      vi.stubEnv("OPENAI_API_KEY", "set");
      for (const name of ["ANTHROPIC_API_KEY", "AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY"]) vi.stubEnv(name, "");
      await lab.say(await lab.conversation(), "Hello.");
      const told = lab.prompts.find((prompt) => prompt.includes("can name in"));
      expect(told).toContain("openai/gpt-6-luna");
      expect(told).not.toContain("claude-opus-5-5");
      const error = messageOf((await lab.h.hire("alice", { id: "analyst", settings: { model: "anthropic/claude-opus-5-5" } })).error);
      expect(error).toContain("Pick one this server runs now (openai/gpt-6-luna)");
    } finally {
      await lab.h.dispose();
    }
  });

  it("refuses a listed model with no key in the environment, saying so", async () => {
    const lab = open([], checks);
    try {
      for (const name of ["OPENAI_API_KEY", "AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY"]) vi.stubEnv(name, "");
      const error = messageOf((await lab.h.hire("alice", { id: "analyst", settings: { model: "openai/gpt-6-luna" } })).error);
      expect(error).toContain("can't run on this server: no key or gateway for openai");
      expect(await lab.roster()).toEqual([]);
    } finally {
      await lab.h.dispose();
    }
  });

  // The gateways write Anthropic's versions with a dot; no other maker's id has a second spelling.
  it("takes a listed Anthropic model in either spelling of its version, and no other maker's", async () => {
    const [sonnet, routed] = ["anthropic/claude-sonnet-5-6", "openrouter:anthropic/claude-opus-5.6"];
    const lab = open([], { models: [sonnet, routed, "openai/gpt-6.2-sol"] });
    try {
      for (const name of ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY"]) vi.stubEnv(name, "set");
      expect((await lab.h.hire("alice", { id: "analyst", settings: { model: sonnet.replace("5-6", "5.6") } })).error).toBeUndefined();
      // A model that names its account is sent as written, so the other spelling would reach OpenRouter and fail there.
      expect(messageOf((await lab.h.hire("alice", { id: "routed", settings: { model: routed.replace("5.6", "5-6") } })).error)).toContain("isn't a model this app runs workers on");
      expect(messageOf((await lab.h.hire("alice", { id: "other", settings: { model: "openai/gpt-6-2-sol" } })).error)).toContain("isn't a model this app runs workers on");
    } finally {
      await lab.h.dispose();
    }
  });

  it("hires on a listed model with its key; a worker naming no model is not checked", async () => {
    const lab = open([], checks);
    try {
      vi.stubEnv("OPENAI_API_KEY", "set");
      expect((await lab.h.hire("alice", { id: "analyst", settings: { model: "openai/gpt-6-luna" } })).error).toBeUndefined();
      expect((await lab.h.hire("alice", { id: "plain" })).error).toBeUndefined();
      expect(await lab.roster()).toEqual(["analyst", "plain"]);
    } finally {
      await lab.h.dispose();
    }
  });

  it("refuses a key in a Hire form's instructions, and an edit onto an unlisted model", async () => {
    const lab = open([], checks);
    try {
      vi.stubEnv("OPENAI_API_KEY", "set");
      expect(messageOf((await lab.h.hire("alice", { id: "analyst", instructions: "key: ghp_abcdefghijklmnopqrstuvwxyz0123" })).error)).toContain("API key");
      expect((await lab.h.hire("alice", { id: "analyst" })).error).toBeUndefined();
      const edited = await lab.h.act("alice", "roster-alice", "edit", { id: "analyst", settingsPatch: { model: "openai/gpt-6-sol" } }, "roster");
      expect(messageOf(edited.error)).toContain('"openai/gpt-6-sol"');
    } finally {
      await lab.h.dispose();
    }
  });
});

