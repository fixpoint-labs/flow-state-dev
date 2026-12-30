/** The plugin's icon, the same drawing as `icon.svg`. Decorative: the words beside it name it. */
import { type CSSProperties } from "react";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect x="4" y="4" width="56" height="56" rx="15" fill="#E4573D"/><rect x="14" y="15" width="25" height="6" rx="3" fill="#FFE3DA"/><rect x="14" y="27" width="15" height="6" rx="3" fill="#FFB9A6"/><rect x="14" y="39" width="11" height="6" rx="3" fill="#FFB9A6"/><circle cx="39" cy="37" r="11" fill="#7E1F10" stroke="#FFF7F3" stroke-width="4"/><path d="M47.5 45.5 53 51" stroke="#FFF7F3" stroke-width="5" stroke-linecap="round"/><path d="M34 37h3l2-4 2.500 7 1.500-3h2" stroke="#FFD166" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export function PluginIcon({ size, style }: { size: number; style?: CSSProperties }) {
  return <span aria-hidden="true" className="tkm-icon" style={{ width: size, height: size, ...style }} dangerouslySetInnerHTML={{ __html: DRAWING }} />;
}
