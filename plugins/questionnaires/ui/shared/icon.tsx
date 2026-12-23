/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#3f5fa8"/><rect x="15" y="13" width="37" height="44" rx="4" fill="#1b1a15"/><rect x="12" y="10" width="37" height="44" rx="4" fill="#fffdf8"/><path fill="none" stroke="#2f8f5b" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" d="M18 20.5l3 3 5-6M18 32.500l3 3 5-6"/><rect x="18" y="41" width="8" height="8" rx="2" fill="none" stroke="#1b1a15" stroke-width="2.500"/><path stroke="#1b1a15" stroke-width="3" stroke-linecap="round" d="M32 21h11M32 33h11M32 45h7"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="qn-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
