/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#c3c6f3"/><path fill="#1b1a15" d="M46 18h10v33a5 5 0 0 1-5 5H40z"/><rect fill="#fffdf8" x="8" y="10" width="42" height="46" rx="3"/><rect fill="#1b1a15" x="14" y="16" width="30" height="7" rx="1"/><rect fill="#f2a33a" x="14" y="28" width="14" height="13" rx="1"/><path fill="none" stroke="#1b1a15" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M33 30h10M33 38h10M15 47h28"/></g></svg>`;

/** The icon, `size` pixels wide and high. */
export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="nr-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
