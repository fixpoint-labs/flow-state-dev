/**
 * Copy to the clipboard, with a moment of "Copied" after: a finished task's result and a
 * teammate's reply copy through it. A browser with no clipboard, or one that refuses the write,
 * leaves the text to select by hand and shows nothing.
 */
import { useCallback, useEffect, useState } from "react";

/** `copy(text)` writes `text` to the clipboard; `copied` is true for 1.5 s after a write that took. */
export function useCopy(): { copied: boolean; copy: (text: string) => Promise<void> } {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const reset = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(reset);
  }, [copied]);
  const copy = useCallback(async (text: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // A refused clipboard leaves the text to select by hand.
    }
  }, []);
  return { copied, copy };
}
