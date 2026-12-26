/** The daily review in the main content area (`teammates.pages`). */
import { Review } from "./review";
import type { Links } from "./shared/page";

export default function MainPage(links: Links) {
  return (
    <div className="op-page">
      <Review {...links} />
    </div>
  );
}
