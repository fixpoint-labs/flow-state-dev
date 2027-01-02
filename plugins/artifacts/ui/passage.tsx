/** Select part of a document, and ask for a change to just that. */
import { useEffect, useState, type RefObject } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { partCalled, whichOf, type Place } from "./rules";

/** Where `range` stands in the document, when its words alone could mean another place. */
function placeOf(range: Range, document: Element): Place | undefined {
  const part = range.toString().trim();
  const before = range.cloneRange();
  before.selectNodeContents(document);
  before.setEnd(range.startContainer, range.startOffset);
  const { nth, of } = whichOf(document.textContent ?? "", part, before.toString().length + range.toString().search(/\S/));
  if (of < 2) return undefined;
  const at = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  const line = at?.closest("tr, li, p, h1, h2, h3, h4, h5, h6, pre");
  const above = [...document.querySelectorAll("[data-heading]")].filter((heading) => heading !== line && heading.compareDocumentPosition(at!) & Node.DOCUMENT_POSITION_FOLLOWING);
  return { nth, line: line instanceof HTMLTableRowElement ? [...line.cells].map((cell) => cell.textContent).join(" · ") : (line?.textContent ?? ""), under: above.at(-1)?.textContent ?? "" };
}

/** A button beside what is selected in the document inside `within`. */
export function Passage({ within, onAsk }: { within: RefObject<HTMLElement | null>; onAsk: (part: string) => void }) {
  const [at, setAt] = useState<{ top: number; left: number; text: string; place?: Place }>();
  useEffect(() => {
    const look = () => {
      const box = within.current;
      const selected = document.getSelection();
      const text = selected?.toString().trim() ?? "";
      const inside = (node: Node | null) => box?.querySelector("[data-document]")?.contains(node) === true;
      if (box === null || selected === null || text === "" || !inside(selected.anchorNode) || !inside(selected.focusNode)) return setAt(undefined);
      const range = selected.getRangeAt(0).getBoundingClientRect();
      const around = box.getBoundingClientRect();
      setAt({ text, place: placeOf(selected.getRangeAt(0), box.querySelector("[data-document]")!), top: range.bottom - around.top + 6, left: Math.max(0, Math.min(range.left - around.left, around.width - 170)) });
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
          onAsk(partCalled(at.text, at.place));
          document.getSelection()?.removeAllRanges();
        }}
      >
        Change this part
      </Button>
    </div>
  );
}
