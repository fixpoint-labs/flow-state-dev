/**
 * Writing skills from a conversation: `writeSkill` and `giveSkill`, the
 * skill half of shaping the user's team, beside `hire` and `fire`
 * (`./roster-tools`).
 *
 * - `writeSkill` creates or replaces one of the user's own skills
 *   (`./own-skills`): a name, a one-line description and its instructions,
 *   stored as a `SKILL.md` per user. Nothing restarts: a worker that names it
 *   reads it on its next turn, and one already holding a copy gets the new
 *   text then too.
 * - `giveSkill` adds a skill, one of the user's own or one the files register,
 *   to a worker on the user's roster. It is the roster's own `edit`
 *   (`./hire-blocks`), so a standard worker gets the user's copy of it under
 *   the same id, as the Edit teammate form makes, the worker using the tool
 *   included.
 *
 * Both run only on a turn the user's own message started, check everything
 * the write would refuse first, and wait for the user's approval, a stock
 * `user_approval`, as a hire does: text the worker read in the user's turn
 * could ask for a skill, and a skill is instructions the worker then follows.
 *
 * Its one preset, `tools`, carries both. A worker gets it by picking it in
 * its own file, or by naming the tools in its `tools:` line:
 *
 * ```yaml
 * mixins:
 *   writeSkills: [tools]
 * ```
 */
import { containsSecret, defineMixin, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext, ResourceCollectionRef, SkillState } from "@flow-state-dev/core/types";
import { parseSkillMd, serializeSkillMd } from "@flow-state-dev/orchestration";
import { z } from "zod";
import { isUserTurn } from "../standing-rules/user-turn-read";
import { createWorkerHireBlocks, type HireChecks } from "./hire-blocks";
import type { WorkerInstallation } from "./installation";
import { OWN_SKILLS_RESOURCE, WORKERS_RESOURCE } from "./keys";
import { parseWorkerResourceState } from "./worker-row";

/** The mixin's name, as a worker file names it. */
const WRITE_SKILLS_MIXIN = "writeSkills";

const writeSkillInput = z
  .object({
    /** The skill's name: lowercase letters, digits and single hyphens. */
    name: z.string().min(1),
    /** One line on what it is for, which a worker reads to decide to load it. */
    description: z.string().min(1),
    /** What the worker does when it loads the skill: the `SKILL.md` body, in Markdown. */
    instructions: z.string().min(1)
  })
  .strict();

const giveSkillInput = z
  .object({
    /** The skill's name. */
    skill: z.string().min(1),
    /** The id of the worker on the user's roster that gets it. */
    worker: z.string().min(1)
  })
  .strict();

/** Refuse unless the user's own message started this turn. */
function refuseUnasked(ctx: BlockContext, what: string): void {
  if (!isUserTurn(ctx)) {
    throw new Error(`A skill is ${what} only on a turn the user's own message started; this one can't. Nothing was written.`);
  }
}

/** Refuse when there is nobody to ask: the write waits for the user's yes. */
function refuseUnaskable(ctx: BlockContext): void {
  if (ctx.suspend === undefined) {
    throw new Error("This server can't ask the user to approve, and a skill is written only on their yes. Nothing was written.");
  }
}

/** The `SKILL.md` `input` writes, checked as a worker would load it. */
function skillMdOf(input: z.output<typeof writeSkillInput>): string {
  const skillMd = serializeSkillMd({ name: input.name, description: input.description } as SkillState, input.instructions);
  try {
    parseSkillMd(skillMd, { expectedName: input.name });
  } catch (error) {
    throw new Error(`Skill "${input.name}" can't be written: ${(error as Error).message.replace(/\.$/, "")}. Nothing was written.`);
  }
  return skillMd;
}

/** The skills worker `id` holds now: its row's, or a standard worker's file's when the user has no copy. */
async function heldSkills(installation: WorkerInstallation, ctx: BlockContext, id: string): Promise<string[] | undefined> {
  const stored = await (ctx.resources[WORKERS_RESOURCE] as ResourceCollectionRef).getOptional(id);
  if (stored !== undefined) {
    const parsed = parseWorkerResourceState(stored.state);
    if ("problem" in parsed) throw new Error(`Worker "${id}" can't be read: ${parsed.problem}. Nothing was written.`);
    return parsed.worker.skills;
  }
  const file = installation.standardWorker(id);
  return file === undefined ? undefined : (file.skills ?? []).map((skill) => skill.name);
}

/**
 * `writeSkill` and `giveSkill` over `installation`, as the mixin
 * `writeSkills`. `checks` is what the roster's own edit is checked against:
 * pass the app's `hire` config, as `hireWorkersMixin` takes it.
 */
export function writeSkillsMixin(installation: WorkerInstallation, checks: HireChecks = {}) {
  const blocks = createWorkerHireBlocks(installation, checks);
  const resources = { ...installation.resources };

  const checkWrite = handler({
    name: "workforce-write-skill-check",
    inputSchema: writeSkillInput,
    outputSchema: z.void(),
    resources,
    execute: async (input, ctx) => {
      refuseUnasked(ctx, "written");
      skillMdOf(input);
      if (installation.registersSkill(input.name)) {
        throw new Error(`"${input.name}" is a skill this app's files register, which only its folder changes. Pick another name. Nothing was written.`);
      }
      if (containsSecret(JSON.stringify(input))) {
        throw new Error(`Skill "${input.name}" carries something shaped like an API key. A key never goes in a skill: the server reads it from its environment. Nothing was written.`);
      }
      refuseUnaskable(ctx);
      const replaces = (await ctx.resources[OWN_SKILLS_RESOURCE].getOptional(input.name)) !== undefined;
      await ctx.suspend!({
        reason: "user_approval",
        message: `${replaces ? "Replace" : "Write"} skill "${input.name}": ${input.description}?`,
        data: { skill: input.name, description: input.description, instructions: input.instructions, replaces },
        allow: ["approve", "reject"]
      });
    }
  });

  const write = handler({
    name: "workforce-write-skill",
    inputSchema: writeSkillInput,
    outputSchema: z.object({ name: z.string() }),
    resources,
    execute: async (input, ctx) => {
      await ctx.resources[OWN_SKILLS_RESOURCE].create(input.name, { skillMd: skillMdOf(input), writtenAt: new Date().toISOString() }, { replace: true });
      return { name: input.name };
    }
  });

  /** What `giveSkill` changes: the worker's skills with `skill` added, after every check. */
  const checkedGive = async (input: z.output<typeof giveSkillInput>, ctx: BlockContext): Promise<string[]> => {
    if (!installation.registersSkill(input.skill) && (await installation.ownSkills(ctx, [input.skill])).length === 0) {
      throw new Error(`No skill "${input.skill}": write it with writeSkill first, or name one this app registers. Nothing was written.`);
    }
    const held = await heldSkills(installation, ctx, input.worker);
    if (held === undefined) throw new Error(`No worker "${input.worker}" on the user's roster. Nothing was written.`);
    if (held.includes(input.skill)) throw new Error(`Worker "${input.worker}" already has skill "${input.skill}". Nothing was written.`);
    return [...held, input.skill];
  };

  const checkGive = handler({
    name: "workforce-give-skill-check",
    inputSchema: giveSkillInput,
    outputSchema: z.void(),
    resources,
    execute: async (input, ctx) => {
      refuseUnasked(ctx, "given");
      await checkedGive(input, ctx);
      refuseUnaskable(ctx);
      await ctx.suspend!({
        reason: "user_approval",
        message: `Give skill "${input.skill}" to worker "${input.worker}"?`,
        data: { skill: input.skill, worker: input.worker },
        allow: ["approve", "reject"]
      });
    }
  });

  // Read again after the yes: the roster may have changed while the user decided.
  const toEdit = handler({
    name: "workforce-give-skill-edit",
    inputSchema: giveSkillInput,
    outputSchema: z.object({ id: z.string(), skills: z.array(z.string()) }),
    resources,
    execute: async (input, ctx) => ({ id: input.worker, skills: await checkedGive(input, ctx) })
  });

  const writeSkill = sequencer({
    name: "writeSkill",
    description:
      "Write one of the user's own skills, or replace one they have: `name` a short lowercase slug, `description` one line on " +
      "when to use it, and `instructions` what to do when it is loaded, in Markdown. Only when the user asks for one. Everything is " +
      "checked first, and a refusal says why; then the user approves it before it is written. A skill does nothing until a worker " +
      "has it: give it with giveSkill. Never put an API key in a skill.",
    inputSchema: writeSkillInput,
    outputSchema: z.object({ name: z.string() })
  })
    .tap(checkWrite)
    .step(write);

  const giveSkill = sequencer({
    name: "giveSkill",
    description:
      "Give a skill to a worker on the user's roster, yourself included: `skill` its name (one of the user's own, or one this app " +
      "registers) and `worker` the worker's id. Only when the user asks. The user approves it before it is written; the worker " +
      "has it from its next turn.",
    inputSchema: giveSkillInput,
    outputSchema: blocks.edit.outputSchema
  })
    .tap(checkGive)
    .step(toEdit)
    .step(blocks.edit);

  return defineMixin({
    name: WRITE_SKILLS_MIXIN,
    resources,
    presets: { tools: { tools: [writeSkill, giveSkill] }, default: ["tools"] }
  });
}
