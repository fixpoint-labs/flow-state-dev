/** Select part of a document, and ask for a change to just that. */
import { useEffect, useState, type RefObject } from "react";
import { partCalled } from "./rules";
import { Button } from "./shared/parts";

/** A button beside what is selected in the document inside `within`. */
export function Passage({ within, onAsk }: { within: RefObject<HTMLElement | null>; onAsk: (part: string) => void }) {
  const [at, setAt] = useState<{ top: number; left: number; text: string }>();
  useEffect(() => {
    const look = () => {
      const box = within.current;
      const selected = document.getSelection();
      const text = selected?.toString().trim() ?? "";
      const inside = (node: Node | null) => box?.querySelector("[data-document]")?.contains(node) === true;
      if (box === null || selected === null || text === "" || !inside(selected.anchorNode) || !inside(selected.focusNode)) return setAt(undefined);
      const range = selected.getRangeAt(0).getBoundingClientRect();
      const around = box.getBoundingClientRect();
      setAt({ text, top: range.bottom - around.top + 6, left: Math.max(0, Math.min(range.left - around.left, around.width - 170)) });
    };
    document.addEventListener("selectionchange", look);
    return () => document.removeEventListener("selectionchange", look);
  }, [within]);
  if (at === undefined) return null;
  return (
    <div className="af-passage" style={{ top: at.top, left: at.left }} onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()}>
      <Button
        look="primary"
        onClick={() => {
          onAsk(partCalled(at.text));
          document.getSelection()?.removeAllRanges();
        }}
      >
        Change this part
      </Button>
    </div>
  );
}
