/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#3f4a8a"/><rect fill="#ffffff" x="11" y="14" width="42" height="36" rx="4"/><path fill="none" stroke="#c9cee6" stroke-width="2" d="M11 26h42M11 38h42M31 14v36M42 14v36"/><path fill="none" stroke="#3f4a8a" stroke-width="3" stroke-linecap="round" d="M16 20h10M16 32h10M16 44h7"/><circle fill="#2f9e6e" cx="36.5" cy="32" r="3.5"/><circle fill="#2f9e6e" cx="36.5" cy="44" r="3.5"/><path stroke="#d2553f" stroke-width="3" stroke-linecap="round" d="M44.5 32h6"/><circle fill="#2f9e6e" cx="47.5" cy="44" r="3.5"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="eb-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
