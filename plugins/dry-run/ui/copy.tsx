/** Copies a text. Where the browser has no clipboard to give, it shows the text, selected. */
import { useEffect, useRef, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";

export function Copy({ text, label }: { text: string; label: string }) {
  // Kept with the text it is about, so another text starts afresh.
  const [last, setLast] = useState<{ text: string; how: "copied" | "by hand" }>();
  const how = last?.text === text ? last.how : undefined;
  const field = useRef<HTMLTextAreaElement>(null);
  // Selected as it appears, so one keystroke copies it.
  useEffect(() => {
    if (how === "by hand") field.current?.select();
  }, [how]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setLast({ text, how: "copied" });
    } catch {
      setLast({ text, how: "by hand" });
    }
  };
  return (
    <>
      <Button onClick={() => void copy()}>{how === "copied" ? "Copied" : label}</Button>
      {how === "by hand" ? <textarea ref={field} className="wsp-field dr-by-hand" readOnly rows={6} value={text} aria-label="Copy this by hand" /> : null}
    </>
  );
}
