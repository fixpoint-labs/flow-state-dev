/** A button that copies text, and says whether it did. */
import { type ReactNode, useState } from "react";
import { Announce, Button } from "@flow-state-dev/workstation/plugin-ui";

export function Copy({ text, look, children }: { text: () => string; look?: "primary" | "quiet"; children: ReactNode }) {
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      // Missing on a page served over plain HTTP from another machine.
      await navigator.clipboard.writeText(text());
      setSaid("Copied.");
    } catch {
      setSaid("This browser doesn’t allow copying here.");
    }
    setTimeout(() => setSaid(""), 4_000);
  };
  return (
    <>
      <Button look={look} onClick={() => void copy()}>
        {children}
      </Button>
      {said === "" ? null : (
        <span className="sr-quiet" aria-hidden="true">
          {said}
        </span>
      )}
      <Announce>{said}</Announce>
    </>
  );
}
