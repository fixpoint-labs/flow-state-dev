/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#e8f551"/><rect fill="#1b1a15" x="13" y="46" width="38" height="8" rx="3"/><path fill="#e4573d" d="M19 46V34a13 13 0 0 1 26 0v12z"/><path fill="#fffdf8" d="M27 46V35a5 5 0 0 1 5-5" opacity=".55"/><path fill="none" stroke="#1b1a15" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" d="M32 9v6M12 17l4 4M52 17l-4 4M7 33h5M52 33h5"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="wr-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
