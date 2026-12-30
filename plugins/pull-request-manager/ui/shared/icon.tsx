/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#5a3a1c"/><path fill="none" stroke="#f3c878" stroke-width="5" stroke-linecap="round" d="M19 24v17"/><path fill="none" stroke="#fffdf8" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" d="M45 41V30a9 9 0 0 0-9-9h-5M36 14l-7 7 7 7"/><circle cx="19" cy="18" r="6.500" fill="#f3c878"/><circle cx="19" cy="46" r="6.500" fill="#f3c878"/><circle cx="45" cy="46" r="8.500" fill="#fffdf8"/><path fill="none" stroke="#1b1a15" stroke-width="3.500" stroke-linecap="round" stroke-linejoin="round" d="M41 46l3 3 5.500-6"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="prm-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
