/** What the `questionnaires` plugin's two tests share: a model that looks for answers as told, and a few sent actions. */
import { deflateRawSync } from "node:zlib";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { viewRef, type Client } from "@flow-state-dev/client";
import { say } from "./example-plugin-host";

export const SLUG = "questionnaires";
export const POLICY = `Encryption. Customer data is encrypted at rest with AES-256.

Backups. We test restoring from a backup twice a year.`;

/** One question as the model saw it, and what it saw beside it. */
export interface Asked {
  readonly question: string;
  /** The ref of the library entry whose text holds `words`. */
  readonly entry: (words: string) => string | null;
  readonly passage: (words: string) => string;
  readonly prompt: string;
}
type Told = { nearest?: string | null; same?: string | null; choice?: string | null; answer?: string | null; quotes?: { passage: string; words: string }[]; missing?: string | null };

const refOf = (prompt: string, tag: string, words: string) => [...prompt.matchAll(new RegExp(`<${tag} ref="(\\w+)">([\\s\\S]*?)</${tag}>`, "g"))].find((one) => one[2]!.includes(words))?.[1] ?? null;

/** A model whose looks answer each question with `tell`, the prompts it got, and the model each call asked for. `tell` may throw, as a model call fails. */
export function lookingModel(tell: (asked: Asked) => Told | Promise<Told>): { resolver: ModelResolver; prompts: string[]; models: () => string[] } {
  const prompts: string[] = [];
  const models = new Set<string>();
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const prompt = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    if (!prompt.includes("<questions>")) return say('{"items":[]}');
    prompts.push(prompt);
    const answers = [];
    for (const [, ref, body] of prompt.matchAll(/<question ref="(Q\d+)"[^>]*>([\s\S]*?)<\/question>/g)) {
      const told = await tell({ question: body!.trim().split("\n").at(-1)!, entry: (words) => refOf(prompt, "entry", words), passage: (words) => refOf(prompt, "passage", words) ?? "P0", prompt });
const { nearest, same, choice, answer, quotes, missing } = told;
      answers.push({ question: ref, nearest: nearest ?? "", same: same ?? "", choice: choice ?? "None", covers: answer ? "all" : "none", answer: answer ?? "", quotes: quotes ?? [], missing: missing ?? "" });
    }
    return say(JSON.stringify({ answers })) as GeneratorModelResult;
  };
  const model: GeneratorModel = { modelId: "scripted/questionnaires", generate: step, generateStep: step };
  return { resolver: Object.assign((id: string) => (models.add(id), model), { resolveId: (id: string) => id }), prompts, models: () => [...models] };
}

/** Run one of the plugin's actions to its end. */
export async function run<T = { refused?: string }>(client: Client, action: string, input: Record<string, unknown>, options: object = {}): Promise<T> {
  const done = await (await client.flow(SLUG).send(action, input, { sessionId: `t-${Math.random().toString(36).slice(2)}`, ...options })).result({ pollMs: 20 });
  if (done.status !== "completed") throw new Error(`${action}: ${done.error?.message}`);
  return done.output as T;
}
export const read = async <T>(client: Client, view: string, input: object = {}): Promise<T> => (await client.view(viewRef(SLUG, view), input as never)).value as T;

/** A form of `questions` with a Yes/No column, as the load screen sends it. */
export const form = (id: string, questions: readonly string[], more: object = {}) => ({
  id,
  name: "Security review",
  customer: "Northwind",
  due: null,
  file: null,
  tabs: [
    {
      name: "Sheet1",
      columns: { question: 0, choice: 1, answer: 2 },
      loose: [],
      rows: [["Question", "Yes/No", "Comment"], ...questions.map((question) => [question, "", ""])],
      questions: questions.map((question, at) => ({ row: at + 1, section: "", question, before: questions[at - 1] ?? null, also: [] })),
    },
  ],
  ...more,
});
export const answer = (id: string, question: string, words: string, more: object = {}) => ({ id, wordings: [{ says: question, after: null, under: "" }], choice: null, answer: words, owner: "Priya", source: null, reviewBy: "2099-01-01", version: null, ...more });

/** A zip archive, as Excel and Word write one. */
export function zip(parts: Record<string, string>): Uint8Array {
  const [files, list]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const [name, text] of Object.entries(parts)) {
    const data = deflateRawSync(Buffer.from(text));
    const file = Buffer.alloc(30);
    file.writeUInt32LE(0x04034b50, 0);
    file.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    files.push(file, Buffer.from(name), data);
    list.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...files, ...list, end]));
}
/** A cell of a sheet's XML that holds text. */
export const cell = (at: string, text: string): string => `<c r="${at}" s="4" t="inlineStr"><is><t>${text}</t></is></c>`;
/** A workbook made as large customers make them: the column names again over each section, numbers beside the questions, lists on a hidden sheet, and cells the form fills in itself. */
export const workbook = (): Record<string, string> => ({
  "[Content_Types].xml": "<Types/>",
  "xl/workbook.xml": '<workbook><sheets><sheet name="Read me" r:id="r1"/><sheet name="Security" r:id="r2"/><sheet name="Lists" state="hidden" r:id="r3"/></sheets><definedNames><definedName name="yes">Lists!$A$1:$A$3</definedName></definedNames><calcPr calcId="1"/></workbook>',
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/><Relationship Id="r3" Target="worksheets/sheet3.xml"/></Relationships>',
  "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1">${cell("A1", "Who fills this in?")}</row></sheetData></worksheet>`,
  "xl/worksheets/sheet2.xml": `<worksheet><cols/><sheetData>${[
    `<row r="1">${cell("A1", "Vendor response")}</row>`,
    `<row r="2">${cell("A2", "GEN-01")}${cell("B2", "Company name")}<c r="C2" s="7"/></row>`,
    `<row r="3">${cell("A3", "GEN-02")}${cell("B3", "Company country")}<c r="C3"><f>Lists!A9</f><v>Norway</v></c></row>`,
    `<row r="4" spans="1:5">${cell("A4", "Required questions")}${cell("C4", "Answer")}${cell("D4", "Additional information")}${cell("E4", "Guidance")}</row>`,
    `<row r="5">${cell("A5", "ENC-01")}${cell("B5", "Is customer data encrypted at rest?")}<c r="C5" s="9"/><c r="E5"><f>IF(C5="Yes","Good","")</f><v/></c></row>`,
    `<row r="6" spans="1:2">${cell("A6", "ENC-02")}${cell("B6", "Are backups encrypted?")}</row>`,
    `<row r="7">${cell("A7", "Access")}${cell("C7", "Answer")}${cell("D7", "Additional information")}</row>`,
    `<row r="8">${cell("A8", "ACC-01")}${cell("B8", "Do you use SSO?")}${cell("C8", "Insert your answer here.")}</row>`,
    `<row r="9">${cell("A9", "ACC-02")}${cell("B9", "Do you review access?")}${cell("C9", "Yes")}${cell("D9", "Last year’s words")}</row>`,
    `<row r="10">${cell("A10", "ACC-03")}${cell("B10", "How do you remove access?")}</row>`,
  ].join("")}</sheetData><conditionalFormatting sqref="C5"/><dataValidations><dataValidation type="list" sqref="C5:C6 C8:C9"><formula1>yes</formula1></dataValidation></dataValidations></worksheet>`,
  "xl/worksheets/sheet3.xml": `<worksheet><sheetData><row r="1">${cell("A1", "Yes")}</row><row r="2">${cell("A2", "No")}</row><row r="3">${cell("A3", "Partial")}</row></sheetData></worksheet>`,
  "xl/vbaProject.bin": "\u0001 not ours to read",
});
