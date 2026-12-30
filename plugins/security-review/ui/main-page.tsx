/** Security Review's page in the main area (`workstation.pages`). What is open is in the address: a finding or a tab, a review, or a finding within a review. */
import { SecurityReview } from "./register";
import type { Links } from "./shared/page";
import { placeAt, placeIn } from "./place";

export default function MainPage({ item, openPage, ...links }: Links & { item?: string; openPage: (key: string, item?: string) => void }) {
  const { review, item: open } = placeAt(item);
  const go = (next: string | undefined, within?: string) => openPage("security-review", placeIn(within, next));
  return (
    <div className="sr-root sr-main">
      <SecurityReview links={links} place={{ review, item: open, onItem: (next) => go(next), onReview: (run, next) => go(next, run) }} />
    </div>
  );
}
