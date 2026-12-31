/**
 * `writeSkill` and `giveSkill` from a conversation (`writeSkillsMixin`): a
 * worker writes the user's own skill and gives it to a worker on their
 * roster, itself included. Each waits for the user's yes, and only a turn
 * their own message started can ask: a skill is instructions a worker then
 * follows, and text read in a turn could ask for one.
 *
 * What the yes buys: the skill reaches the worker on its next turn with no
 * restart, and an edit reaches a worker that already holds a copy. Anything
 * the write would refuse (a bad name, a name the files register, a key, a
 * skill or worker that isn't there) is refused before asking.
 */
import { describe, expect, it } from "vitest";
import type { GeneratorModel, SuspensionRecord } from "@flow-state-dev/core/types";
import { writeSkillsMixin } from "../src/workers/skill-tools";
import { boardWorkers, bootBoardHost } from "./conversation-board-harness";

type Step = Awaited<ReturnType<GeneratorModel["generateStep"]>>;
type Call = { cue: string; toolName: string; args: Record<string, unknown> };

const callOn = (cue: string, toolName: string, args: Record<string, unknown>): Call => ({ cue, toolName, args });

const triage = {
  name: "triage-bugs",
  description: "Sort a bug report into the right queue.",
  instructions: "Read the report, then name the queue it belongs in and why."
};

/** otto as a step model: on a user's message that says a call's cue it makes that call, and stops after a tool's answer. */
function stepModel(calls: Call[], prompts: string[], results: string[]): GeneratorModel {
  return {
    modelId: "otto-step",
    async generate() {
      throw new Error("the agent turn is driven step by step");
    },
    async generateStep(options): Promise<Step> {
      prompts.push(JSON.stringify(options.messages));
      const last = options.messages.at(-1) as { role?: string } | undefined;
      if (last?.role === "tool") results.push(JSON.stringify(last));
      const call = last?.role === "user" ? calls.find((c) => JSON.stringify(last).includes(c.cue)) : undefined;
      if (call === undefined) return { text: "", finishReason: "stop" };
      return { toolCalls: [{ toolCallId: `${call.toolName}-${call.cue}`, toolName: call.toolName, args: call.args }], finishReason: "tool-calls" };
    }
  } as GeneratorModel;
}

/** A host where otto, which picks the mixin, makes the calls `calls` script; `catalogSkill` is a skill the files register. */
function open(calls: Call[]) {
  const prompts: string[] = [];
  const results: string[] = [];
  const workers = boardWorkers({ otto: { mixins: { writeSkills: ["tools"] } }, lead: { delegates: ["otto"] } }).map((worker) =>
    worker.id === "eng.tasker"
      ? { ...worker, skills: [{ name: "house-style", skillMd: "---\nname: house-style\ndescription: Our tone.\n---\nWrite plainly.\n" }] }
      : worker
  );
  const h = bootBoardHost({
    durable: true,
    standard: workers,
    agentUses: (installation) => [writeSkillsMixin(installation)],
    agentModel: stepModel(calls, prompts, results)
  });
  const conversation = async (worker = "otto") => (await h.create("alice", "agent", { state: { workerId: worker } })).body.session!.id as string;
  const pending = async () => ((await (await h.state.getRuntime()).stores.suspensions.list({ status: "pending" })) as SuspensionRecord[]);
  /** alice says `message` to `session`; the approvals now waiting. */
  const say = async (session: string, message: string) => {
    await h.post("alice", session, "respond", { message }, "agent");
    await h.settled();
    return pending();
  };
  const answer = async (asked: SuspensionRecord, action: "approve" | "reject") => {
    await h.fsd("alice").flow(asked.flowId ?? asked.flowKind).request(asked.requestId).resume({ suspensionId: asked.suspensionId, action });
    await h.settled();
  };
  /** alice's stored rows under `prefix`, at her user scope, or in its `agent` flow's own bucket (`isolated`). */
  const stored = async (prefix: string, isolated = false) =>
    (await h.state.getRuntime()).stores.resourceState.getByPrefix("user", `alice:~org:acme${isolated ? ":agent" : ""}`, prefix);
  const ownSkill = async (name: string) => (await stored("workforce/skills/"))[`workforce/skills/${name}`]?.state as { skillMd?: string } | undefined;
  const ottoSkills = async () => ((await stored("workforce/workers/"))["workforce/workers/otto"]?.state as { skills?: string[] } | undefined)?.skills;
  return { h, conversation, say, answer, pending, ownSkill, ottoSkills, stored, prompts, said: () => results.join("\n").replaceAll('\\"', '"') };
}

describe("writeSkill from a conversation", () => {
  it("asks the user, naming the skill; writes nothing on Reject, and the skill on Approve", async () => {
    const lab = open([callOn("Write a triage skill", "writeSkill", triage), callOn("Write it now", "writeSkill", triage)]);
    try {
      const otto = await lab.conversation();
      const asked = await lab.say(otto, "Write a triage skill.");
      expect(asked).toHaveLength(1);
      expect(asked[0]!.message).toBe(`Write skill "triage-bugs": ${triage.description}?`);
      expect(asked[0]!.data).toMatchObject({ instructions: triage.instructions, replaces: false });
      expect(await lab.ownSkill("triage-bugs"), "nothing is written before the user's yes").toBeUndefined();
      await lab.answer(asked[0]!, "reject");
      expect(await lab.ownSkill("triage-bugs")).toBeUndefined();

      const again = await lab.say(otto, "Write it now.");
      await lab.answer(again[0]!, "approve");
      expect((await lab.ownSkill("triage-bugs"))?.skillMd).toContain(triage.instructions);
    } finally {
      await lab.h.dispose();
    }
  });

  it("refuses on a turn the user's own message didn't start, and writes nothing", async () => {
    const lab = open([callOn("Write a triage skill", "writeSkill", triage)]);
    try {
      const conversation = await lab.h.conversation("alice", "lead");
      const filed = await lab.h.act("alice", conversation, "createTask_tasks", { goal: "Write a triage skill.", assignee: "otto" });
      expect(filed.error).toBeUndefined();
      await lab.h.settled();
      expect(await lab.pending()).toHaveLength(0);
      expect(await lab.ownSkill("triage-bugs")).toBeUndefined();
      expect(lab.said()).toContain("only on a turn the user's own message started");
    } finally {
      await lab.h.dispose();
    }
  });

  it.each([
    ["a name that isn't a slug", { ...triage, name: "Triage Bugs" }, /lowercase/],
    ["a name the files register", { ...triage, name: "house-style" }, /files register/],
    ["a key in its instructions", { ...triage, instructions: "Call it with sk-abcdefghijklmnop1234." }, /shaped like an API key/]
  ])("refuses %s before asking, and writes nothing", async (_case, args, reason) => {
    const lab = open([callOn("Write a triage skill", "writeSkill", args)]);
    try {
      expect(await lab.say(await lab.conversation(), "Write a triage skill.")).toHaveLength(0);
      expect(lab.said()).toMatch(reason);
      expect(lab.said().slice(lab.said().indexOf('"error"'))).not.toContain("sk-abcdefghijklmnop1234");
      expect(await lab.stored("workforce/skills/")).toEqual({});
    } finally {
      await lab.h.dispose();
    }
  });
});

describe("giveSkill from a conversation", () => {
  it("gives the user's skill to a standard worker as their copy of it, and the worker has it on its next turn", async () => {
    const lab = open([
      callOn("Write a triage skill", "writeSkill", triage),
      callOn("Give it to yourself", "giveSkill", { skill: "triage-bugs", worker: "otto" })
    ]);
    try {
      const otto = await lab.conversation();
      await lab.answer((await lab.say(otto, "Write a triage skill."))[0]!, "approve");
      const asked = await lab.say(otto, "Give it to yourself.");
      expect(asked[0]!.message).toBe('Give skill "triage-bugs" to worker "otto"?');
      expect(await lab.ottoSkills(), "nothing is written before the user's yes").toBeUndefined();
      await lab.answer(asked[0]!, "approve");
      expect(await lab.ottoSkills()).toEqual(["triage-bugs"]);

      lab.prompts.length = 0;
      await lab.say(otto, "hello");
      expect(lab.prompts.join("\n")).toContain(triage.description);
    } finally {
      await lab.h.dispose();
    }
  });

  it("brings an edit of the skill to a worker already holding a copy", async () => {
    const edited = { ...triage, description: "Sort a bug report by its severity." };
    const lab = open([
      callOn("Write a triage skill", "writeSkill", triage),
      callOn("Give it to yourself", "giveSkill", { skill: "triage-bugs", worker: "otto" }),
      callOn("Change the triage skill", "writeSkill", edited)
    ]);
    try {
      const otto = await lab.conversation();
      await lab.answer((await lab.say(otto, "Write a triage skill."))[0]!, "approve");
      await lab.answer((await lab.say(otto, "Give it to yourself."))[0]!, "approve");
      await lab.say(otto, "hello");
      const held = async () =>
        // otto's skill drawer: its own copies, in the agent flow's bucket.
        Object.entries(await lab.stored("", true))
          .filter(([key]) => key.endsWith("triage-bugs/SKILL.md"))
          .map(([, entry]) => (entry.state as { description?: string }).description);
      expect(await held(), "otto's turn seeded its copy").toEqual([triage.description]);

      const asked = await lab.say(otto, "Change the triage skill.");
      expect(asked[0]!.message).toBe(`Replace skill "triage-bugs": ${edited.description}?`);
      await lab.answer(asked[0]!, "approve");
      await lab.say(otto, "hello again");
      expect(await held()).toEqual([edited.description]);
    } finally {
      await lab.h.dispose();
    }
  });

  it.each([
    ["a skill nobody wrote", { skill: "nope", worker: "otto" }, /No skill "nope"/],
    ["a worker not on the roster", { skill: "house-style", worker: "nobody" }, /No worker "nobody"/],
    ["a skill the worker already has", { skill: "house-style", worker: "eng.tasker" }, /already has skill "house-style"/]
  ])("refuses %s before asking", async (_case, args, reason) => {
    const lab = open([callOn("Give the skill", "giveSkill", args)]);
    try {
      expect(await lab.say(await lab.conversation(), "Give the skill.")).toHaveLength(0);
      expect(lab.said()).toMatch(reason);
    } finally {
      await lab.h.dispose();
    }
  });
});
