/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#fffdf8"/><rect fill="#f4b9c4" x="8" y="9" width="22" height="22" rx="1"/><rect fill="#a8d8bd" x="34" y="8" width="22" height="22" rx="1"/><rect fill="#c3c6f3" x="8" y="35" width="22" height="22" rx="1"/><g transform="rotate(8 46 46)"><rect fill="#e8f551" x="34" y="34" width="24" height="24" rx="1"/></g><path fill="none" stroke="#1b1a15" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M14 17h10M14 23h6"/><circle fill="#1b1a15" cx="45" cy="19" r="5"/><rect fill="#1b1a15" x="14" y="41" width="10" height="10" rx="1"/><path fill="#1b1a15" d="M41 39l12 8-6 1.500-3 5.500z"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="pw-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
