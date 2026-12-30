/**
 * What the window does with a navigation it didn't start: the reported page goes on, a file is
 * never loaded (a pack dropped on the window is opened as a pack instead), and anything else is
 * cancelled, a web link opening in the browser. Cancelling comes first, before anything that reads
 * the address can throw: a throw would skip it, and the window would navigate.
 */
// FIX-3156 slice 2.
import { packOfDrop } from "./packs.ts";

/** Decide `event` for a navigation to `url`: `allowed` says whether it may load, `pack` opens a pack, `outside` hands a link to the browser. */
export function willNavigate(
  event: { preventDefault(): void },
  url: string,
  to: { allowed(url: string): boolean; pack(path: string): void; outside(url: string): void },
): void {
  if (url.slice(0, 5).toLowerCase() === "file:") {
    event.preventDefault();
    const pack = packOfDrop(url);
    if (pack !== undefined) to.pack(pack);
    return;
  }
  let allowed = false;
  try {
    allowed = to.allowed(url);
  } catch {
    allowed = false;
  }
  if (allowed) return;
  event.preventDefault();
  to.outside(url);
}
