/** Asking a model for a draft. It takes up to a minute, so the user may be somewhere else by then: the draft is kept and offered, and never moves them. */
import { useCallback, useEffect, useRef, useState } from "react";
import { errorText, useRun } from "@flow-state-dev/workstation/plugin-ui";
import type { Draft } from "./api";
import { keepWriting, keptWriting, type Writing } from "./editor";

/** The drafts being made, by which writing they become. Each ends with what went wrong, if anything. One at a time, so an older one can't pass for a newer. */
const going = new Map<string, Promise<string | undefined>>();

/** Draft the writing `which` (`new`, or a runbook's id). `onReady` is called only when this screen is still there. */
export function useDrafting(which: string, onReady: () => void) {
  const send = useRun("runbooks");
  const [busy, setBusy] = useState(() => going.has(which));
  const [problem, setProblem] = useState<string>();
  const here = useRef(false);
  const ready = useRef(onReady);
  ready.current = onReady;
  const follow = useCallback(async (one: Promise<string | undefined>) => {
    setBusy(true);
    setProblem(undefined);
    const why = await one;
    if (!here.current) return;
    setBusy(false);
    if (why === undefined) ready.current();
    else setProblem(why);
  }, []);
  useEffect(() => {
    here.current = true;
    const one = going.get(which);
    if (one !== undefined) void follow(one);
    return () => void (here.current = false);
  }, [which, follow]);

  const draft = (notes: string, become: (draft: Draft) => Writing) => {
    const was = JSON.stringify(keptWriting(which));
    const make = async (): Promise<string | undefined> => {
      try {
        const made = await send<Draft>("draft", { notes });
        if (made.steps.length === 0) return "There were no steps in it. Say what has to be done, in order.";
        if (JSON.stringify(keptWriting(which)) !== was) return "You wrote something else in the meantime, so the draft wasn’t kept.";
        keepWriting(become(made));
        return undefined;
      } catch (error) {
        return `The steps couldn’t be drafted. ${errorText(error)}`;
      } finally {
        going.delete(which);
      }
    };
    const one = make();
    going.set(which, one);
    void follow(one);
  };
  return { busy, problem, draft };
}
