import { useLayoutEffect, useRef } from "react";

/** For an element whose content changes under a drag: while `on` it keeps the tallest height it had, so what is below it stays put. */
export function useHeld<T extends HTMLElement>(on: boolean) {
  const node = useRef<T>(null);
  useLayoutEffect(() => {
    const element = node.current;
    if (element === null) return;
    element.style.minHeight = on ? `${element.offsetHeight}px` : "";
  });
  return node;
}
