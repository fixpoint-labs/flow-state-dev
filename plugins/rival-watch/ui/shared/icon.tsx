/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#e8f551"/><path fill="#1b1a15" d="M3 32Q17 13 32 13t29 19Q47 51 32 51T3 32z"/><path fill="#fffdf8" d="M10 32q11-13 22-13t22 13Q43 45 32 45T10 32z"/><circle fill="#4358cf" cx="32" cy="32" r="11"/><circle fill="#1b1a15" cx="32" cy="32" r="5.5"/><circle fill="#fffdf8" cx="36" cy="28" r="2.5"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="rw-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
