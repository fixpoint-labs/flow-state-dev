/**
 * Where the tables live, per user: a record per table, one per document with its answers, and one
 * per document's text, whose content is the PDF it came from. Apart, so documents read side by side
 * don't fight over one record, and the table can be drawn without loading every text.
 */
import { createHash } from "node:crypto";
import { defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext, ResourceFile } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Cell, type Document, GIVEN_UP, KINDS, NO_CELL, type Question, Refused, type Table } from "../ui/rules";

const kind = z.enum(KINDS);
// `satisfies` holds each record to the shape the rules read, so a field added to one and not the other doesn't compile.
export const questionSchema = z.object({ id: z.string(), text: z.string(), kind }) satisfies z.ZodType<Question>;
export const tableSchema = z.object({ id: z.string(), name: z.string(), sample: z.boolean(), createdAt: z.number(), questions: z.array(questionSchema) }) satisfies z.ZodType<Table>;
/** The questions a model suggested, kept until every document it looked at is gone. `questions` is `null` while `run` is still looking, since `at`. */
const suggestedSchema = z.object({ run: z.string(), at: z.number(), from: z.array(z.string()), questions: z.array(questionSchema.omit({ id: true })).nullable().default(null) });
const storedTable = tableSchema.extend({ suggested: suggestedSchema.nullable().default(null) });
type StoredTable = z.infer<typeof storedTable>;
export type Suggestion = NonNullable<z.infer<typeof suggestedSchema>["questions"]>[number];
const answer = z.string().nullable().default(null);
const cellSchema = z.object({
  reading: z
    .object({
      answer,
      quote: z.string(),
      at: z.object({ start: z.number(), end: z.number(), page: z.number().nullable().default(null) }).nullable().default(null),
      doubt: z.string(),
      asked: z.string(),
      version: z.string(),
    })
    .nullable()
    .default(null),
  check: z.object({ answer, read: answer, asked: z.string(), version: z.string() }).nullable().default(null),
  mark: z.object({ run: z.string(), at: z.number(), asked: z.string(), version: z.string() }).nullable().default(null),
  trouble: z.string().nullable().default(null),
}) satisfies z.ZodType<Cell, z.ZodTypeDef, unknown>;
export const documentSchema = z.object({
  id: z.string(),
  table: z.string(),
  name: z.string(),
  addedAt: z.number(),
  version: z.string(),
  pages: z.number().nullable().default(null),
  scans: z.number(),
  file: z.string().nullable().default(null),
  cells: z.record(cellSchema),
}) satisfies z.ZodType<Document, z.ZodTypeDef, unknown>;
const textSchema = z.object({ text: z.string(), version: z.string() });

const shared = { scope: "user", flowIsolation: false, prefetchMode: "lazy" } as const;
export const resources = {
  documentTables: defineResourceCollection({ ...shared, pattern: "document-table/tables/*", stateSchema: storedTable }),
  documentTableDocuments: defineResourceCollection({ ...shared, pattern: "document-table/documents/*", stateSchema: documentSchema, indexes: { table: (_key: string, state: { table?: unknown }) => String(state.table ?? "") } }),
  documentTableTexts: defineResourceCollection({ ...shared, pattern: "document-table/texts/*", stateSchema: textSchema, client: { content: { read: true } } }),
} as const;

type Ref<T> = { readonly state: T; writeFile: (file: ResourceFile) => Promise<void> };
type Rows<T> = {
  getOptional: (key: string) => Promise<Ref<T> | undefined>;
  create: (key: string, initial: T, options?: { replace?: boolean }) => Promise<Ref<T>>;
  list: () => Promise<Ref<T>[]>;
  findBy: (index: string, value: string) => Promise<Ref<T>[]>;
  delete: (key: string) => Promise<void>;
};
const rows = (ctx: BlockContext) => ctx.resources as unknown as { documentTables: Rows<StoredTable>; documentTableDocuments: Rows<Document>; documentTableTexts: Rows<{ text: string; version: string }> };

export const newId = (prefix: string): string => `${prefix}${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
export const versionOf = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

export const allTables = async (ctx: BlockContext): Promise<Table[]> => (await rows(ctx).documentTables.list()).map((ref) => ref.state).sort((a, b) => b.createdAt - a.createdAt);
export const allDocuments = async (ctx: BlockContext): Promise<Document[]> => (await rows(ctx).documentTableDocuments.list()).map((ref) => ref.state);
export async function tableOf(ctx: BlockContext, id: string): Promise<Table> {
  const ref = await rows(ctx).documentTables.getOptional(id);
  if (ref === undefined) throw new Refused("That table was deleted.");
  return ref.state;
}
export const documentsOf = async (ctx: BlockContext, table: string): Promise<Document[]> =>
  (await rows(ctx).documentTableDocuments.findBy("table", table)).map((ref) => ref.state).sort((a, b) => a.addedAt - b.addedAt || a.name.localeCompare(b.name));
export const textOf = async (ctx: BlockContext, document: string): Promise<{ text: string; version: string } | undefined> => (await rows(ctx).documentTableTexts.getOptional(document))?.state;

/** Change one record in one step, from what it holds now. Answers `undefined` when it was deleted meanwhile. */
async function change<T extends object>(list: Rows<T>, key: string, next: (now: T) => T): Promise<T | undefined> {
  return retryOnConflict(async () => {
    const ref = await list.getOptional(key);
    if (ref === undefined) return undefined;
    return (await updateStateWith(ref as never, ((now: T) => {
      const state = next(now);
      return { state, result: state };
    }) as never)) as T;
  });
}
export const changeTable = (ctx: BlockContext, id: string, next: (now: StoredTable) => StoredTable) => change(rows(ctx).documentTables, id, next);
export const changeDocument = (ctx: BlockContext, id: string, next: (now: Document) => Document) => change(rows(ctx).documentTableDocuments, id, next);
/** Change some of a document's cells, by question. */
export const changeCells = (ctx: BlockContext, id: string, questions: readonly string[], next: (now: Cell, question: string, document: Document) => Cell) =>
  changeDocument(ctx, id, (now) => ({ ...now, cells: { ...now.cells, ...Object.fromEntries(questions.map((question) => [question, next(now.cells[question] ?? NO_CELL, question, now)])) } }));

export const addTable = async (ctx: BlockContext, table: Table): Promise<void> => void (await rows(ctx).documentTables.create(table.id, { ...table, questions: [...table.questions], suggested: null }));
/** Take on the search for questions, or learn what another found or is still looking for. `anew`: look again even so. */
export async function takeSuggesting(ctx: BlockContext, id: string, run: string, from: readonly string[], anew: boolean): Promise<readonly Suggestion[] | "mine" | "another"> {
  const there = new Set((await documentsOf(ctx, id)).map((one) => one.id));
  let found: readonly Suggestion[] | "mine" | "another" = "mine";
  const after = await changeTable(ctx, id, (now) => {
    const last = now.suggested;
    const holds = !anew && last !== null && last.from.some((one) => there.has(one));
    found = holds && last.questions !== null ? last.questions : holds && Date.now() - last.at < GIVEN_UP ? "another" : "mine";
    return found === "mine" ? { ...now, suggested: { run, at: Date.now(), from: [...from], questions: null } } : now;
  });
  if (after === undefined) throw new Refused("That table was deleted.");
  return found;
}
/** Keep what `run` found. Nothing found: the next one to ask looks again. */
export const keepSuggested = (ctx: BlockContext, id: string, run: string, questions: readonly Suggestion[]) =>
  changeTable(ctx, id, (now) => (now.suggested?.run !== run ? now : { ...now, suggested: questions.length === 0 ? null : { ...now.suggested, questions: [...questions] } }));
/** Keep `original` with the document's text, in place of the one there. It goes when the document does. */
export async function keepOriginal(ctx: BlockContext, id: string, original: ResourceFile | undefined): Promise<void> {
  if (original !== undefined) await (await rows(ctx).documentTableTexts.getOptional(id))?.writeFile(original);
}
export async function addDocument(ctx: BlockContext, document: Document, text: string, original?: ResourceFile): Promise<void> {
  // The text and its PDF first: a document in the table can always be opened.
  await rows(ctx).documentTableTexts.create(document.id, { text, version: document.version }, { replace: true });
  try {
    await keepOriginal(ctx, document.id, original);
  } catch (error) {
    await rows(ctx).documentTableTexts.delete(document.id);
    throw error;
  }
  await rows(ctx).documentTableDocuments.create(document.id, document);
}
/** Put a new text and file in a document's place. Its answers stay, and show as out of date. */
export async function replaceDocument(ctx: BlockContext, id: string, text: string, from: Pick<Document, "pages" | "scans" | "file">, original?: ResourceFile): Promise<void> {
  const version = versionOf(text);
  // The PDF first: if it can't be kept, the document stays as it was.
  await keepOriginal(ctx, id, original);
  await rows(ctx).documentTableTexts.create(id, { text, version }, { replace: true });
  await changeDocument(ctx, id, (now) => ({ ...now, ...from, version, cells: Object.fromEntries(Object.entries(now.cells).map(([question, cell]) => [question, { ...cell, mark: null, trouble: null }])) }));
}
export async function removeDocument(ctx: BlockContext, id: string): Promise<void> {
  await rows(ctx).documentTableDocuments.delete(id);
  await rows(ctx).documentTableTexts.delete(id);
}
export async function removeTable(ctx: BlockContext, id: string): Promise<void> {
  for (const document of await documentsOf(ctx, id)) await removeDocument(ctx, document.id);
  await rows(ctx).documentTables.delete(id);
}
