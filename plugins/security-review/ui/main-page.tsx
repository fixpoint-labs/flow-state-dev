/** Security Review's page in the main area (`workstation.pages`). What is open is in the address: a finding or a tab, a review, or a finding within a review. */
import { Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { SecurityReview } from "./register";
import { placeAt, placeIn } from "./place";

export default function MainPage({ item, openPage, ...links }: WorkstationLinks & { item?: string; openPage: (key: string, item?: string) => void }) {
  const { review, item: open } = placeAt(item);
  const go = (next: string | undefined, within?: string) => openPage("security-review", placeIn(within, next));
  return (
    <Screen accent="teal" className="sr-root sr-main">
      <SecurityReview links={{ ...links, openPage }} place={{ review, item: open, onItem: (next) => go(next), onReview: (run, next) => go(next, run) }} />
    </Screen>
  );
}
