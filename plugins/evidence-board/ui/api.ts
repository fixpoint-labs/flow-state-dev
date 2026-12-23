/** The board as the screens hold it: the stored one with edits not yet answered on top, or the sample, which only the page has. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText, useLive, useRun } from "./shared/page";
import { apply, type Board, type Edit, fallen, NO_BOARD, Refused } from "./rules";

/** The last change that can be taken back: what it said, and the edits that undo it. */
export interface Undo {
  readonly said: string;
  readonly edits: readonly Edit[];
  /** Tell what fell since this board, when one gesture makes several edits. */
  readonly since?: Board;
}
export interface Held {
  readonly board: Board;
  /** Draw `edits` now and store them. `undo` offers to take them back; its words come before the news of a fall. */
  readonly edit: (edits: readonly Edit[], undo?: Undo) => void;
  readonly undo: Undo | undefined;
  readonly takeBack: () => void;
  readonly problem: string | undefined;
}

/** What every board shares: applying an edit to what is on screen, and the way back. */
function useHeld(board: Board, commit: (edits: readonly Edit[], lost: () => void) => void, problem: string | undefined, setProblem: (said: string | undefined) => void): Held {
  const [undo, setUndo] = useState<Undo>();
  const latest = useRef(undo);
  const offer = useCallback((next: Undo | undefined) => setUndo((latest.current = next)), []);
  const shown = useRef(board);
  shown.current = board;
  const edit = useCallback(
    (edits: readonly Edit[], back?: Undo) => {
      const before = shown.current;
      try {
        const after = apply(before, edits);
        shown.current = after;
        setProblem(undefined);
        const next = back === undefined ? undefined : { said: [back.said, fallen(back.since ?? before, after)].filter(Boolean).join(" "), edits: back.edits };
        // Moving a card keeps the last way back; anything else replaces it.
        const replaces = next !== undefined || edits.some((one) => one.do !== "move");
        const last = latest.current;
        if (replaces) offer(next);
        // An edit that didn't hold has nothing to take back, and leaves the way back there was.
        commit(edits, () => replaces && latest.current === next && offer(last));
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
      }
    },
    [commit, offer, setProblem],
  );
  const takeBack = useCallback(() => undo !== undefined && edit(undo.edits), [edit, undo]);
  return useMemo(() => ({ board, edit, undo, takeBack, problem }), [board, edit, undo, takeBack, problem]);
}

/** A board that lives in this page only. */
export function useSampleBoard(sample: Board): Held {
  const [board, setBoard] = useState(sample);
  const [problem, setProblem] = useState<string>();
  const commit = useCallback((edits: readonly Edit[]) => setBoard((now) => apply(now, edits)), []);
  return useHeld(board, commit, problem, setProblem);
}

/** `edits` over `board`, leaving out any the board has since moved past. */
const over = (board: Board, waiting: readonly { edits: readonly Edit[] }[]): Board =>
  waiting.reduce((now, { edits }) => {
    try {
      return apply(now, edits);
    } catch (error) {
      if (error instanceof Refused) return now;
      throw error;
    }
  }, board);

interface Entry {
  readonly edits: readonly Edit[];
  readonly lost: () => void;
}
/** Whether what comes after `edits` was meant for the board they make. */
const turnsBoard = ({ edits }: Entry) => edits.some((one) => one.do === "start" || one.do === "clear");

/** The user's stored board. Edits are sent one after the other, in the order they were made. */
export function useStoredBoard(): Held & { readonly loaded: boolean; readonly failed: string | undefined; readonly refresh: () => void } {
  const { value, failed, refresh } = useLive<Board>("evidence-board", "show");
  const run = useRun("evidence-board");
  const [answered, setAnswered] = useState<Board>();
  const [waiting, setWaiting] = useState<readonly Entry[]>([]);
  const queue = useRef<readonly Entry[]>([]);
  const [problem, setProblem] = useState<string>();
  const line = useRef<Promise<void>>(Promise.resolve());

  // The newer of the last read and the last answer: a read that started before an edit can land after it.
  const base = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  const board = useMemo(() => over(base ?? NO_BOARD, waiting), [base, waiting]);
  const commit = useCallback(
    (edits: readonly Edit[], lost: () => void) => {
      const entry: Entry = { edits, lost };
      const wait = (next: readonly Entry[]) => setWaiting((queue.current = next));
      // What was made after it is taken back first, so the way back ends where it was before `entry`.
      const drop = () => {
        const later = turnsBoard(entry) ? queue.current.slice(queue.current.indexOf(entry) + 1) : [];
        for (const one of [...later].reverse()) one.lost();
        wait(queue.current.filter((one) => !later.includes(one)));
        lost();
      };
      wait([...queue.current, entry]);
      line.current = line.current.then(async () => {
        if (!queue.current.includes(entry)) return;
        try {
          const done = await run<{ board: Board; refused?: string }>("edit", { edits });
          setAnswered(done.board);
          if (done.refused !== undefined) {
            setProblem(done.refused);
            drop();
          }
        } catch (error) {
          // It may have been stored and only the answer lost, so the next read decides.
          setProblem(`Teammates didn't confirm that change. The board shows what is saved. ${errorText(error)}`);
          drop();
          refresh();
        }
        wait(queue.current.filter((one) => one !== entry));
      });
    },
    [run, refresh],
  );
  const held = useHeld(board, commit, problem, setProblem);
  return { ...held, loaded: base !== undefined, failed, refresh };
}

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}
