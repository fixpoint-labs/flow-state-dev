/**
 * Comments and changes marked in the document as it is drawn, without touching it: ranges the
 * browser paints over the text. One that can't do that shows the document as it was, and the cards say it all.
 */
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { drawnIn, LOOKS, type Spot } from "./marks";

type Painted = { set(name: string, value: unknown): void; delete(name: string): void };
const painter = () => {
  const { CSS: css, Highlight } = globalThis as unknown as { CSS?: { highlights?: Painted }; Highlight?: new (...ranges: Range[]) => unknown };
  return css?.highlights === undefined || Highlight === undefined ? undefined : { highlights: css.highlights, of: (ranges: Range[]) => new Highlight(...ranges) };
};
const NAMES = [...LOOKS, "active"].map((look) => `artifacts-${look}`);

/** Paint `spots` over what is drawn in `drawn`, the `active` one strongest, and call `onPick` for the one pressed. Answers with a way to bring one into view. */
export function useMarks(drawn: RefObject<HTMLElement | null>, spots: readonly Spot[], active: string | undefined, onPick: (id: string) => void) {
  const pick = useRef(onPick);
  pick.current = onPick;
  const ranges = useRef<readonly { spot: Spot; range: Range }[]>([]);
  // The spots are made anew each time the screen is drawn. Only another set is worth painting again.
  const same = JSON.stringify(spots);
  const held = useMemo(() => spots, [same]);
  useEffect(() => {
    const box = drawn.current;
    if (box === null || held.length === 0) return;
    let frame = 0;
    const paint = () => {
      const root = box.querySelector("[data-document]");
      const find = root === null ? undefined : drawnIn(root);
      ranges.current = held.flatMap((spot) => {
        const range = find?.(spot);
        return range === undefined ? [] : [{ spot, range }];
      });
      const by = painter();
      const of = (wanted: (spot: Spot) => boolean) => ranges.current.filter(({ spot }) => wanted(spot)).map(({ range }) => range);
      for (const look of LOOKS) by?.highlights.set(`artifacts-${look}`, by.of(of((spot) => spot.look === look)));
      by?.highlights.set("artifacts-active", by.of(of((spot) => spot.id === active)));
    };
    paint();
    // Editing and comparing take the document away, and closing them brings it back.
    const watch = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paint);
    });
    watch.observe(box, { childList: true, subtree: true });
    const press = (event: MouseEvent) => {
      if ((event.target as Element).closest("a, button") !== null || document.getSelection()?.isCollapsed === false) return;
      const { clientX: x, clientY: y } = event;
      const hit = ranges.current.find(({ range }) => [...range.getClientRects()].some((one) => x >= one.left && x <= one.right && y >= one.top && y <= one.bottom));
      if (hit !== undefined) pick.current(hit.spot.id);
    };
    box.addEventListener("click", press);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      box.removeEventListener("click", press);
      for (const name of NAMES) painter()?.highlights.delete(name);
      ranges.current = [];
    };
  }, [drawn, held, active]);
  return (id: string) => {
    const range = ranges.current.find(({ spot }) => spot.id === id)?.range;
    if (range === undefined) return;
    const { top, bottom } = range.getBoundingClientRect();
    if (top < 60 || bottom > window.innerHeight - 20) range.startContainer.parentElement?.scrollIntoView({ block: "center" });
  };
}
