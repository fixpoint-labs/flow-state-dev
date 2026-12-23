/** Draft Review in the main content area (`teammates.pages`). The address holds which review is open. */
import type { Links } from "./api";
import { DraftReview } from "./reviews";

export default function MainPage({ item, ...links }: Links & { item?: string }) {
  return (
    <div className="rv-root rv-page">
      <DraftReview open={item} onOpen={(id) => links.openPage?.("draft-review", id)} links={links} />
    </div>
  );
}
