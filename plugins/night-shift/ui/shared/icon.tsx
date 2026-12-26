/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#1b1a15"/><g fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="5"><path stroke="#e8f551" d="m13 19 4 4 8-8m-12 21 4 4 8-8"/><path stroke="#fffdf8" d="M34 19h17M34 36h17M34 51h11"/></g><circle cx="18" cy="51" r="4" fill="#c3c6f3"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="ns-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
