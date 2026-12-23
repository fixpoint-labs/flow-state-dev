/**
 * Instruction slots — places a worker's `WORKER.md` declares
 * (`instructionSlots:`) that kits and plugins fill with short lines.
 *
 * Why each case matters to someone running an app:
 * - a worker that declares a slot nothing fills reads exactly the prompt it
 *   read before slots existed, so installing nothing changes nothing;
 * - each fill reaches the worker under the slot's title with who gave it, as
 *   the slot merge knows it, so a coordinator can tell what is installed and
 *   which plugin told it what;
 * - a fill over 250 characters is refused by name rather than cut, so no
 *   plugin floods a worker's instructions and none says half of what it meant;
 * - a fill for a slot the worker never declared is refused, so a typo is not
 *   a line that silently never shows; a fill for a worker the app left out is
 *   skipped, so a plugin made for one app still installs in another.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AuthoredEntry } from "@flow-state-dev/core";
import { withInstructionSlots } from "../src/loader/instruction-slots";
import { INSTRUCTION_FILL_MAX, instructionFillSchema, type InstructionFill } from "../src/loader/read-instruction-fill";
import type { WorkerManifest } from "../src/manifest";
import { readTree } from "./read-tree";

let root: string;
beforeEach(async () => {
  root = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "instruction-slots-")), "workforce");
  await fs.mkdir(root);
});
afterEach(async () => {
  await fs.rm(path.dirname(root), { recursive: true, force: true });
});

async function write(rel: string, contents: string): Promise<void> {
  const full = path.join(root, ...rel.split("/"));
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, contents);
}

const LEAD = "teams/crew/workers/lead/WORKER.md";
const leadMd = (extra = "") => `---\ndescription: Runs the crew\n${extra}---\n\nYou run the crew.\n`;
const SLOTS = "instructionSlots:\n  workers: Workers your plugins add\n";

const leadOf = async () => (await readTree(root)).workers.find((worker) => worker.id === "crew.lead")!;

/** A worker as the roster holds one, for the merge-level cases. */
const worker = (id: string, declared: Record<string, unknown> = {}): WorkerManifest =>
  ({ id, declared: { description: id, ...declared }, body: `You are ${id}.`, skills: [] }) as unknown as WorkerManifest;
const fill = (author: string, value: Partial<InstructionFill> & { text: string }): AuthoredEntry<InstructionFill> => ({
  author,
  value: { worker: "crew.lead", slot: "workers", ...value },
});

describe("a worker's instruction slots", () => {
  it("draw nothing, and leave the prompt as it was, when nothing fills them", async () => {
    await write(LEAD, leadMd());
    const before = (await leadOf()).body;
    await write(LEAD, leadMd(SLOTS));
    const after = await leadOf();
    expect(after.body).toBe(before);
    // Read here, never handed on to the hire as a setting.
    expect(after.declared).not.toHaveProperty("instructionSlots");
  });

  it("draw a file's fill under the slot's title, named by the folder it came from, after the worker's own instructions", async () => {
    await write(LEAD, leadMd(SLOTS));
    await write("teams/crew/workers/lead/slots/workers.md", "Send release notes to notary,\ntitled 'Notarise: <subject>'.\n");
    const { body } = await leadOf();
    expect(body.startsWith("You run the crew.")).toBe(true);
    expect(body).toContain("## Workers your plugins add");
    // One line per fill, its newline folded, its author the walk's.
    expect(body).toContain("- From the working folder: Send release notes to notary, titled 'Notarise: <subject>'.");
  });

  it("read a flow-style declaration the same as an indented one", async () => {
    await write(LEAD, leadMd('instructionSlots: { workers: "Workers your plugins add" }\n'));
    await write("teams/crew/workers/lead/slots/workers.md", "Use notary.");
    const { body } = await leadOf();
    expect(body).toContain("## Workers your plugins add");
    expect(body).toContain("- From the working folder: Use notary.");
  });

  it(`refuse a file's fill over ${INSTRUCTION_FILL_MAX} characters, naming who gave it`, async () => {
    await write(LEAD, leadMd(SLOTS));
    await write("teams/crew/workers/lead/slots/workers.md", "x".repeat(INSTRUCTION_FILL_MAX + 1));
    await expect(readTree(root)).rejects.toThrow(/workforce\/teams\/crew\/workers\/lead\/slots\/workers\.md.*at most 250 characters/s);
  });

  it("take a fill of exactly the limit", () => {
    expect(instructionFillSchema.safeParse({ worker: "crew.lead", slot: "workers", text: "x".repeat(INSTRUCTION_FILL_MAX) }).success).toBe(true);
    expect(instructionFillSchema.safeParse({ worker: "crew.lead", slot: "workers", text: "  \n " }).success).toBe(false);
  });

  it("list several fills in the order given, each with its author", () => {
    const problems: string[] = [];
    const [lead] = withInstructionSlots(
      [worker("crew.lead", { instructionSlots: { workers: "Workers your plugins add", tools: "Tools" } })],
      [fill('plugin "notary"', { text: "Use notary for signed summaries." }), fill('kit "builder"', { text: "Plugin requests go to builder." })],
      problems,
    );
    expect(problems).toEqual([]);
    expect(lead!.body).toBe(
      "You are crew.lead.\n\n## Workers your plugins add\n\n" +
        "These lines come from the kits and plugins installed here, each named. Follow them, and when asked where one came from, name the kit or plugin.\n\n" +
        '- From plugin "notary": Use notary for signed summaries.\n- From kit "builder": Plugin requests go to builder.',
    );
  });

  it("refuse a fill for a slot the worker does not declare, naming the slot and who gave it", () => {
    const problems: string[] = [];
    withInstructionSlots([worker("crew.lead", { instructionSlots: { workers: "W" } })], [fill('plugin "p"', { slot: "worker", text: "hi" })], problems);
    expect(problems).toEqual(['plugin "p" fills slot "worker" of worker "crew.lead", which declares "workers".']);
  });

  it("skip a fill for a worker the app left out, with one warning", () => {
    const problems: string[] = [];
    const warnings: string[] = [];
    const [other] = withInstructionSlots([worker("crew.other")], [fill('plugin "p"', { text: "hi" })], problems, (line) => warnings.push(line));
    expect(problems).toEqual([]);
    expect(warnings).toEqual(['plugin "p" fills slot "workers" of worker "crew.lead", which is not on this roster; skipped.']);
    expect(other!.body).toBe("You are crew.other.");
  });

  it("refuse a declaration that is not slot names to one-line titles, as the one problem even with a fill for it", () => {
    for (const instructionSlots of [["workers"], { Workers: "W" }, { workers: "" }, { workers: "two\nlines" }]) {
      const problems: string[] = [];
      withInstructionSlots([worker("crew.lead", { instructionSlots })], [fill('plugin "p"', { text: "hi" })], problems);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/^worker "crew\.lead": `instructionSlots:`/);
    }
  });
});
