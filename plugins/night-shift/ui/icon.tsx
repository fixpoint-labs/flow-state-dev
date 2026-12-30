/** The plugin's icon, the same drawing as `icon.svg`. */
import type { ComponentProps } from "react";
import { Icon } from "@flow-state-dev/workstation/plugin-ui";

const DRAWING =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="tile"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#tile)"><rect width="64" height="64" fill="#1b1a15"/><g fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="5"><path stroke="#e8f551" d="m13 19 4 4 8-8m-12 21 4 4 8-8"/><path stroke="#fffdf8" d="M34 19h17M34 36h17M34 51h11"/></g><circle cx="18" cy="51" r="4" fill="#c3c6f3"/></g></svg>`;

export const PluginIcon = (look: Omit<ComponentProps<typeof Icon>, "svg">) => <Icon svg={DRAWING} {...look} />;
