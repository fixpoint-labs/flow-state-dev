/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#tile)"><rect width="64" height="64" fill="#2f8f5b"/><ellipse cx="29" cy="53" rx="18" ry="7" fill="#1b1a15"/><ellipse cx="29" cy="50" rx="18" ry="7" fill="#e8f551"/><ellipse cx="29" cy="44" rx="18" ry="7" fill="#1b1a15"/><ellipse cx="29" cy="41" rx="18" ry="7" fill="#e8f551"/><ellipse cx="29" cy="35" rx="18" ry="7" fill="#1b1a15"/><ellipse cx="29" cy="32" rx="18" ry="7" fill="#e8f551"/><circle fill="#f2a33a" cx="44" cy="16" r="10"/><path fill="none" stroke="#fffdf8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M44 11v10"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
