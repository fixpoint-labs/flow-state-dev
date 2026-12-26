/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { type CSSProperties } from "react";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0f6b66"/><rect x="13" y="13" width="38" height="38" rx="6" fill="#fffdf8"/><path d="M20 23.500l3 3 5.500-6" fill="none" stroke="#0f8f86" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M33.500 24H45" stroke="#1b1a15" stroke-width="3" stroke-linecap="round" opacity=".35"/><circle cx="24" cy="40" r="4" fill="none" stroke="#e0622f" stroke-width="3"/><path d="M33.500 40H45" stroke="#1b1a15" stroke-width="3" stroke-linecap="round"/></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  return <span aria-hidden="true" className="fu-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: DRAWING }} />;
}
