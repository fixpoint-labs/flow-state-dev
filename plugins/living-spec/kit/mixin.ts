/** What Spec Checker can do: read the project, start a spec where there is none, and record what it found. It can't change a line's words. */
import { defineMixin, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { freshId, headingText, isHeading, judge, LONGEST, numbers, Refused, type Seen, type Spec, stampOf } from "../ui/rules";
import { flat, LABEL, reason } from "../ui/words";
import { listFiles, projectFolder, readLines, searchFiles } from "./files";
import { editSpec, readShown, resources } from "./store";

const CHECKER = "Spec Checker";
const answer = z.object({ said: z.string() });

/** The spec as Spec Checker reads it. A line's code carries a print of its words, so a proof of older words is refused. */
export function specInWords(spec: Spec, seen: Seen): string {
  if (spec.title === "") return "There is no spec yet.";
  const verdicts = judge(spec, seen);
  const number = numbers(spec);
  return [
    `Spec: ${spec.title}`,
    ...spec.lines.map((line) => {
      if (isHeading(line.text)) return `(heading) ${headingText(line.text)}`;
      const verdict = verdicts.get(line.id)!;
      const leans = line.leans.map((id) => number.get(id)).filter(Boolean);
      const job = line.job === null ? "" : ` Waits for task ${line.job.task}.`;
      return `Line ${number.get(line.id)}, code ${line.id}.${stampOf(spec, line)}: “${line.text}” ${LABEL[verdict.state]}. ${flat(reason(spec, line, verdict, seen, {}))}${leans.length === 0 ? "" : ` Leans on line ${leans.join(", ")}.`}${job}`;
    }),
  ].join("\n");
}

/** The line a code names, refused when its words changed since the code was read. */
function idIn(spec: Spec, code: string): { id: string; stamp: string } {
  const [id = "", stamp = ""] = code.trim().split(".");
  const line = spec.lines.find((one) => one.id === id);
  if (line === undefined) throw new Refused(`No line has the code ${code}. Read the spec again.`);
  if (stampOf(spec, line) !== stamp) throw new Refused(`Line ${numbers(spec).get(id)} changed since you read it. Read the spec again.`);
  return { id, stamp };
}

/** A tool's answer in words, a refusal too. */
const inWords = async (work: () => Promise<string>): Promise<{ said: string }> => {
  try {
    return { said: await work() };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { said: `Not done. ${error.message}` };
  }
};

const readLivingSpec = handler({
  name: "readLivingSpec",
  description: "Read the living spec: every line with its code, whether it is proven, and why. Read it before you check a line: the codes change when the words do.",
  inputSchema: z.object({}),
  outputSchema: answer,
  resources,
  execute: async (_input, ctx) => {
    const { spec, seen } = await readShown(ctx);
    return { said: specInWords(spec, seen) };
  },
});

const startLivingSpec = handler({
  name: "startLivingSpec",
  description: "Write the living spec's first draft. Only works while there is no spec.",
  inputSchema: z.object({
    title: z.string().describe(`What it is about, a few words, at most ${LONGEST.title} characters.`),
    lines: z.array(z.string()).describe("Each line one plain statement that is either true of the project or not, at most 120 characters."),
  }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) =>
    inWords(async () => {
      const lines = input.lines.map((text) => ({ id: freshId("l"), text }));
      const { spec, seen, refused } = await editSpec(ctx, CHECKER, () => [{ do: "start", title: input.title, lines }]);
      return refused === undefined ? specInWords(spec, seen) : `Not done. ${refused}`;
    }),
});

const lineCode = z.string().describe("The line's whole code, as readLivingSpec gives it.");
const record = (says: "yes" | "no" | "unsure") => (input: { line: string; path: string; text: string; note: string; leansOn?: string[] }, ctx: BlockContext) =>
  inWords(async () => {
    if (says === "yes" && input.path.trim() === "") throw new Refused("A proof needs a file in the project and the text in it.");
    const { spec, seen, refused } = await editSpec(ctx, CHECKER, (now) => [
      { do: "check", ...idIn(now, input.line), says, note: input.note.replace(/`/g, ""), path: input.path.replace(/^\.\//, ""), quote: input.text, leans: (input.leansOn ?? []).map((code) => idIn(now, code).id) },
    ]);
    if (refused !== undefined) return `Not done. ${refused}`;
    const line = spec.lines.find((one) => one.id === input.line.trim().split(".")[0]);
    if (line === undefined) return "Recorded, and the line was removed since.";
    const verdict = judge(spec, seen).get(line.id)!;
    return `Recorded. Line ${numbers(spec).get(line.id)} is now: ${LABEL[verdict.state]}. ${flat(reason(spec, line, verdict, seen, {}))} Its code is ${line.id}.${stampOf(spec, line)}.`;
  });

const proveSpecLine = handler({
  name: "proveSpecLine",
  description: "Record proof that a line of the living spec is true: a file and the exact text in it that shows it. Refused when the file doesn't hold that text, holds it more than once, or only in a comment.",
  inputSchema: z.object({
    line: lineCode,
    path: z.string().describe("The file, from the project's top folder."),
    text: z.string().describe("The text in the file that shows it, copied exactly. One statement, the shortest that would have to change if the line stopped being true, to its end, such as `MAX = 7;`. Code, not a comment. It must be in the file only once: if it is there more often, add the line before it. Usually under 120 characters."),
    note: z.string().describe("Why that text shows the line is true, one short plain sentence for somebody who doesn't read code, at most 70 characters."),
    leansOn: z.array(z.string()).optional().describe("Codes of the other lines this proof took for granted: if their words changed, this one would have to be checked again. Usually none."),
  }),
  outputSchema: answer,
  resources,
  execute: record("yes"),
});

const disproveSpecLine = handler({
  name: "disproveSpecLine",
  description: "Record that a line of the living spec isn't true of the project today, and what shows it.",
  inputSchema: z.object({
    line: lineCode,
    note: z.string().describe("What is true instead, or what is missing, one plain sentence, at most 110 characters."),
    path: z.string().describe("The file that shows it. Empty when nothing in the project does what the line says."),
    text: z.string().describe("The text in that file, copied exactly, at most 120 characters. Empty when there is no file."),
  }),
  outputSchema: answer,
  resources,
  execute: record("no"),
});

const leaveSpecLineOpen = handler({
  name: "leaveSpecLineOpen",
  description: "Record that the project's files can't show whether a line of the living spec is true, and what the user could try to find out.",
  inputSchema: z.object({ line: lineCode, note: z.string().describe("What the files don't show, and what the user could try, one plain sentence, at most 140 characters.") }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => record("unsure")({ ...input, path: "", text: "" }, ctx),
});

const under = z.string().describe("Only this folder. Empty for the whole project.");
const listSpecFiles = handler({
  name: "listSpecFiles",
  description: "List the project's files as they are on disk now.",
  inputSchema: z.object({ folder: under }),
  outputSchema: answer,
  execute: (input, ctx) => inWords(() => listFiles(projectFolder(ctx), input.folder)),
});
const searchSpecFiles = handler({
  name: "searchSpecFiles",
  description: "Find text in the project's files as they are on disk now. Plain text, not a pattern. Upper and lower case count as the same.",
  inputSchema: z.object({ text: z.string().describe("The text to find, a word or a few."), folder: under }),
  outputSchema: answer,
  execute: (input, ctx) => inWords(() => searchFiles(projectFolder(ctx), input.text, input.folder)),
});
const readSpecFile = handler({
  name: "readSpecFile",
  description: "Read up to 250 lines of one of the project's files as it is on disk now.",
  inputSchema: z.object({ path: z.string().describe("The file, from the project's top folder."), from: z.number().int().min(1).describe("The first line to read, 1 for the start.") }),
  outputSchema: answer,
  execute: (input, ctx) => inWords(() => readLines(projectFolder(ctx), input.path, input.from)),
});

export const mixin = defineMixin({
  name: "livingSpec",
  resources,
  presets: {
    tools: { tools: [readLivingSpec, startLivingSpec, proveSpecLine, disproveSpecLine, leaveSpecLineOpen, listSpecFiles, searchSpecFiles, readSpecFile] },
    default: ["tools"],
  },
});
