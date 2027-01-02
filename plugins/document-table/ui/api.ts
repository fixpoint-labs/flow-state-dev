/** The tables as the screens read and change them, and the way a file gets in and its original out. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { errorText, newId, useLive } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { wordsOf } from "./files";
import { askedOf, type Check, type Document, type Kind, NO_CELL, type Question, Refused, type Table, typed } from "./rules";

const FLOW = "document-table";
export type ListedTable = Table & { readonly documents: readonly Document[] };
export const useTables = () => useLive<{ tables: readonly ListedTable[] }>(FLOW, "tables");
export const useText = (document: string) => useLive<{ text: string | null; version: string }>(FLOW, "text", { document });

/** The team's model, which reads the documents. `available`: a key reaches it. `undefined` until it is known. */
export function useReader(): { readonly model: string; readonly available: boolean } | undefined {
  const { value } = useLive<{ model: string; models: readonly { id: string; available: boolean }[] }>("lab-context", "context");
  return value === undefined ? undefined : { model: value.model, available: value.models.some((one) => one.id === value.model && one.available) };
}

/** The conversation a table's files are uploaded in, never shown. It goes as soon as they are in, and with the table, in case the window closed before that. */
const filesIn = (table: string) => `document-table-files-${table}`;
const dropUploads = (client: Client, table: string): Promise<void> =>
  client.sessions.delete(filesIn(table)).catch((error) => {
    // A table that never had a file has no such conversation.
    if ((error as { status?: number }).status !== 404) throw error;
  });

type File_ = Awaited<ReturnType<ReturnType<typeof useClient>["upload"]>>;
/** Run an action. A refusal is thrown, as {@link Refused}. */
export function useSend() {
  const client = useClient();
  return useCallback(
    async <T = Record<string, unknown>>(action: string, input: Record<string, unknown> = {}, with_?: { sessionId: string; file: File_ }): Promise<T> => {
      const sent = await client.flow(FLOW).send(action, input, { sessionId: with_?.sessionId ?? newId(FLOW), ...(with_ === undefined ? {} : { attachments: [with_.file] }) });
      const done = await sent.result({ pollMs: 100 });
      if (done.status !== "completed") throw new Error("That didn't work. Try again.");
      const output = done.output as T & { refused?: string };
      if (output?.refused !== undefined) throw new Refused(output.refused);
      return output;
    },
    [client],
  );
}

export function useDeleteTable() {
  const client = useClient();
  const send = useSend();
  return useCallback(
    async (table: string) => {
      // The uploads first: if that fails, the table is still there to delete again.
      await dropUploads(client, table);
      await send("deleteTable", { table });
    },
    [client, send],
  );
}

/** Open a document's own PDF in a new tab, at `page`. */
export function useOriginal() {
  const client = useClient();
  return useCallback(
    async (document: string, page: number | null) => {
      // Opened at once, while the press still counts as the user's: a browser blocks a later one.
      const tab = window.open("", "_blank");
      try {
        // A page reads a resource through a conversation, so it gets one for as long as that takes.
        const { id } = await client.flow(FLOW).createSession();
        const file = await client.resources
          .getCollectionResourceFile(id, "documentTableTexts", document)
          .catch((error) => {
            throw (error as { status?: number }).status === 404 ? new Error("The PDF isn't there any more. Add it again to open it.") : error;
          })
          .finally(() => client.sessions.delete(id).catch(() => undefined));
        const url = URL.createObjectURL(file);
        setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
        if (tab === null) throw new Error("Your browser blocked the new tab. Allow it for this page and try again.");
        tab.location.href = `${url}${page === null ? "" : `#page=${page}`}`;
      } catch (error) {
        tab?.close();
        throw error;
      }
    },
    [client],
  );
}

export interface Adding {
  /** Files still on their way in. */
  readonly left: number;
  readonly of: number;
  /** What couldn't be added, was there already or took another's place, in words. */
  readonly said: readonly { readonly name: string; readonly why: string }[];
}
const NOTHING: Adding = { left: 0, of: 0, said: [] };

let coming = 0;
/** The files on their way into each table, which may be added to again meanwhile. */
const into = new Map<string, number>();
const ask = (event: BeforeUnloadEvent) => event.preventDefault();
/** `more` files on their way in, or fewer. This window alone holds them, whatever table it shows, so leaving it would drop them: it asks first. */
const expecting = (more: number): void => {
  coming += more;
  if (coming > 0) window.addEventListener("beforeunload", ask);
  else window.removeEventListener("beforeunload", ask);
};

/** Why a file didn't get in. The server says it in words beside the status. */
const refusalOf = (error: unknown): string => {
  const said = (error as { body?: { error?: unknown; message?: unknown } } | null)?.body;
  if (said?.error === "attachment_too_large") return "It's larger than 20 MB.";
  if (said?.error === "attachment_text_too_large") return "It holds more than 200 KB of words. Split it, or add only the part that matters.";
  return typeof said?.message === "string" ? said.message : errorText(error);
};

/** One table, live, with the user's checks drawn before they are stored. */
export function useTable(id: string) {
  const { value: last, answered, failed, refresh } = useLive<{ table: Table | null; documents: readonly Document[] }>(FLOW, "table", { table: id });
  // Opened again, it starts from what it showed last. A full table can, but one with something missing may have been filled since, and would offer the wrong first step.
  const value = answered || (last?.table?.questions.length && last.documents.length) ? last : undefined;
  const client = useClient();
  const send = useSend();
  const [problem, setProblem] = useState<string>();
  const [adding, setAdding] = useState(NOTHING);
  /** Checks that weren't stored. They stay until the user has seen them. */
  const [lost, setLost] = useState<readonly { readonly document: string; readonly question: string; readonly why: string }[]>([]);
  /** The last thing sent for each cell, so two quick checks land in the order they were made. */
  const sent = useRef(new Map<string, Promise<unknown>>());
  /** Checks made here and not yet seen in a read, by cell. */
  const [mine, setMine] = useState<ReadonlyMap<string, Check | null>>(new Map());

  const documents = useMemo(
    () =>
      (value?.documents ?? []).map((document) => {
        const over = (value?.table?.questions ?? []).filter((question) => mine.has(`${document.id} ${question.id}`));
        if (over.length === 0) return document;
        return { ...document, cells: { ...document.cells, ...Object.fromEntries(over.map((question) => [question.id, { ...(document.cells[question.id] ?? NO_CELL), check: mine.get(`${document.id} ${question.id}`)! }])) } };
      }),
    [value, mine],
  );

  /** Do `work`, then read again. Resolves with whether it was done; what went wrong is shown. */
  const doing = useCallback(
    async (work: () => Promise<unknown>): Promise<boolean> => {
      setProblem(undefined);
      try {
        await work();
        return true;
      } catch (error) {
        setProblem(errorText(error));
        return false;
      } finally {
        refresh();
      }
    },
    [refresh],
  );
  /** Read whatever has no answer yet. Runs on the server, so closing the table doesn't stop it. */
  const readAll = useCallback(
    (again?: { document: string; question: string }) => {
      const running = doing(() => send("readAll", { table: id, ...(again === undefined ? {} : { again }) }));
      // Its answers come in one document at a time; the first sign of it is worth showing at once.
      setTimeout(refresh, 250);
      return running;
    },
    [doing, id, refresh, send],
  );

  const store = useCallback(
    async (document: Document, question: Question, check: Check | null, action: () => Promise<unknown>) => {
      const key = `${document.id} ${question.id}`;
      setMine((now) => new Map(now).set(key, check));
      const turn = (sent.current.get(key) ?? Promise.resolve()).then(action).catch((error) => setLost((now) => [...now, { document: document.name, question: question.text, why: errorText(error) }]));
      sent.current.set(key, turn);
      await turn;
      refresh();
      // The read that `doing` asked for shows it, or shows that it wasn't stored.
      setTimeout(() => setMine((now) => (now.get(key) === check ? new Map([...now].filter(([one]) => one !== key)) : now)), 1_500);
    },
    [refresh],
  );
  /** Say that what the user had said before still holds, though the document now reads differently. */
  const keep = useCallback(
    (document: Document, question: Question) => {
      const cell = document.cells[question.id] ?? NO_CELL;
      const seen = { asked: askedOf(question), version: document.version, read: cell.reading?.answer ?? null };
      void store(document, question, { ...seen, answer: cell.check?.answer ?? null }, () => send("check", { document: document.id, question: question.id, kind: question.kind, ...seen, keep: true }));
    },
    [send, store],
  );
  /** Say the answer shown is right, or, with `answer`, what it is instead. Throws {@link Refused} when `answer` can't be one. */
  const check = useCallback(
    (document: Document, question: Question, answer?: string | null) => {
      const cell = document.cells[question.id] ?? NO_CELL;
      const read = cell.reading?.answer ?? null;
      const kept = cell.check !== null && cell.check.read === read ? cell.check.answer : read;
      const said = answer === undefined ? kept : answer === null ? null : typed(answer, question.kind);
      const seen = { asked: askedOf(question), version: document.version, read };
      void store(document, question, { ...seen, answer: said }, () => send("check", { document: document.id, question: question.id, kind: question.kind, ...seen, ...(answer === undefined ? {} : { answer }) }));
    },
    [send, store],
  );
  const uncheck = useCallback((document: Document, question: Question) => void store(document, question, null, () => send("uncheck", { document: document.id, question: question.id })), [send, store]);

  const asks = (value?.table?.questions.length ?? 0) > 0;
  const asksNow = useRef(asks);
  // `addFiles` can take a while, and a question may be asked meanwhile: it looks here when it is done.
  useEffect(() => {
    asksNow.current = asks;
  });
  /** Bring files in, three at a time, then read them. */
  const addFiles = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0) return;
      setProblem(undefined);
      setAdding((now) => ({ left: now.left + files.length, of: (now.left === 0 ? 0 : now.of) + files.length, said: now.left === 0 ? [] : now.said }));
      expecting(files.length);
      into.set(id, (into.get(id) ?? 0) + files.length);
      const waiting = [...files];
      const names = new Set<string>();
      const one = async (file: File) => {
        let why: string | undefined;
        try {
          if (names.has(file.name.toLowerCase())) throw new Refused("Another file you just added has the same name. Rename one of them.");
          names.add(file.name.toLowerCase());
          const words = await wordsOf(file);
          const stored = await client.upload({ data: words.data, mediaType: words.mediaType, filename: file.name });
          const { was } = await send<{ was: string }>("add", { table: id, name: file.name.slice(0, 200) }, { sessionId: filesIn(id), file: stored });
          if (was === "same") why = "is already here, word for word.";
          if (was === "replaced") why = "took the place of the one that was here.";
        } catch (error) {
          why = `wasn't added. ${refusalOf(error)}`;
        }
        expecting(-1);
        into.set(id, into.get(id)! - 1);
        setAdding((now) => ({ ...now, left: now.left - 1, said: why === undefined ? now.said : [...now.said, { name: file.name, why }] }));
        refresh();
      };
      await Promise.all(
        [0, 1, 2].map(async () => {
          for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) await one(next);
        }),
      );
      // What is kept is with the table by now. If this fails, the next file's or the table's own deletion takes them.
      if (into.get(id) === 0) void dropUploads(client, id).catch(() => undefined);
      if (asksNow.current) void readAll();
    },
    [client, id, readAll, refresh, send],
  );
  const hush = useCallback(() => setAdding((now) => ({ ...now, said: [] })), []);

  const change = useMemo(
    () => ({
      rename: (name: string) => doing(() => send("renameTable", { table: id, name })),
      ask: async (questions: readonly { text: string; kind: Kind }[]) => {
        await send("ask", { table: id, questions });
        refresh();
        void readAll();
      },
      edit: async (question: string, next: { text: string; kind: Kind }) => {
        await send("editQuestion", { table: id, question, ...next });
        refresh();
        void readAll();
      },
      removeQuestion: (question: string) => doing(() => send("removeQuestion", { table: id, question })),
      removeDocument: (document: string) => doing(() => send("removeDocument", { document })),
      /** Questions for these documents: the ones found before, or with `anew`, other ones. */
      suggest: async (anew: boolean) => (await send<{ questions: { text: string; kind: Kind }[] }>("suggestQuestions", { table: id, ...(anew ? { anew } : {}) })).questions,
    }),
    [doing, id, readAll, refresh, send],
  );
  return { lost, clearLost: useCallback(() => setLost([]), []), table: value?.table, documents, failed, refresh, problem, setProblem, adding, hush, addFiles, readAll, check, keep, uncheck, change };
}
export type Held = ReturnType<typeof useTable>;

/** Hand the user `text` as a file. */
export function saveAs(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim() || "Table"}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
