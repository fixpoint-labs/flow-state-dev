/** What the screens read, and the actions they run. Every change goes through the rules in `ui/rules.ts`; a refusal comes back in words. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { HarnessAttachmentUnavailableError, readHarnessAttachments } from "@flow-state-dev/core/harness";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import * as rules from "../ui/rules";
import { type Item, type Library, LONGEST, MOST, Refused } from "../ui/rules";
import { look, lookInput } from "./look";
import { pickModel } from "./models";
import { sample } from "./sample";
import { allQuestionnaires, beside, changeLibrary, changeQuestionnaire, choice, columns, freshLibrary, freshQuestionnaire, held, id, questionnaireSchema, librarySchema, resources, source, tellLibrary } from "./store";

const today = () => rules.dayOf(new Date());
const day = z.string().refine(rules.isDay, "Not a date.");
const said = z.object({ refused: z.string().optional() });
type Said = z.infer<typeof said>;

/** An action that answers with nothing but a refusal, when there is one. */
const act = <S extends z.ZodTypeAny>(name: string, inputSchema: S, work: (input: z.infer<S>, ctx: BlockContext) => Promise<Said | void>) => ({
  inputSchema,
  block: handler({
    name,
    inputSchema,
    outputSchema: said,
    resources,
    execute: async (input: z.infer<S>, ctx) => {
      try {
        return (await work(input, ctx)) ?? {};
      } catch (error) {
        if (error instanceof Refused) return { refused: error.message };
        throw error;
      }
    },
  }),
});

const words = { choice, answer: z.string().max(LONGEST.answer) };
const at = { questionnaire: id, item: id };
const itemId = (index: number) => `q${index + 1}`;

/** Take the sample away: with the user's first real thing, or when they ask. */
async function clearSample(ctx: BlockContext): Promise<void> {
  if (!(await freshLibrary(ctx)).sample) return;
  const { questionnaires, originals, texts } = held(ctx);
  for (const one of await allQuestionnaires(ctx)) await Promise.all([questionnaires.delete(one.id), originals.delete(one.id)]);
  for (const one of (await freshLibrary(ctx)).documents) await texts.delete(one.id);
  await changeLibrary(ctx, () => rules.EMPTY);
}

const cells = z.array(z.array(z.string().max(32_767)).max(100)).max(3_000);
/** Characters of base64: a file of 4 MB. */
const LARGEST_FILE = 5_600_000;
const load = act(
  "load",
  z.object({
    id,
    name: z.string().min(1).max(LONGEST.name),
    customer: z.string().max(LONGEST.name),
    due: day.nullable(),
    /** The Excel file it came in, in base64. */
    file: z.object({ name: z.string().max(300), data: z.string().max(LARGEST_FILE).regex(/^[A-Za-z0-9+/]*={0,2}$/) }).nullable(),
    tabs: z
      .array(z.object({ name: z.string().max(LONGEST.name), columns, loose: z.array(z.number().int().min(0)).max(3_000), rows: cells, questions: z.array(z.object({ row: z.number().int().min(0), section: z.string().max(300), question: z.string().min(1).max(LONGEST.question), before: z.string().max(LONGEST.question).nullable(), also: beside })) }))
      .min(1)
      .max(30),
  }),
  async (input, ctx) => {
    const count = input.tabs.reduce((sum, tab) => sum + tab.questions.length, 0);
    if (count === 0) throw new Refused("There are no questions in this.");
    if (count > MOST.items) throw new Refused(`This has ${count} questions, and one questionnaire holds ${MOST.items}. Load it in parts.`);
    await clearSample(ctx);
    const { questionnaires, originals } = held(ctx);
    if ((await questionnaires.list()).length >= MOST.questionnaires) throw new Refused(`You have ${MOST.questionnaires} questionnaires. Remove an old one first.`);
    const items: Item[] = input.tabs.flatMap((tab, index) => tab.questions.map((one) => ({ tab: index, ...one }))).map((one, index) => ({ id: itemId(index), ...rules.FRESH, ...one }));
    // The rows first: a questionnaire is never there without what it is given back on.
    await originals.create(input.id, { tabs: input.tabs.map((tab) => tab.rows), file: input.file?.data ?? null }, { replace: true });
    await questionnaires.create(
      input.id,
      { id: input.id, name: input.name.trim(), customer: input.customer.trim(), due: input.due, at: Date.now(), sentAt: null, file: input.file?.name ?? null, tabs: input.tabs.map(({ name, columns: at, loose }) => ({ name, columns: at, loose })), items: rules.fillKnown(items, await freshLibrary(ctx), today()), removed: [], run: null },
      { replace: true },
    );
  },
);

/** Put answers the user already gave elsewhere into the library. The button says they are approved by adding them. */
const learnInput = z.object({
  answers: z.array(z.object({ id, section: z.string().max(300), question: z.string().min(1).max(LONGEST.question), before: z.string().max(LONGEST.question).nullable(), ...words })).min(1).max(MOST.items),
  owner: z.string().max(LONGEST.name),
  source: z.string().max(300),
  reviewBy: day,
});
const learn = {
  inputSchema: learnInput,
  block: handler({
    name: "learn",
    inputSchema: learnInput,
    outputSchema: z.object({ added: z.number(), there: z.number(), differ: z.array(z.string()), refused: z.string().optional() }),
    resources,
    execute: async (input, ctx) => {
      await clearSample(ctx);
      try {
        return await tellLibrary(ctx, (now) => {
          const tally = { added: 0, there: 0, differ: [] as string[] };
          let next = now;
          for (const one of input.answers) {
            const wording = rules.askedBy(one);
            const there = rules.findKnown(next, wording);
            if (there !== undefined && there.choice === one.choice && there.answer.trim() === one.answer.trim()) {
              tally.there += 1;
              continue;
            }
            if (rules.findExact(next, wording) !== undefined) {
              tally.differ.push(one.question.slice(0, 200));
              continue;
            }
            next = rules.keep(next, { id: one.id, wordings: [wording], choice: one.choice, answer: one.answer, owner: input.owner, source: input.source.trim() === "" ? null : { doc: null, name: input.source.trim(), words: null }, reviewBy: input.reviewBy }, Date.now());
            tally.added += 1;
          }
          return { state: next, result: { ...tally, differ: tally.differ.slice(0, 50) } };
        });
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { added: 0, there: 0, differ: [], refused: error.message };
      }
    },
  }),
};

/** The library id an approval of this question makes, so approving twice makes one entry. */
const madeBy = (questionnaire: string, item: string) => `${questionnaire}_${item}`.slice(-80);

const approve = act(
  "approve",
  /** `from`: the library answer the user had before them. */
  z.object({ ...at, ...words, from: z.object({ id, version: z.number().int() }).nullable(), keep: z.boolean(), owner: z.string().max(LONGEST.name), reviewBy: day, source: z.string().max(300) }),
  async (input, ctx) => {
    const now = await freshQuestionnaire(ctx, input.questionnaire);
    const item = now.items.find((one) => one.id === input.item);
    // The rules' own refusals first, before the library is touched.
    rules.approve(now, input.item, input, null, 0);
    if (item!.from?.id !== input.from?.id || item!.from?.version !== input.from?.version) throw new Refused("This was answered in another window. Read it, then approve it again.");
    // Without the library, it still rests on the answer it came from, at the version the user read.
    let from: Item["from"] = item!.from;
    const quote = item!.quotes[0];
    // When the document was put in, read before its text: a change after this shows in it.
    const putAt = (library: Library) => library.documents.find((one) => one.id === quote?.doc)?.at;
    const readAt = putAt(await freshLibrary(ctx));
    const document = quote === undefined ? undefined : (await held(ctx).texts.getOptional(quote.doc))?.state.text;
    if (input.keep) {
      const wording = rules.askedBy(item!);
      from = await tellLibrary(ctx, (was) => {
        const mine = was.answers.find((one) => one.id === (item!.from?.id ?? madeBy(input.questionnaire, input.item)));
        const used = mine ?? rules.findExact(was, wording);
        const same = used !== undefined && used.choice === input.choice && used.answer.trim() === input.answer.trim();
        if (used !== undefined && mine === undefined && !same) throw new Refused("Your library now has another answer to this question. Untick “Keep in the library” to use these words here only.");
        if (putAt(was) !== readAt) throw new Refused("The document behind this just changed. Look again before you approve it.");
        // The library moved on while the user was reading. A plain yes mustn't put the old words back, and new words mustn't go over ones they haven't seen.
        if (used !== undefined && !same && item!.from !== null && item!.from.version !== used.version) {
          if (item!.choice === input.choice && item!.answer.trim() === input.answer.trim()) return { state: was, result: item!.from };
          throw new Refused("Your library's answer to this has changed since. Untick “Change the library’s answer too” to use these words here only.");
        }
        const named = input.source.trim();
        const kept = {
          id: used?.id ?? madeBy(input.questionnaire, input.item),
          wordings: used === undefined ? [wording] : [...used.wordings, wording],
          choice: input.choice,
          answer: input.answer,
          owner: input.owner,
          // A yes to an answer whose source words are gone rests on the user, as "Still right" does.
          source: quote !== undefined ? { doc: quote.doc, name: quote.name, words: quote.words } : used?.source && named === used.source.name && !used.lost ? used.source : named === "" ? null : { doc: null, name: named, words: null },
          reviewBy: input.reviewBy,
        };
        const next = rules.keep(was, kept, Date.now());
        // The document may have changed since the draft was made. Only this answer was checked against it here.
        const lost = quote !== undefined && (document === undefined || rules.findWords(document, quote.words) === undefined);
        const state = lost ? { ...next, answers: next.answers.map((one) => (one.id === kept.id ? { ...one, lost } : one)) } : next;
        return { state, result: { id: kept.id, version: state.answers.find((one) => one.id === kept.id)!.version } };
      });
    }
    await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.approve(it, input.item, input, from, Date.now()));
    // The same question elsewhere on the form is answered by this too.
    if (input.keep) {
      const library = await freshLibrary(ctx);
      await changeQuestionnaire(ctx, input.questionnaire, (it) => ({ ...it, items: rules.fillKnown(it.items, library, today()) }));
    }
  },
);

/** Say yes to several "Same question?" at once, each as the library has it now. Never to a draft, or to an answer past its review. */
const approveMatches = act("approveMatches", z.object({ questionnaire: id, items: z.array(id).min(1).max(MOST.items) }), async (input, ctx) => {
  const now = await freshQuestionnaire(ctx, input.questionnaire);
  if (now.sentAt !== null) throw new Refused("This was marked as sent. Reopen it to change an answer.");
  const asked = now.items.filter((item) => input.items.includes(item.id) && item.status === "match" && item.from !== null);
  const usable = (library: Library, item: Item) => {
    const known = library.answers.find((one) => one.id === item.from!.id);
    // What the user read is what they said yes to.
    return known !== undefined && known.version === item.from!.version && rules.needsReview(known, today()) === null ? known : undefined;
  };
  const library = await changeLibrary(ctx, (was) =>
    asked.reduce((next, item) => {
      const known = usable(next, item);
      const wording = rules.askedBy(item);
      return known === undefined || rules.findKnown(next, wording) !== undefined ? next : { ...rules.keep(next, { ...known, wordings: [...known.wordings, wording] }, Date.now()), owner: next.owner };
    }, was),
  );
  await changeQuestionnaire(ctx, input.questionnaire, (it) =>
    asked.reduce((next, item) => {
      const known = usable(library, item);
      return known === undefined || next.items.find((one) => one.id === item.id)?.status !== "match" ? next : rules.approve(next, item.id, known, item.from, Date.now());
    }, it),
  );
});

const reopen = act("reopen", z.object(at), async (input, ctx) => {
  const now = await freshQuestionnaire(ctx, input.questionnaire);
  await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.reopen(it, input.item));
  // An entry this approval made and nothing else uses goes with it.
  const made = madeBy(input.questionnaire, input.item);
  const from = now.items.find((item) => item.id === input.item)?.from?.id;
  const others = (await allQuestionnaires(ctx)).some((one) => one.items.some((item) => item.from?.id === made && !(one.id === input.questionnaire && item.id === input.item)));
  if (from === made && !others) await changeLibrary(ctx, (was) => ({ ...was, answers: was.answers.filter((one) => one.id !== made || one.version > 1 || one.wordings.length > 1) }));
});

const useNew = act("useNew", z.object({ ...at, version: z.number().int() }), async (input, ctx) => {
  const library = await freshLibrary(ctx);
  await changeQuestionnaire(ctx, input.questionnaire, (it) => {
    const known = library.answers.find((one) => one.id === it.items.find((item) => item.id === input.item)?.from?.id);
    if (known === undefined) throw new Refused("That answer isn't in the library any more.");
    // What the user read is what they said yes to.
    if (known.version !== input.version) throw new Refused("That answer changed again. Read it once more.");
    return rules.approve(it, input.item, known, { id: known.id, version: known.version }, Date.now());
  });
});

/** A library answer the user picked for a question. They still approve it. */
const pick = act("pick", z.object({ ...at, answer: id }), async (input, ctx) => {
  const library = await freshLibrary(ctx);
  await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.pick(it, library, input.item, input.answer));
});

/** Yes or No for an answer that is approved without one. The library's answer, still the same words, gets it too, so the next form doesn't ask. */
const choose = act("choose", z.object({ ...at, choice: z.enum(rules.CHOICES) }), async (input, ctx) => {
  const now = await freshQuestionnaire(ctx, input.questionnaire);
  const item = now.items.find((one) => one.id === input.item);
  rules.choose(now, input.item, input.choice, null);
  const from = await tellLibrary<Item["from"]>(ctx, (was) => {
    const known = was.answers.find((one) => one.id === item!.from?.id);
    if (known === undefined || known.version !== item!.from!.version || known.choice !== null || known.answer.trim() !== item!.answer.trim()) return { state: was, result: item!.from };
    const state = rules.keep(was, { ...known, choice: input.choice }, Date.now());
    return { state, result: { id: known.id, version: known.version + 1 } };
  });
  await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.choose(it, input.item, input.choice, from));
});

const simple = {
  write: act("write", z.object({ ...at, ...words, by: z.enum(["user", "reply"]) }), async (input, ctx) => void (await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.write(it, input.item, input, input.by)))),
  keepAsIs: act("keepAsIs", z.object({ ...at, version: z.number().int().min(0) }), async (input, ctx) => void (await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.keepAsIs(it, input.item, input.version)))),
  refuse: act("refuse", z.object(at), async (input, ctx) => void (await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.refuse(it, input.item)))),
  again: act("again", z.object(at), async (input, ctx) => void (await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.again(it, input.item)))),
  dropItem: act("dropItem", z.object(at), async (input, ctx) => void (await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.drop(it, input.item)))),
  putBack: act("putBack", z.object(at), async (input, ctx) => void (await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.putBack(it, input.item)))),
  /** Dealt with: the customer was told, or needn't be. */
  dealtWith: act("dealtWith", z.object({ ...at, version: z.number().int().min(0) }), async (input, ctx) => void (await changeQuestionnaire(ctx, input.questionnaire, (it) => ({ ...it, items: it.items.map((item) => (item.id === input.item ? { ...item, seen: input.version } : item)) })))),
  stop: act("stop", z.object({ questionnaire: id }), async (input, ctx) => void (await changeQuestionnaire(ctx, input.questionnaire, (it) => ({ ...it, run: null })))),
  details: act("details", z.object({ questionnaire: id, name: z.string().min(1).max(LONGEST.name), customer: z.string().max(LONGEST.name), due: day.nullable() }), async ({ questionnaire, ...rest }, ctx) => void (await changeQuestionnaire(ctx, questionnaire, (it) => ({ ...it, ...rest })))),
  send: act("send", z.object({ questionnaire: id }), async (input, ctx) => {
    const library = await freshLibrary(ctx);
    await changeQuestionnaire(ctx, input.questionnaire, (it) => rules.send(it, library, today(), Date.now()));
  }),
  unsend: act("unsend", z.object({ questionnaire: id }), async (input, ctx) => void (await changeQuestionnaire(ctx, input.questionnaire, (it) => ({ ...it, sentAt: null })))),
  removeQuestionnaire: act("removeQuestionnaire", z.object({ questionnaire: id }), async (input, ctx) => {
    await held(ctx).questionnaires.delete(input.questionnaire);
    await held(ctx).originals.delete(input.questionnaire);
  }),
};

const known = {
  saveAnswer: act("saveAnswer", z.object({ id, wordings: z.array(z.object({ says: z.string().max(LONGEST.question), after: z.string().max(LONGEST.question).nullable(), under: z.string().max(300) })).min(1).max(LONGEST.wordings), ...words, owner: z.string().max(LONGEST.name), source, reviewBy: day, version: z.number().nullable() }), async ({ version, ...input }, ctx) => {
    if (version === null) await clearSample(ctx);
    await changeLibrary(ctx, (now) => {
      const before = now.answers.find((one) => one.id === input.id);
      if (version !== null && before === undefined) throw new Refused("This answer was removed.");
      if (before !== undefined && before.version !== version) throw new Refused("This answer was changed in another window. Your words weren't saved.");
      return rules.keep(now, input, Date.now());
    });
  }),
  renew: act("renew", z.object({ ids: z.array(id).min(1).max(MOST.answers) }), async (input, ctx) => void (await changeLibrary(ctx, (now) => rules.renew(now, input.ids, today())))),
  removeAnswer: act("removeAnswer", z.object({ id }), async (input, ctx) => void (await changeLibrary(ctx, (now) => ({ ...now, answers: now.answers.filter((one) => one.id !== input.id) })))),
};

async function saveDocument(ctx: BlockContext, input: { id: string; name: string; text: string }): Promise<void> {
  const text = input.text.replace(/\r\n?/g, "\n").trim();
  if (text === "") throw new Refused("There is no text in this document.");
  if (text.length > MOST.document) throw new Refused(`This document is too long. One can hold ${MOST.document.toLocaleString("en")} characters.`);
  await clearSample(ctx);
  const library = await freshLibrary(ctx);
  if (library.documents.length >= MOST.documents && !library.documents.some((one) => one.id === input.id)) throw new Refused(`You have ${MOST.documents} documents. Remove one first.`);
  await held(ctx).texts.create(input.id, { name: input.name, text }, { replace: true });
  await changeLibrary(ctx, (now) => ({ ...rules.recheck(now, input.id, text), documents: [{ id: input.id, name: input.name, length: text.length, at: Date.now() }, ...now.documents.filter((one) => one.id !== input.id)] }));
}
const name = z.string().min(1).max(300);
const documents = {
  putDocument: act("putDocument", z.object({ id, name, text: z.string().max(4_000_000) }), async (input, ctx) => saveDocument(ctx, input)),
  /** A PDF rides as the send's own file, whose text the server already read when it was uploaded. */
  putPdf: {
    ...act("putPdf", z.object({ id, name }), async (input, ctx) => {
      const files = (ctx.request as unknown as { attachments?: readonly unknown[] }).attachments ?? [];
      if (files.length !== 1) throw new Refused("The PDF didn't arrive. Try again.");
      let text: string;
      try {
        const [file] = await readHarnessAttachments(ctx, files as never);
        text = ((await file!.text?.()) ?? "").replace(/^### .*\n/, "");
      } catch (error) {
        if (error instanceof HarnessAttachmentUnavailableError) throw new Refused("The PDF didn't arrive. Try again.");
        throw new Refused(error instanceof Error ? error.message : "This PDF can't be read.");
      }
      if (text.replace(/\[page \d+[^\]]*\]/g, "").trim() === "") throw new Refused("This PDF is a scan, with no text to read. Paste its words instead.");
      await saveDocument(ctx, { ...input, text });
    }),
    userMessage: (input: { name: string }) => input.name,
  },
  removeDocument: act("removeDocument", z.object({ id }), async (input, ctx) => {
    await changeLibrary(ctx, (now) => ({ ...rules.recheck(now, input.id, undefined), documents: now.documents.filter((one) => one.id !== input.id) }));
    await held(ctx).texts.delete(input.id);
  }),
};

const samples = {
  loadSample: act("loadSample", z.object({}), async (_input, ctx) => {
    const now = await freshLibrary(ctx);
    // Never over the user's own.
    if (now.answers.length > 0 || now.documents.length > 0 || (await allQuestionnaires(ctx)).length > 0) throw new Refused("You already have something here.");
    const made = sample(Date.now(), today());
    await changeLibrary(ctx, () => made.library);
    for (const one of made.texts) await held(ctx).texts.create(one.id, { name: one.name, text: one.text }, { replace: true });
    for (const [which, tabs] of made.originals) await held(ctx).originals.create(which, { tabs, file: null }, { replace: true });
    for (const one of made.questionnaires) await held(ctx).questionnaires.create(one.id, one, { replace: true });
  }),
  clearSample: act("clearSample", z.object({}), async (_input, ctx) => clearSample(ctx)),
};

// ── Views ───────────────────────────────────────────────────────────────────

const line = z.object({ id: z.string(), name: z.string(), customer: z.string(), due: z.string().nullable(), at: z.number(), sentAt: z.number().nullable(), running: z.boolean(), total: z.number(), ready: z.number(), check: z.number(), gaps: z.number(), todo: z.number() });
const moved = z.object({ questionnaire: z.string(), name: z.string(), customer: z.string(), item: z.string(), question: z.string(), was: z.object({ choice, answer: z.string() }), now: z.object({ choice, answer: z.string() }).nullable(), version: z.number() });
const read = <S extends z.ZodTypeAny, O extends z.ZodTypeAny>(name: string, description: string, inputSchema: S, outputSchema: O, execute: (input: z.infer<S>, ctx: BlockContext) => Promise<z.infer<O>>) =>
  defineView({ scope: "user", description, block: handler({ name, inputSchema, outputSchema, resources, execute: execute as never }) });

const views = {
  home: read(
    "home",
    "The questionnaires, the library, the documents, and what changed after it was sent.",
    z.object({}),
    z.object({ today: z.string(), model: z.string(), library: librarySchema, questionnaires: z.array(line), moved: z.array(moved), uses: z.record(z.array(z.object({ id: z.string(), name: z.string(), customer: z.string(), sent: z.boolean() }))) }),
    async (_input, ctx) => {
      const library = held(ctx).library.state;
      const all = await allQuestionnaires(ctx);
      const now = today();
      const uses: Record<string, { id: string; name: string; customer: string; sent: boolean }[]> = {};
      for (const one of all) for (const which of new Set(one.items.flatMap((item) => (item.from === null || (item.status !== "ready" && item.sent === null) ? [] : [item.from.id])))) (uses[which] ??= []).push({ id: one.id, name: one.name, customer: one.customer, sent: one.sentAt !== null });
      return {
        today: now,
        model: pickModel().name,
        library: library as never,
        questionnaires: all.map(({ items, ...one }) => ({ id: one.id, name: one.name, customer: one.customer, due: one.due, at: one.at, sentAt: one.sentAt, running: rules.isRunning(one, Date.now()), ...rules.tally(items, library, now) })),
        moved: all.flatMap((one) =>
          one.items.flatMap((item) => {
            const changed = one.sentAt === null ? null : rules.changedSince(item, library);
            return changed === null ? [] : [{ questionnaire: one.id, name: one.name, customer: one.customer, item: item.id, question: item.question, was: item.sent!, now: changed.now === null ? null : { choice: changed.now.choice, answer: changed.now.answer }, version: changed.now?.version ?? 0 }];
          }),
        ),
        uses,
      };
    },
  ),
  one: read("one", "One questionnaire, with the library answers it uses.", z.object({ id }), z.object({ today: z.string(), owner: z.string(), months: z.number(), questionnaire: questionnaireSchema.nullable(), running: z.boolean(), known: librarySchema.shape.answers }), async (input, ctx) => {
    const library = held(ctx).library.state;
    const it = (await held(ctx).questionnaires.getOptional(input.id))?.state ?? null;
    const used = new Set(it?.items.map((item) => item.from?.id));
    return { today: today(), owner: library.owner, months: library.months, questionnaire: it as never, running: it !== null && rules.isRunning(it, Date.now()), known: library.answers.filter((one) => used.has(one.id)) as never };
  }),
  waiting: read("waiting", "What waits on the user, in numbers.", z.object({}), z.object({ open: z.array(z.object({ id: z.string(), name: z.string(), customer: z.string(), left: z.number(), gaps: z.number(), running: z.boolean() })), moved: z.number(), review: z.number(), empty: z.boolean() }), async (_input, ctx) => {
    const library = held(ctx).library.state;
    const all = await allQuestionnaires(ctx);
    const now = today();
    return {
      open: all.flatMap((one) => {
        if (one.sentAt !== null) return [];
        const count = rules.tally(one.items, library, now);
        return [{ id: one.id, name: one.name, customer: one.customer, left: count.total - count.ready, gaps: count.gaps + count.todo, running: rules.isRunning(one, Date.now()) }];
      }),
      moved: all.reduce((sum, one) => sum + (one.sentAt === null ? 0 : one.items.filter((item) => rules.changedSince(item, library) !== null).length), 0),
      review: library.answers.filter((one) => rules.needsReview(one, now) !== null).length,
      empty: all.length === 0,
    };
  }),
  /** For the tab: what only the user can settle. A question with no answer yet isn't counted, since it may be waiting on someone else. */
  count: read("count", "How many answers wait for the user's yes.", z.object({}), z.number(), async (_input, ctx) => {
    const library = held(ctx).library.state;
    return (await allQuestionnaires(ctx)).reduce((sum, one) => sum + (one.sentAt === null ? rules.tally(one.items, library, today()).check : one.items.filter((item) => rules.changedSince(item, library) !== null).length), 0);
  }),
  original: read("original", "What a questionnaire came in: its rows, and its Excel file in base64. Read when it is downloaded.", z.object({ id }), z.object({ tabs: z.array(z.array(z.array(z.string()))), file: z.string().nullable() }), async (input, ctx) => (await held(ctx).originals.getOptional(input.id))?.state ?? { tabs: [], file: null }),
};

export const createFlow = () =>
  defineFlow({
    kind: "questionnaires",
    actions: { load, learn, look: { inputSchema: lookInput, block: look }, approve, approveMatches, reopen, useNew, pick, choose, ...simple, ...known, ...documents, ...samples } as never,
    views,
  })({ id: "questionnaires" });
