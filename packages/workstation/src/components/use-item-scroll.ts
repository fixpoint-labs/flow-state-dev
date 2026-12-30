import { useLayoutEffect, useRef, type HTMLAttributes, type Ref } from "react";

/**
 * Where a plugin's screen stands in its scroll box as it is opened on one item after another. A
 * record that takes the list's place opens at its top, not as far down as the list was, and the list
 * comes back where it was left. A screen that shows the record beside its list keeps still, as the
 * row that was pressed is still there. `view` names the screen, so another starts anew.
 */
export function useItemScroll(view: string, item: string | undefined): { ref: Ref<any> } & Pick<HTMLAttributes<HTMLElement>, "onScroll" | "onClickCapture" | "onKeyDownCapture"> {
  const box = useRef<HTMLElement>(null);
  const was = useRef({ view, item });
  /** How far down the screen was left before an item took its place. */
  const left = useRef<number | undefined>(0);
  const pressed = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { view, item };
    const beside = pressed.current?.isConnected === true;
    pressed.current = null;
    if (before.view !== view) left.current = 0;
    if (box.current === null || (before.view === view && before.item === item)) return;
    if (before.view === view && beside) {
      // Shown beside its list: there is no place to go back to.
      if (before.item === undefined) left.current = undefined;
    } else if (item !== undefined) box.current.scrollTop = 0;
    else if (left.current !== undefined) box.current.scrollTop = left.current;
  }, [view, item]);
  const press = (event: { target: EventTarget }) => {
    pressed.current = event.target instanceof Element ? event.target : null;
  };
  return {
    ref: box,
    onScroll: (event) => {
      if (was.current.item === undefined) left.current = event.currentTarget.scrollTop;
    },
    onClickCapture: press,
    onKeyDownCapture: press,
  };
}
