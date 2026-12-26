/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#fffdf8"/><path fill="#c3c6f3" d="M32 0h32v64H32z"/><rect x="11" y="14" width="42" height="36" rx="4" fill="none" stroke="#1b1a15" stroke-width="3"/><path fill="#1b1a15" d="M17 22h9v3h-9zM17 29h9v3h-9zM17 36h9v3h-9z"/><rect x="37" y="21" width="11" height="9" rx="2" fill="#e8f551"/><rect x="37" y="34" width="11" height="9" rx="2" fill="#fffdf8"/><path d="M32 6v52" stroke="#1b1a15" stroke-width="3" stroke-linecap="round"/><circle cx="32" cy="32" r="5" fill="#fffdf8" stroke="#1b1a15" stroke-width="3"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="ux-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
