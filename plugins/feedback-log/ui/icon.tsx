/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#tile)"><rect width="64" height="64" fill="#d5e6e4"/><path fill="#fffdf8" d="M16 12h32a5 5 0 0 1 5 5v24a5 5 0 0 1-5 5H31l-9 8v-8h-6a5 5 0 0 1-5-5V17a5 5 0 0 1 5-5z"/><path fill="none" stroke="#1f7a74" stroke-width="5" stroke-linecap="round" d="M20 22h24"/><path fill="none" stroke="#1b1a15" stroke-width="5" stroke-linecap="round" d="M20 30h16M20 38h9"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
