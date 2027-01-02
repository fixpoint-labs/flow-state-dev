/**
 * The facts marked in the document as it is drawn, without touching it: ranges the browser paints
 * over the text. A browser that can't do that shows the document as it was, and the panel has it all.
 */
import { type RefObject, useEffect, useRef } from "react";
import { type Fact, placed } from "./facts";
import { finder, readable } from "./text";

const BLOCK = "p, li, td, th, h1, h2, h3, h4, h5, h6, pre";
/** The words of `root` as one text, and the range that a part of it is. */
function wordsOf(root: Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; start: number }[] = [];
  let text = "";
  let last: Element | null = null;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const block = node.parentElement?.closest(BLOCK) ?? null;
    if (text !== "" && block !== last) text += "\n";
    last = block;
    nodes.push({ node, start: text.length });
    text += node.data;
  }
  const at = (place: number) => {
    const found = nodes.findLast((one) => one.start <= place) ?? nodes[0]!;
    return [found.node, Math.min(place - found.start, found.node.length)] as const;
  };
  return {
    text,
    range: (start: number, end: number) => {
      const range = document.createRange();
      range.setStart(...at(start));
      const [node, offset] = at(end - 1);
      range.setEnd(node, offset + 1);
      return range;
    },
  };
}

type Painted = { get(name: string): unknown; set(name: string, value: unknown): void; delete(name: string): void };
const painter = (): { highlights: Painted; Highlight: new (...ranges: Range[]) => unknown } | undefined => {
  const { CSS: css, Highlight } = globalThis as unknown as { CSS?: { highlights?: Painted }; Highlight?: new (...ranges: Range[]) => unknown };
  return css?.highlights === undefined || Highlight === undefined ? undefined : { highlights: css.highlights, Highlight };
};
const NAMES = ["backed", "disputed", "none", "open"] as const;

/** Mark `facts` in what is drawn in `drawn`, the `open` one strongest, and call `onPick` for the one that is pressed. */
export function useMarks(drawn: RefObject<HTMLElement | null> | undefined, content: string, facts: readonly Fact[], open: string | undefined, onPick: (id: string) => void) {
  const pick = useRef(onPick);
  pick.current = onPick;
  const ranges = useRef(new Map<string, Range>());
  useEffect(() => {
    const box = drawn?.current;
    if (!box) return;
    let frame = 0;
    const paint = () => {
      ranges.current = new Map();
      const root = box.querySelector("[data-document]");
      if (root !== null) {
        const words = wordsOf(root);
        const find = finder(words.text);
        for (const { fact, sentence } of placed(facts, content)) {
          const around = find(sentence.words);
          const hit = around === undefined ? undefined : find(readable(fact.says).words, (start, end) => start >= around.start && end <= around.end);
          if (hit !== undefined) ranges.current.set(fact.id, words.range(hit.start, hit.end));
        }
      }
      const by = painter();
      for (const name of by === undefined ? [] : NAMES) {
        const these = facts.filter((fact) => (name === "open" ? fact.id === open : (fact.kept === null ? fact.kind : "backed") === name)).flatMap((fact) => ranges.current.get(fact.id) ?? []);
        by!.highlights.set(`fact-stamp-${name}`, new by!.Highlight(...these));
      }
    };
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paint);
    };
    paint();
    // Editing and comparing take the document away, and closing them brings it back.
    const watch = new MutationObserver(soon);
    watch.observe(box, { childList: true, subtree: true });
    const press = (event: MouseEvent) => {
      if ((event.target as Element).closest("a, button") !== null || document.getSelection()?.isCollapsed === false) return;
      const spot = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null };
      const position = spot.caretPositionFromPoint?.(event.clientX, event.clientY);
      const range = position == null ? spot.caretRangeFromPoint?.(event.clientX, event.clientY) : undefined;
      const [node, offset] = position != null ? [position.offsetNode, position.offset] : [range?.startContainer, range?.startOffset ?? 0];
      const hit = node === undefined ? undefined : [...ranges.current].find(([, one]) => one.isPointInRange(node, offset));
      if (hit !== undefined) pick.current(hit[0]);
    };
    box.addEventListener("click", press);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      box.removeEventListener("click", press);
      for (const name of NAMES) painter()?.highlights.delete(`fact-stamp-${name}`);
    };
  }, [drawn, content, facts, open]);
  /** Bring a fact into view, when it isn't. */
  return (id: string) => {
    const range = ranges.current.get(id);
    if (range === undefined) return;
    const { top, bottom } = range.getBoundingClientRect();
    if (top >= 60 && bottom <= window.innerHeight - 20) return;
    range.startContainer.parentElement?.scrollIntoView({ block: "center" });
  };
}
