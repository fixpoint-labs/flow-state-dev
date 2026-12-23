/**
 * Teammates keeps a sheet at its end once it is there, as it does a conversation. A list short enough to
 * fit is always at its end, so when it grows, by another range or a drag, the sheet would run down and
 * take the slider from under the pointer. This holds it where it was while the list changes.
 */
const SETTLES = 500;
const ACTS = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
let release: (() => void) | undefined;

/** Let go, before scrolling on purpose. */
export const releaseScroll = (): void => release?.();

/** Hold everything that scrolls around `node` for a moment, or until the user scrolls. */
export function holdScroll(node: HTMLElement | null): void {
  release?.();
  const held: [HTMLElement, number][] = [];
  for (let up = node?.parentElement; up != null; up = up.parentElement) if (up.scrollHeight > up.clientHeight || up.scrollTop > 0) held.push([up, up.scrollTop]);
  const back = () => {
    for (const [one, top] of held) if (one.scrollTop > top) one.scrollTop = top;
  };
  const stop = () => {
    clearTimeout(timer);
    document.removeEventListener("scroll", back, true);
    for (const act of ACTS) document.removeEventListener(act, stop, true);
    release = undefined;
  };
  const timer = setTimeout(stop, SETTLES);
  document.addEventListener("scroll", back, true);
  for (const act of ACTS) document.addEventListener(act, stop, { capture: true, passive: true });
  release = stop;
}
