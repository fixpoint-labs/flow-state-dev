/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#tile)"><rect width="64" height="64" fill="#4b4fa8"/><rect x="11" y="13" width="42" height="11" rx="3.5" fill="#fffdf8"/><rect x="11" y="27" width="42" height="11" rx="3.5" fill="#cfd2f7"/><rect x="11" y="41" width="42" height="11" rx="3.5" fill="#fffdf8"/><circle cx="18" cy="18.5" r="3" fill="#3f9d78"/><circle cx="18" cy="32.5" r="3" fill="#e8a13a"/><circle cx="18" cy="46.5" r="2.4" fill="none" stroke="#8b8fc4" stroke-width="1.6"/><path d="M25 18.5h20M25 32.5h15M25 46.5h18" stroke="#4b4fa8" stroke-width="2.4" stroke-linecap="round"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
