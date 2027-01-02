/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#tile)"><rect width="64" height="64" fill="#bfe3dc"/><rect x="8" y="12" width="22" height="40" rx="3" fill="#fffdf8"/><rect x="34" y="12" width="22" height="40" rx="3" fill="#fffdf8"/><path fill="none" stroke="#1b1a15" stroke-opacity=".35" stroke-width="3" stroke-linecap="round" d="M13 20h12M13 27h9M39 20h12M39 27h9"/><path fill="none" stroke="#2f8f5b" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" d="M13.500 40l4 4 7.500-8.500"/><path fill="none" stroke="#e4573d" stroke-width="4.500" stroke-linecap="round" d="M41 36.500l8 8M49 36.500l-8 8"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
