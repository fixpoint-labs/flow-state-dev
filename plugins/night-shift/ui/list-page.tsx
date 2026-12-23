/** The job list in the main content area. The open job is in the page's address, so a reload and Back land on it. */
import { Jobs } from "./jobs";
import type { Links } from "./shared/page";

export type PageProps = Links & { readonly item?: string; readonly openPage: (key: string, item?: string) => void };
export default function ListPage({ item, openPage, ...links }: PageProps) {
  return (
    <div className="ns-page">
      <Jobs links={links} item={item} onOpen={(id) => openPage("night-shift", id)} />
    </div>
  );
}
