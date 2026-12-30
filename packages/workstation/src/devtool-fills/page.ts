/**
 * The DevTool's page (`devtool` in `kit.mts`): `devtool.html`, the app's second page, in a frame. The
 * DevTool brings a whole stylesheet of its own, which would restyle Workstation's if they shared a page.
 * The page's `item` is the session to open on, read once as the frame loads. The address is relative,
 * so it follows the page's `<base>` under a proxy's prefix.
 */
import { createElement } from "react";

export default function DevtoolPage({ item }: { item?: string }) {
  const src = item === undefined ? "devtool.html" : `devtool.html?session=${encodeURIComponent(item)}`;
  return createElement("iframe", { key: src, src, title: "DevTool", className: "block size-full border-0" });
}
