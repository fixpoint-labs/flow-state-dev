import { useCallback } from "react";
import { useFoldable } from "./foldable";

/** Below this width the list panel starts folded, so the conversation keeps the space. */
export const NARROW_QUERY = "(max-width: 1023px)";

/**
 * The left side's widths: the rail fits one 36px button with a badge on its corner; the list
 * panel, the grid's column while it is open with no rail; and both together, while it is open
 * beside the rail.
 */
export const SIDEBAR_WIDTH = { rail: "3.5rem", panel: "17rem", open: "20.5rem" } as const;

/**
 * Whether the left list panel is folded, leaving only the rail, and the toggle ({@link useFoldable}).
 *
 * Returns `collapsed` (the panel is folded); `narrow`, when an opened panel lies over the
 * conversation rather than taking its width; `toggle`; `collapse`, which folds it the way a
 * narrow window's opened panel closes once a teammate is picked; and `open`.
 */
export function useSidebar() {
  const { folded: collapsed, narrow, setFolded } = useFoldable(NARROW_QUERY, "workstation.sidebar", "collapsed");
  const toggle = useCallback(() => setFolded(!collapsed), [collapsed, setFolded]);
  const collapse = useCallback(() => setFolded(true), [setFolded]);
  const open = useCallback(() => {
    if (collapsed) setFolded(false);
  }, [collapsed, setFolded]);
  return { collapsed, narrow, toggle, collapse, open };
}
