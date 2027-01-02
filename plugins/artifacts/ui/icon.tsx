/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#tile)"><rect width="64" height="64" fill="#cfdcd6"/><rect x="21" y="9" width="30" height="36" rx="4" fill="#2f6f73"/><rect x="16" y="14" width="30" height="36" rx="4" fill="#f2a33a"/><rect x="11" y="19" width="30" height="36" rx="4" fill="#fffdf8"/><path fill="none" stroke="#1b1a15" stroke-width="4" stroke-linecap="round" d="M18 29h16M18 37h16M18 45h9"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
