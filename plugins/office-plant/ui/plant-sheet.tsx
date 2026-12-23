/** The daily review as a sheet, where Teammates has no pages (`teammates.sheets`). */
import { useCallback } from "react";
import { Review } from "./review";
import { type Links, useStartAtTop } from "./shared/page";

export default function PlantSheet(links: Links) {
  const toTop = useStartAtTop();
  // The sheet follows its end when it grows. The first question comes in under the plant, not over it.
  const onFirst = useCallback((review: HTMLElement) => {
    if (!review.contains(document.activeElement)) toTop(review);
  }, [toTop]);
  return <Review {...links} onFirst={onFirst} />;
}
