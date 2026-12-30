/** Draft Review in the main content area (`workstation.pages`). The address holds which review is open. */
import { Screen } from "@flow-state-dev/workstation/plugin-ui";
import type { Links } from "./api";
import { DraftReview } from "./reviews";

export default function MainPage({ item, ...links }: Links & { item?: string }) {
  return (
    <Screen accent="iris" className="rv-page">
      <DraftReview open={item} onOpen={(id) => links.openPage("draft-review", id)} links={links} />
    </Screen>
  );
}
