/** The flow behind the screens: three views they read, and what the user can do. A refusal comes back in words. */
import { defineFlow, defineView, handler, sequencer } from "@flow-state-dev/core";
import { readHarnessAttachments } from "@flow-state-dev/core/harness";
import type { BlockContext, ResourceFile } from "@flow-state-dev/core/types";
import { z } from "zod";
import { askedOf, type Cell, count, type Document, LONGEST, MOST, oneLine, PDF, type Question, Refused, scansIn, stateOf, typed, unanswered } from "../ui/rules";
import { answersSchema, read, readingOf, readInput, suggest, suggestInput, suggestionsSchema } from "./reader";
import { loadSample } from "./sample";
import { addDocument, addTable, allDocuments, allTables, changeCells, changeDocument, changeTable, documentSchema, documentsOf, keepOriginal, keepSuggested, newId, removeDocument, removeTable, replaceDocument, resources, tableOf, tableSchema, takeSuggesting, textOf, versionOf } from "./store";
import { whyFailed } from "./why-failed";

const id = z.string().min(1).max(80);
const refused = z.string().optional();
const done = z.object({ refused });
const kind = z.enum(["text", "date", "amount", "yesno"]);

/** An action whose refusals come back in words, not as a failure. */
const action = <I extends z.ZodTypeAny, O extends z.ZodRawShape>(name: string, inputSchema: I, output: O, work: (input: z.output<I>, ctx: BlockContext) => Promise<Record<string, unknown> | void>) =>
  handler({
    name,
    inputSchema,
    outputSchema: z.object(output).partial().extend({ refused }),
    resources,
    execute: (async (input: z.output<I>, ctx: BlockContext) => {
      try {
        return (await work(input, ctx)) ?? {};
      } catch (error) {
        if (error instanceof Refused) return { refused: error.message };
        throw error;
      }
    }) as never,
  });

const named = (name: string): string => {
  const said = oneLine(name);
  if (said === "") throw new Refused("Give the table a name.");
  if (said.length > LONGEST.name) throw new Refused(`Keep the name to ${LONGEST.name} characters.`);
  return said;
};

// --- Tables -------------------------------------------------------------------------------------

const newTable = action("newTable", z.object({ name: z.string() }), { table: z.string() }, async (input, ctx) => {
  const name = named(input.name);
  if ((await allTables(ctx)).length >= MOST.tables) throw new Refused(`You have ${MOST.tables} tables, the most there can be. Delete one first.`);
  const table = newId("t");
  await addTable(ctx, { id: table, name, sample: false, createdAt: Date.now(), questions: [] });
  return { table };
});
const renameTable = action("renameTable", z.object({ table: id, name: z.string() }), {}, async (input, ctx) => {
  const name = named(input.name);
  await changeTable(ctx, input.table, (now) => ({ ...now, name }));
});
const deleteTable = action("deleteTable", z.object({ table: id }), {}, (input, ctx) => removeTable(ctx, input.table));
const openSample = action("openSample", z.object({}), { table: z.string() }, async (_input, ctx) => ({ table: await loadSample(ctx) }));

// --- Documents ----------------------------------------------------------------------------------

/** The words of the file sent with this request, and the file itself when it is a PDF. The upload is only how it gets here: the page deletes it. */
async function fileSent(ctx: BlockContext): Promise<{ text: string; original?: ResourceFile; from: Pick<Document, "file" | "pages" | "scans"> }> {
  const [sent] = ctx.request.attachments ?? [];
  if (sent === undefined) throw new Refused("No file came with that.");
  const [file] = await readHarnessAttachments(ctx, [sent]);
  let text: string;
  try {
    // The reader puts the file's name on a line of its own above the words.
    text = (await file!.text!()).replace(/^### .*\n/, "").replace(/\r\n?/g, "\n");
  } catch (error) {
    if ((error as { code?: string }).code !== "pdf_text_too_large" && (error as { code?: string }).code !== "text_too_large") throw error;
    throw new Refused("It holds more than 200 KB of words. Split it, or add only the part that matters.");
  }
  const isPdf = file!.mediaType === PDF;
  const pages = isPdf ? [...text.matchAll(/^\[page \d+[\]:]/gm)].length : null;
  const scans = pages === null ? 0 : scansIn(text);
  if (pages !== null && pages === scans) throw new Refused("It's a scan: its pages are pictures, with no words to read.");
  if (text.replace(/^\[page \d+\]$/gm, "").trim() === "") throw new Refused("There are no words in it.");
  return { text, from: { file: file!.mediaType, pages, scans }, ...(isPdf ? { original: { bytes: file!.bytes, mediaType: PDF, ...(file!.filename === undefined ? {} : { filename: file!.filename }) } } : {}) };
}

const add = action("add", z.object({ table: id, name: z.string().min(1).max(LONGEST.file) }), { document: z.string(), was: z.enum(["added", "replaced", "same"]) }, async (input, ctx) => {
  await tableOf(ctx, input.table);
  const { text, original, from } = await fileSent(ctx);
  const documents = await documentsOf(ctx, input.table);
  const there = documents.find((one) => one.name.toLowerCase() === input.name.toLowerCase());
  if (there !== undefined) {
    if (there.version === versionOf(text)) {
      // The words are the same, so the answers stand. The file may still differ, as a signed copy does.
      await keepOriginal(ctx, there.id, original);
      await changeDocument(ctx, there.id, (now) => ({ ...now, ...from }));
      return { document: there.id, was: "same" };
    }
    await replaceDocument(ctx, there.id, text, from, original);
    return { document: there.id, was: "replaced" };
  }
  if (documents.length >= MOST.documents) throw new Refused(`A table holds ${MOST.documents} documents at most.`);
  const document = newId("d");
  await addDocument(ctx, { id: document, table: input.table, name: input.name, addedAt: Date.now(), version: versionOf(text), ...from, cells: {} }, text, original);
  // The table may have been deleted while the file came in. Nobody could reach the document then.
  if (!(await allTables(ctx)).some((table) => table.id === input.table)) {
    await removeDocument(ctx, document);
    throw new Refused("That table was deleted.");
  }
  return { document, was: "added" };
});
const removeDoc = action("removeDocument", z.object({ document: id }), {}, (input, ctx) => removeDocument(ctx, input.document));

// --- Questions ----------------------------------------------------------------------------------

const asking = z.object({ text: z.string(), kind });
const questionFrom = (input: z.infer<typeof asking>, others: readonly Question[]): Omit<Question, "id"> => {
  const text = oneLine(input.text);
  if (text === "") throw new Refused("Write the question first.");
  if (text.length > LONGEST.question) throw new Refused(`Keep a question to ${LONGEST.question} characters.`);
  if (others.some((one) => one.text.toLowerCase() === text.toLowerCase())) throw new Refused(`The table already asks "${text}"`);
  return { text, kind: input.kind };
};
const ask = action("ask", z.object({ table: id, questions: z.array(asking).min(1).max(MOST.questions) }), {}, async (input, ctx) => {
  const added = input.questions.map(() => newId("q"));
  const after = await changeTable(ctx, input.table, (now) => {
    const questions = [...now.questions];
    input.questions.forEach((one, at) => questions.push({ id: added[at]!, ...questionFrom(one, questions) }));
    if (questions.length > MOST.questions) throw new Refused(`A table asks ${MOST.questions} questions at most.`);
    return { ...now, questions };
  });
  if (after === undefined) throw new Refused("That table was deleted.");
});
const editQuestion = action("editQuestion", asking.extend({ table: id, question: id }), {}, async (input, ctx) => {
  await changeTable(ctx, input.table, (now) => {
    if (!now.questions.some((one) => one.id === input.question)) throw new Refused("That question was removed.");
    const next = questionFrom(input, now.questions.filter((one) => one.id !== input.question));
    return { ...now, questions: now.questions.map((one) => (one.id === input.question ? { ...one, ...next } : one)) };
  });
});
const removeQuestion = action("removeQuestion", z.object({ table: id, question: id }), {}, async (input, ctx) => {
  // The answers stay in their documents, unseen: a question's id is never used again.
  await changeTable(ctx, input.table, (now) => ({ ...now, questions: now.questions.filter((one) => one.id !== input.question) }));
});

// --- Checking -----------------------------------------------------------------------------------

const check = action(
  "check",
  /** `asked` and `version`: the question and document the user had in front of them. `answer`: what they typed, or `null` for not stated. Left out: the answer shown is right. `keep`: what they had said before still holds. */
  z.object({ document: id, question: id, asked: z.string(), version: z.string(), read: z.string().nullable(), answer: z.string().nullable().optional(), keep: z.literal(true).optional(), kind }),
  {},
  async (input, ctx) => {
    const answer = input.answer === undefined ? undefined : input.answer === null ? null : typed(input.answer, input.kind);
    const after = await changeCells(ctx, input.document, [input.question], (cell, _question, document) => {
      if (document.version !== input.version || cell.reading === null || cell.reading.asked !== input.asked || cell.reading.answer !== input.read) throw new Refused("This answer changed while you were looking. Look again.");
      // Saying an earlier correction still holds keeps the correction.
      if (input.keep === true && cell.check === null) throw new Refused("What you had said was taken back in another window. Look again.");
      const kept = cell.check !== null && (input.keep === true || cell.check.read === input.read) ? cell.check.answer : input.read;
      return { ...cell, check: { answer: answer === undefined ? kept : answer, read: input.read, asked: input.asked, version: input.version } };
    });
    if (after === undefined) throw new Refused("That document was removed.");
  },
);
const uncheck = action("uncheck", z.object({ document: id, question: id }), {}, async (input, ctx) => {
  await changeCells(ctx, input.document, [input.question], (cell) => ({ ...cell, check: null }));
});

// --- Reading ------------------------------------------------------------------------------------

const readTable = z.object({ table: id, /** One answer to read again, even if there is one. */ again: z.object({ document: id, question: id }).optional() });
const jobs = z.object({ jobs: z.array(readInput), refused });

/** What there is to read, each answer marked as being read, so a second run leaves it alone. */
const gather = handler({
  name: "document-table-gather",
  inputSchema: readTable,
  outputSchema: jobs,
  resources,
  execute: async (input, ctx) => {
    let questions: readonly Question[];
    try {
      questions = (await tableOf(ctx, input.table)).questions;
    } catch (error) {
      if (error instanceof Refused) return { jobs: [], refused: error.message };
      throw error;
    }
    const [at, run] = [Date.now(), newId("r")];
    const found: z.infer<typeof readInput>[] = [];
    for (const document of await documentsOf(ctx, input.table)) {
      const { again } = input;
      if (again !== undefined && again.document !== document.id) continue;
      let mine: Question[] = [];
      const wanted = (now: Document): Question[] => (again === undefined ? unanswered(now, questions, at) : questions.filter((one) => one.id === again.question && stateOf(now, one, at).kind !== "reading"));
      if (wanted(document).length === 0) continue;
      const taken = await changeCells(ctx, document.id, questions.map((one) => one.id), (cell, question, now) => {
        mine = wanted(now);
        const taking = mine.find((one) => one.id === question);
        return taking === undefined ? cell : { ...cell, mark: { run, at, asked: askedOf(taking), version: now.version }, trouble: null };
      });
      if (taken !== undefined && mine.length > 0) found.push({ document: document.id, name: document.name, version: taken.version, run, questions: mine });
    }
    return { jobs: found };
  },
});
/** A document's turn has come: its marks start again from now. Another run may have taken it over while it waited. */
const begin = handler({
  name: "document-table-begin",
  inputSchema: readInput,
  outputSchema: readInput,
  resources,
  execute: async (job, ctx) => {
    const after = await changeCells(ctx as never, job.document, job.questions.map((one) => one.id), (cell) => (cell.mark?.run === job.run ? { ...cell, mark: { ...cell.mark, at: Date.now() } } : cell));
    if (!job.questions.some((one) => after?.cells[one.id]?.mark?.run === job.run)) throw new Error("Nothing of this document is left to read.");
    return job;
  },
});
/** The model gave no answers: why. */
const failure = z.object({ failed: z.string() });
const noAnswer = handler({ name: "document-table-no-answer", inputSchema: z.unknown(), outputSchema: failure, execute: (error) => ({ failed: whyFailed(error) }) });
/** Keep what the model said of one document. Answers to a text that changed meanwhile are dropped. One to a question that changed is kept with the wording it answers, so it counts for nothing. */
const keep = handler({
  name: "document-table-keep",
  inputSchema: z.union([answersSchema, failure]),
  outputSchema: z.null(),
  parentInputSchema: readInput,
  resources,
  execute: async (said, ctx) => {
    const job = ctx.parent!.input;
    const source = await textOf(ctx as never, job.document);
    // Worked out once, before the write, which may be tried more than once.
    const readings = new Map("failed" in said || source === undefined ? [] : job.questions.map((one) => [one.id, readingOf(job, source.text, said, one)]));
    await changeCells(ctx as never, job.document, job.questions.map((one) => one.id), (cell: Cell, id: string, now: Document) => {
      if (cell.mark?.run !== job.run) return cell;
      const free = { ...cell, mark: null };
      if (now.version !== job.version || source?.version !== job.version) return free;
      const reading = readings.get(id);
      return reading === undefined ? { ...free, trouble: "failed" in said ? said.failed : "The model left this question out." } : { ...free, reading };
    });
    return null;
  },
});
const readOne = sequencer({ name: "document-table-read-one", inputSchema: readInput })
  .step(sequencer({ name: "document-table-ask", inputSchema: readInput }).step(begin).step(read).rescue([{ block: noAnswer }]))
  .step(keep);
const readAll = sequencer({ name: "readAll", inputSchema: readTable })
  .step(gather)
  .tap(sequencer({ name: "document-table-each", inputSchema: jobs }).forEach((input) => input.jobs, readOne, { maxConcurrency: 4 }))
  .step(handler({ name: "document-table-read-done", inputSchema: jobs, outputSchema: done, execute: (input) => (input.refused === undefined ? {} : { refused: input.refused }) }));

const suggesting = z.object({ table: id, /** Look again, even if there are suggestions. */ anew: z.literal(true).optional() });
const glanced = suggestInput.extend({ table: z.string(), run: z.string(), /** What was found before. `null`: still to look. */ questions: suggestionsSchema.shape.questions.nullable(), refused });
/** What to look at for suggestions: the first document, the middle one and the last. When another window is looking, or this one was before the user left it, its answer is waited for. */
const glance = handler({
  name: "document-table-glance",
  inputSchema: suggesting,
  outputSchema: glanced,
  resources,
  execute: async (input, ctx) => {
    const run = newId("s");
    const none = { table: input.table, run, documents: [], questions: [] };
    try {
      for (;;) {
        const all = await documentsOf(ctx, input.table);
        const picked = [...new Set([0, Math.floor(all.length / 2), all.length - 1])].flatMap((at) => all[at] ?? []);
        const found = await takeSuggesting(ctx, input.table, run, picked.map((one) => one.id), input.anew === true);
        if (found === "mine") return { ...none, documents: picked.map(({ id, name }) => ({ id, name })), questions: null };
        if (found !== "another") return { ...none, questions: [...found] };
        await new Promise((wait) => setTimeout(wait, 500));
        ctx.signal.throwIfAborted();
      }
    } catch (error) {
      if (error instanceof Refused) return { ...none, refused: error.message };
      throw error;
    }
  },
});
const suggestions = suggestionsSchema.extend({ refused });
const noSuggestions = handler({ name: "document-table-no-suggestions", inputSchema: z.unknown(), outputSchema: suggestions, execute: (error) => ({ questions: [], refused: whyFailed(error) }) });
/** Keep them with the table, so leaving the page and coming back doesn't look again. */
const keepFound = handler({
  name: "document-table-keep-suggestions",
  inputSchema: suggestions,
  outputSchema: suggestions,
  parentInputSchema: glanced,
  resources,
  execute: async (found, ctx) => {
    const { table, run } = ctx.parent!.input;
    await keepSuggested(ctx as never, table, run, found.questions);
    return found;
  },
});
const look = sequencer({ name: "document-table-look", inputSchema: glanced })
  .step(sequencer({ name: "document-table-look-once", inputSchema: glanced }).step(suggest).rescue([{ block: noSuggestions }]))
  .step(keepFound);
const suggestQuestions = sequencer({ name: "suggestQuestions", inputSchema: suggesting })
  .step(glance)
  .stepIf((found) => found.questions === null, look)
  .step(handler({ name: "document-table-suggested", inputSchema: z.union([glanced, suggestions]), outputSchema: suggestions, execute: ({ questions, refused }) => ({ questions: questions ?? [], ...(refused === undefined ? {} : { refused }) }) }));

// --- What the screens read ----------------------------------------------------------------------

const view = <O extends z.ZodTypeAny, I extends z.ZodTypeAny>(name: string, description: string, inputSchema: I, outputSchema: O, work: (input: z.output<I>, ctx: BlockContext) => Promise<z.output<O>>) =>
  defineView({ scope: "user", description, block: handler({ name, inputSchema, outputSchema, resources, execute: work as never }) });

const views = {
  tables: view("tables", "The user's document tables, with their documents' answers.", z.object({}), z.object({ tables: z.array(tableSchema.extend({ documents: z.array(documentSchema) })) }), async (_input, ctx) => {
    const [tables, documents] = await Promise.all([allTables(ctx), allDocuments(ctx)]);
    return { tables: tables.map((table) => ({ ...table, documents: documents.filter((one) => one.table === table.id) })) } as never;
  }),
  table: view("table", "One document table.", z.object({ table: id }), z.object({ table: tableSchema.nullable(), documents: z.array(documentSchema) }), async (input, ctx) => {
    const table = await tableOf(ctx, input.table).catch((error) => {
      if (error instanceof Refused) return null;
      throw error;
    });
    return { table, documents: table === null ? [] : await documentsOf(ctx, input.table) } as never;
  }),
  waiting: view("waiting", "How many answers need the user to look.", z.object({}), z.number(), async (_input, ctx) => {
    const [tables, documents] = await Promise.all([allTables(ctx), allDocuments(ctx)]);
    return tables.filter((table) => !table.sample).reduce((sum, table) => sum + count(table.questions, documents.filter((one) => one.table === table.id), Date.now()).look, 0);
  }),
  text: view("text", "One document's words.", z.object({ document: id }), z.object({ text: z.string().nullable(), version: z.string() }), async (input, ctx) => (await textOf(ctx, input.document)) ?? { text: null, version: "" }),
};

const actions = {
  ...Object.fromEntries([newTable, renameTable, deleteTable, openSample, removeDoc, ask, editQuestion, removeQuestion, check, uncheck].map((block) => [block.name, { inputSchema: block.inputSchema, block }])),
  // A file rides only on an action that writes a line for it.
  add: { inputSchema: add.inputSchema, block: add, userMessage: (input: { name: string }) => input.name },
  readAll: { inputSchema: readTable, block: readAll },
  suggestQuestions: { inputSchema: suggesting, block: suggestQuestions, outputSchema: suggestions },
};
export const createFlow = () => defineFlow({ kind: "document-table", actions: actions as never, views })({ id: "document-table" });
