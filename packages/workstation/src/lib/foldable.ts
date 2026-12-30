import { useCallback, useEffect, useRef, useState } from "react";
import { readStored, writeStored } from "./stored";

/**
 * A side of the page that folds: whether it is `folded`, whether the window is `narrow` (it
 * matches `narrowQuery`), and `setFolded`.
 *
 * A narrow window folds it, and crossing back to a wide one restores what this viewer last chose
 * there, open until they fold it. Only a wide-window choice is remembered: in memory, and under
 * `key` as `foldedWord` or `open`. A choice made on a narrow window is dropped on purpose when the
 * window crosses the line, so a narrow window always starts folded (the tests pin it).
 */
export function useFoldable(narrowQuery: string, key: string, foldedWord: string): { folded: boolean; narrow: boolean; setFolded: (folded: boolean) => void } {
  const [saved] = useState(() => readStored(key) === foldedWord);
  const wideChoice = useRef(saved);
  const [narrow, setNarrow] = useState(() => typeof window.matchMedia === "function" && window.matchMedia(narrowQuery).matches);
  const [folded, setFoldedNow] = useState(() => narrow || saved);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(narrowQuery);
    const follow = () => {
      setNarrow(query.matches);
      setFoldedNow(query.matches || wideChoice.current);
    };
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, [narrowQuery]);
  const setFolded = useCallback(
    (next: boolean) => {
      setFoldedNow(next);
      if (narrow) return;
      wideChoice.current = next;
      writeStored(key, next ? foldedWord : "open");
    },
    [narrow, key, foldedWord],
  );
  return { folded, narrow, setFolded };
}
