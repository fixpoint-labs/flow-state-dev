/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#2f8f5b"/><ellipse cx="29" cy="53" rx="18" ry="7" fill="#1b1a15"/><ellipse cx="29" cy="50" rx="18" ry="7" fill="#e8f551"/><ellipse cx="29" cy="44" rx="18" ry="7" fill="#1b1a15"/><ellipse cx="29" cy="41" rx="18" ry="7" fill="#e8f551"/><ellipse cx="29" cy="35" rx="18" ry="7" fill="#1b1a15"/><ellipse cx="29" cy="32" rx="18" ry="7" fill="#e8f551"/><circle fill="#f2a33a" cx="44" cy="16" r="10"/><path fill="none" stroke="#fffdf8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M44 11v10"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="bk-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
