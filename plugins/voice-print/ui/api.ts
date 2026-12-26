/** Voice Print's data as its screens read and change it, and asking a teammate for a draft. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { errorText, newId, useLive, usePageClient, useRun } from "./shared/page";
import type { Draft, Suggestion, Voice } from "./rules";

const FLOW = "voice-print";
/** A draft as the list reads it: without its text. */
export type Line = Omit<Draft, "original" | "final"> & { readonly hasText: boolean };
export interface Shown {
  readonly voice: Omit<Voice, "dropped">;
  readonly drafts: readonly Line[];
  readonly version: number;
}

/** The rules, who follows them, and the drafts without their text, live. */
export const useShown = () => useLive<Shown>(FLOW, "show");
/** One draft with its text, live. Null when it is gone. */
export const useDraft = (id: string) => useLive<{ draft: Draft | null; version: number }>(FLOW, "draft", { id });

export type Act = (action: string, input?: Record<string, unknown>) => Promise<{ id?: string } | undefined>;
/** Run the plugin's actions one after another. Answers with undefined, and says why in `problem`, when one didn't hold. */
export function useActs(refresh: () => void) {
  const run = useRun(FLOW);
  const [problem, setProblem] = useState<string>();
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef(refresh);
  latest.current = refresh;
  const act: Act = useCallback(
    (action, input = {}) => {
      const next = queue.current.then(async () => {
        try {
          const out = await run<{ refused?: string; id?: string }>(action, input);
          setProblem(out?.refused);
          return out?.refused === undefined ? (out ?? {}) : undefined;
        } catch (error) {
          // It may have been stored all the same: the next read says.
          setProblem(`That wasn't confirmed. ${errorText(error)}`);
          return undefined;
        } finally {
          latest.current();
        }
      });
      queue.current = next;
      return next;
    },
    [run],
  );
  return { act, problem, clear: useCallback(() => setProblem(undefined), []) };
}

/** Run an action that asks a model, naming the app's own. Not in the queue of other changes: a model takes its time. */
function useAskModel() {
  const run = useRun(FLOW);
  const model = useLive<{ model?: string }>("lab-context", "context").value?.model;
  return useCallback(
    async <T>(action: string, input: Record<string, unknown>): Promise<T> => {
      if (model === undefined) throw new Error("Teammates hasn't said which model it uses yet. Try again in a moment.");
      const out = await run<T & { problem?: string }>(action, { ...input, model });
      if (out?.problem !== undefined) throw new Error(out.problem);
      return out;
    },
    [run, model],
  );
}
/** Learn from something the user wrote. Answers with how many rules were added; throws in words. */
export function useStudy(refresh: () => void) {
  const ask = useAskModel();
  return useCallback((text: string) => ask<{ added: number; left?: number }>("study", { text }).finally(refresh), [ask, refresh]);
}
/** Check a text against the rules. Throws in words. */
export function useCheck() {
  const ask = useAskModel();
  return useCallback((text: string) => ask<{ suggestions: Suggestion[]; rules: number; more?: boolean; left?: number }>("check", { text }), [ask]);
}

/** Have a finished draft's edits read. Answers with why not, when it didn't. */
export function useLearn(refresh: () => void) {
  const ask = useAskModel();
  return useCallback(
    async (id: string) => {
      try {
        const going = ask("learn", { id });
        // Show that it is being read as soon as that is stored.
        setTimeout(refresh, 250);
        await going;
        return undefined;
      } catch (error) {
        return errorText(error);
      } finally {
        refresh();
      }
    },
    [ask, refresh],
  );
}

export interface Mate {
  readonly id: string;
  readonly name: string;
  readonly flow: string;
}
/** The teammates who can write by the rules: those who converse. The coding ones work another way and never see them. */
export function useMates(): readonly Mate[] | undefined {
  const { value } = useLive<{ id: string; name: string | null; flow: string }[]>("workforce-roster", "roster");
  return useMemo(() => value?.filter((one) => one.flow === "agent" || one.flow === "coordinator").map((one) => ({ id: one.id, flow: one.flow, name: one.name ?? one.id })), [value]);
}

/** Ask `mate` for a draft, in a conversation of its own, so only the rules carry over from earlier drafts. */
export function useAskFor(act: Act) {
  const client = usePageClient();
  return useCallback(
    async (mate: Mate, ask: string, rules: number): Promise<string | undefined> => {
      const flow = client.flow(mate.flow);
      const { id: sessionId } = await flow.createSession({ state: { workerId: mate.id } });
      const sent = await flow.send("respond", { message: `Write this for me to send: ${ask}\n\nAnswer with the draft alone, as plain text: nothing before or after it, and only one version. Keep it under 2,000 words. Don't ask me anything. Where a fact is missing, leave a gap in [brackets].` }, { sessionId });
      const id = newId("draft");
      return (await act("asked", { id, ask, by: mate.name, rules, turn: { flow: mate.flow, request: sent.id } })) === undefined ? undefined : id;
    },
    [client, act],
  );
}

/** Fetch each draft being written when it is ready, whichever window asked for it, and after a reload. */
export function useArrivals(drafts: readonly Line[] | undefined, act: Act) {
  const client = usePageClient();
  const waiting = useRef(new Set<string>());
  const gone = useRef(false);
  const latest = useRef(drafts);
  latest.current = drafts;
  const [tries, setTries] = useState(0);
  // An answer that lands after the screen closed is left to the next one that opens.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  useEffect(() => {
    /** Nothing waits for it any more: the screen closed, or the draft was removed or asked for again. */
    const over = (id: string) => gone.current || latest.current?.some((draft) => draft.id === id) !== true;
    for (const { id, turn, state, problem } of drafts ?? []) {
      if (state !== "writing" || turn === null || problem !== null || waiting.current.has(id)) continue;
      waiting.current.add(id);
      void client
        .flow(turn.flow)
        .request(turn.request)
        .result({ pollMs: 600 })
        .then(
          (done) => {
            if (over(id)) return;
            const text = typeof done.output === "string" ? done.output.trim() : "";
            return act("arrived", done.status === "completed" && text !== "" ? { id, text } : { id, problem: done.status === "interrupted" ? "Teammates stopped while this was being written." : `The draft didn't come. ${done.error?.message ?? "The conversation says why."}`.slice(0, 400) });
          },
          (error: { status?: number }) => {
            if (over(id)) return;
            if (error.status === 404) return act("arrived", { id, problem: "The draft was lost." });
            // Teammates isn't answering. Look again in a moment.
            return new Promise((done) => setTimeout(done, 3_000));
          },
        )
        .finally(() => {
          waiting.current.delete(id);
          if (!gone.current) setTries((now) => now + 1);
        });
    }
  }, [client, drafts, act, tries]);
}

/** Everything the reply button needs: whether this reply is a draft here already, and taking it. */
export const replyDraft = (replyId: string): string => `reply-${replyId}`.slice(0, 80);
export const nameOfMate = async (client: ReturnType<typeof usePageClient>, id: string): Promise<string> => {
  const roster = (await client.view(viewRef("workforce-roster", "roster"))).value as { id: string; name: string | null }[];
  return roster.find((one) => one.id === id)?.name ?? "A teammate";
};
