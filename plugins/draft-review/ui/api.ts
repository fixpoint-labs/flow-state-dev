/** Draft Review's data as its screens read and change it. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Client, viewRef } from "@flow-state-dev/client";
import type { MainScreenLinks } from "./shared/main-screen";
import { errorText, type Links as TeammatesLinks, newId, useLive, usePageClient, useRun } from "./shared/page";
import { apply, type Edit, latest, type Line, Refused, type Review, sending, type Source, type Version } from "./rules";

const FLOW = "draft-review";

/** What the page or the sheet is handed to open other things with. */
export type Links = TeammatesLinks & MainScreenLinks;

export const useList = () => {
  const { value, failed, refresh } = useLive<{ reviews: readonly Line[] }>(FLOW, "list");
  return { reviews: value?.reviews, failed, refresh };
};
export const useRunner = () => useRun(FLOW);

export interface Held {
  readonly review: Review;
  /** Every version there is, oldest first. */
  readonly versions: readonly { readonly n: number; readonly at: number }[];
  /** Draw `edits` now and store them. Resolves false when they didn't hold. */
  readonly edit: (edits: readonly Edit[]) => Promise<boolean>;
  readonly send: () => void;
  readonly stop: () => void;
  /** Stop was pressed before the server had begun the round. It ends as soon as it has. */
  readonly stopping: boolean;
  readonly problem: string | undefined;
  readonly clearProblem: () => void;
  readonly sample: boolean;
}

/** A review that lives in this page only. Everything works but sending. */
export function useSample(first: Review): Held {
  const [review, setReview] = useState(first);
  const [problem, setProblem] = useState<string>();
  const now = useRef(first);
  const edit = useCallback(async (edits: readonly Edit[]) => {
    try {
      setReview((now.current = apply(now.current, edits, Date.now())));
      setProblem(undefined);
      return true;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      setProblem(error.message);
      return false;
    }
  }, []);
  return { review, versions: review.versions, edit, send: () => setProblem("This is a sample, so nothing is sent."), stop: () => {}, stopping: false, problem, clearProblem: () => setProblem(undefined), sample: true };
}

/** `review` with edits not yet answered on top. One that no longer fits is left out: the server says why. */
const over = (review: Review, waiting: readonly Entry[]): Review =>
  waiting.reduce((now, { edits, at }) => {
    try {
      return { ...apply(now, edits, at), rev: now.rev };
    } catch (error) {
      if (error instanceof Refused) return now;
      throw error;
    }
  }, review);
interface Entry {
  readonly edits: readonly Edit[];
  readonly at: number;
}

/**
 * A stored review, live. Edits are drawn at once and sent one after the other, in the order they were made.
 * `pending` holds those not answered yet, which a read that lands meanwhile would hide; `answered` the last
 * answer, which can be newer than a read that began before it; `going` a round sent but not begun.
 */
export function useReview(id: string): { readonly held: Held | undefined; readonly gone: boolean; readonly failed: string | undefined; readonly refresh: () => void } {
  const client = usePageClient();
  const run = useRun(FLOW);
  const { value, failed, refresh } = useLive<{ review: Review | null; versions: readonly { n: number; at: number }[] }>(FLOW, "show", { id });
  const [answered, setAnswered] = useState<Review>();
  const [pending, setPending] = useState<readonly Entry[]>([]);
  const [problem, setProblem] = useState<string>();
  const queue = useRef<readonly Entry[]>([]);
  const line = useRef<Promise<unknown>>(Promise.resolve());

  const read = value?.review ?? undefined;
  // The newer of the last read and the last answer: a read that began before an edit can land after it.
  const base = answered !== undefined && (read === undefined || answered.rev > read.rev) ? answered : read;
  // A round is drawn as sent from the press until the server has begun it.
  const [going, setGoing] = useState<{ round: string; since: number }>();
  const review = useMemo(() => {
    if (base === undefined) return undefined;
    const now = over(base, pending);
    if (going === undefined || now.waiting !== null || !now.comments.some((one) => one.state === "draft")) return now;
    return { ...sending(now, { ...going, request: "" }), rev: now.rev };
  }, [base, pending, going]);
  const shown = useRef(review);
  shown.current = review;
  const take = useCallback((next: Review) => setAnswered((now) => (now === undefined || next.rev >= now.rev ? next : now)), []);

  const edit = useCallback(
    (edits: readonly Edit[]): Promise<boolean> => {
      const at = Date.now();
      if (shown.current === undefined) return Promise.resolve(false);
      try {
        shown.current = apply(shown.current, edits, at);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return Promise.resolve(false);
      }
      const entry: Entry = { edits, at };
      const hold = (next: readonly Entry[]) => setPending((queue.current = next));
      setProblem(undefined);
      hold([...queue.current, entry]);
      const done = line.current.then(async () => {
        let ok = false;
        try {
          const answer = await run<{ review?: Review; refused?: string }>("edit", { id, edits });
          if (answer.review !== undefined) take(answer.review);
          ok = answer.refused === undefined;
          if (!ok) setProblem(answer.refused);
        } catch (error) {
          // It may have been stored and only the answer lost, so the next read decides.
          setProblem(`That wasn't confirmed. You see what is saved. ${errorText(error)}`);
          refresh();
        }
        hold(queue.current.filter((one) => one !== entry));
        return ok;
      });
      line.current = done;
      return done;
    },
    [id, run, refresh, take],
  );

  const send = useCallback(() => {
    const round = newId("round");
    const over = () => setGoing((now) => (now?.round === round ? undefined : now));
    setProblem(undefined);
    setGoing({ round, since: Date.now() });
    // After the edits before it, or it would send comments not stored yet.
    line.current = line.current.then(async () => {
      try {
        const sent = await client.flow(FLOW).send("revise", { id, round }, { sessionId: newId(FLOW) });
        setTimeout(refresh, 250);
        void sent
          .result({ pollMs: 400 })
          .then((done) => {
            if (done.status !== "completed" && done.error?.message !== undefined && shown.current?.waiting?.round !== round) setProblem(done.error.message);
          })
          .catch(() => {})
          .finally(() => {
            refresh();
            over();
          });
      } catch (error) {
        over();
        setProblem(`Your comments weren't sent. ${errorText(error)}`);
      }
    });
  }, [client, id, refresh]);

  const [halted, setHalted] = useState<string>();
  const stop = useCallback(() => {
    const waiting = shown.current?.waiting;
    if (waiting === undefined || waiting === null) return;
    // Not begun: there is nothing to stop yet, so it is stopped below once there is.
    if (waiting.request === "") return setHalted(waiting.round);
    void edit([{ do: "stopped", round: waiting.round, why: null }]);
    void client.flow(FLOW).request(waiting.request).abort().catch(() => {});
  }, [client, edit]);

  const begun = base?.waiting?.round;
  // The server has begun the round, so from here on its own word is drawn.
  useEffect(() => setGoing((now) => (now?.round === begun ? undefined : now)), [begun]);
  // Stop, pressed too early, takes effect now.
  useEffect(() => {
    if (halted === undefined || halted !== begun || shown.current?.waiting?.request === "") return;
    setHalted(undefined);
    stop();
  }, [halted, begun, review, stop]);

  // A round whose run ended without a word, as when Teammates was closed, would wait for ever.
  const waiting = base?.waiting;
  const request = waiting?.request;
  const round = waiting?.round;
  useEffect(() => {
    if (request === undefined || request === "" || round === undefined) return;
    let left = false;
    const lost = () => {
      if (!left) void edit([{ do: "stopped", round, why: "Teammates stopped before the new version was done. Your comments are safe: send them again." }]);
    };
    const look = async (): Promise<void> => {
      try {
        const done = await client.flow(FLOW).request(request).result({ pollMs: 1_000 });
        if (left) return;
        refresh();
        if (done.status !== "completed") lost();
      } catch (error) {
        if (left) return;
        if ((error as { status?: number }).status === 404) return lost();
        await new Promise((again) => setTimeout(again, 3_000));
        if (!left) await look();
      }
    };
    void look();
    return () => {
      left = true;
    };
  }, [client, edit, refresh, request, round]);

  const versions = useMemo(() => {
    const known = value?.versions ?? [];
    return review === undefined || known.some((one) => one.n === latest(review).n) ? known : [...known, { n: latest(review).n, at: latest(review).at }];
  }, [value, review]);
  return {
    held: review === undefined ? undefined : { review, versions, edit, send, stop, stopping: halted !== undefined && review.waiting?.round === halted, problem, clearProblem: () => setProblem(undefined), sample: false },
    gone: value !== undefined && value.review === null,
    failed,
    refresh,
  };
}

/** One earlier version, as it was drawn. */
export const useVersion = (id: string, version: number) => useLive<{ drawn: Version; text: string } | null>(FLOW, "document", { id, version });

/** What a new review is started from. */
export interface Start {
  readonly text: string;
  readonly by?: string;
  readonly brief?: string;
  readonly source?: Source;
}

const nameOf = async (client: Client, worker: string): Promise<string> => {
  const roster = (await client.view(viewRef("workforce-roster", "roster"))).value as { id: string; name: string | null }[];
  return roster.find((one) => one.id === worker)?.name ?? "A teammate";
};
type Message = { id?: string; type?: string; role?: string; content?: unknown };
const textIn = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part: { text?: unknown }) => (typeof part.text === "string" ? part.text : "")).join("") : "");
/** What the user asked for before this reply. Only helps the reviser, so nothing waits long or fails for it. */
async function briefOf(client: Client, sessionId: string, replyId: string): Promise<string> {
  let asked = "";
  for (let offset = 0; offset < 10_000; ) {
    const page = await client.sessions.state(sessionId, { includeItems: true, itemTypes: ["message"], offset, limit: 500 });
    for (const item of (page.items ?? []) as Message[]) {
      if (item.id === replyId) return asked;
      if (item.role === "user") asked = textIn(item.content);
    }
    if (page.pagination?.hasMore !== true || page.pagination.nextOffset <= offset) break;
    offset = page.pagination.nextOffset;
  }
  return "";
}
/** Everything a review of this reply starts from. */
export async function startOf(client: Client, reply: { workerId: string; sessionId: string; replyId: string; text: string }): Promise<Start> {
  const slow = new Promise<string>((done) => setTimeout(() => done(""), 3_000));
  const [by, brief] = await Promise.all([nameOf(client, reply.workerId).catch(() => "A teammate"), Promise.race([briefOf(client, reply.sessionId, reply.replyId).catch(() => ""), slow])]);
  return { text: reply.text, by, brief: brief.slice(0, 4_000), source: { kind: "reply", id: reply.replyId } };
}

type Fill = { key: string; error?: string };
/** Whether the Artifacts plugin is here to keep an approved document. */
export function useArtifacts(): boolean {
  const pages = useLive<Fill[]>("app-ui", "fills", { slot: "teammates.pages" }).value;
  const sheets = useLive<Fill[]>("app-ui", "fills", { slot: "teammates.sheets" }).value;
  return [...(pages ?? []), ...(sheets ?? [])].some((one) => (one.key === "artifacts" || one.key === "artifacts/main") && one.error === undefined);
}
export function useSaveToArtifacts() {
  const run = useRun("artifacts");
  return useCallback(
    async (review: Review, text: string): Promise<string> => {
      const saved = await run<{ ok: boolean; id?: string; said?: string }>("save", {
        title: review.title, kind: "document", content: text, note: `Approved in Draft Review, version ${review.approved!.n}`,
        ...(review.source?.kind === "artifact" ? { artifact: review.source.id } : {}),
      });
      if (!saved.ok || saved.id === undefined) throw new Error(saved.said ?? "It wasn't saved.");
      return saved.id;
    },
    [run],
  );
}
