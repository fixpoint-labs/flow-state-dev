/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { useId, type CSSProperties } from "react";

/** Every copy gets ids of its own, so one hidden copy can't blank another's fills. */
const drawing = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="${id}tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#${id}tile)"><rect width="64" height="64" fill="#c3c6f3"/><path fill="#fffdf8" d="M14 8h26l10 10v38H14z"/><path fill="#4358cf" d="M40 8l10 10H40z"/><path fill="none" stroke="#2f8f5b" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" d="M21 25h20M21 33h14"/><path fill="none" stroke="#e4573d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" d="M21 41h9"/><path fill="#2f8f5b" d="M35 56q-2-17 19-17q1 19-19 17z"/><path fill="none" stroke="#fffdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M35 56q6-8 13-12"/></g></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  const id = useId().replace(/[^\w-]/g, "");
  return <span aria-hidden="true" className="ls-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: drawing(id) }} />;
}
