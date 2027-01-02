/**
 * A plugin's page, in the conversation's place: a fill of the `workstation` kit's `pages` slot under a
 * bar with its title. The page draws the rest of the main area itself, edge to edge, and scrolls in
 * it. Opened on another item it stays mounted and is handed the new one, at its top; opening anything else
 * unmounts it. An address that names a page no plugin adds says so.
 */
import { useMemo } from "react";
import { UiFill } from "@flow-state-dev/app/react";
import { WORKSTATION_KIT } from "../lib/plugin-fills";
import { usePluginPages } from "./rail-tabs";
import { useFillLinks } from "./fill-links";
import type { OpenPage, WorkstationPageProps } from "./fill-props";
import { TabIcon } from "./TabIcon";
import { useItemScroll } from "./use-item-scroll";
import { Loading } from "../../plugin-ui/parts";

export function PageScreen({ page }: { page: OpenPage }) {
  const { settled, fills } = usePluginPages();
  const links = useFillLinks();
  const props = useMemo(() => ({ ...links, ...(page.item === undefined ? {} : { item: page.item }) }) satisfies WorkstationPageProps, [links, page.item]);
  const scroll = useItemScroll(page.key, page.item);
  const fill = fills.find((f) => f.key === page.key);
  const title = fill?.title ?? page.key;
  const icon = fill?.fields?.icon;
  return (
    <main aria-label={title} data-page={page.key} tabIndex={-1} className="flex h-full min-h-0 min-w-0 flex-col bg-background outline-none">
      {fill === undefined ? (
        settled ? <p className="m-auto px-6 text-sm text-text-2">No page "{page.key}" is installed. Its plugin may have been removed.</p> : <div className="px-6 pt-17"><Loading /></div>
      ) : (
        <>
          <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-6 text-text-2">
            {typeof icon === "string" ? <TabIcon icon={icon} title={title} /> : null}
            <h1 className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</h1>
          </header>
          <div data-page-body {...scroll} className="min-h-0 flex-1 overflow-auto">
            <UiFill key={page.key} fill={fill} where={`${WORKSTATION_KIT}.pages`} props={props} placeholder={<div className="px-6 py-5"><Loading /></div>} />
          </div>
        </>
      )}
    </main>
  );
}
