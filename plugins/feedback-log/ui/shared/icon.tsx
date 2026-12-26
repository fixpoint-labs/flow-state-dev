/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#d5e6e4"/><path fill="#fffdf8" d="M16 12h32a5 5 0 0 1 5 5v24a5 5 0 0 1-5 5H31l-9 8v-8h-6a5 5 0 0 1-5-5V17a5 5 0 0 1 5-5z"/><path fill="none" stroke="#1f7a74" stroke-width="5" stroke-linecap="round" d="M20 22h24"/><path fill="none" stroke="#1b1a15" stroke-width="5" stroke-linecap="round" d="M20 30h16M20 38h9"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="fl-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
