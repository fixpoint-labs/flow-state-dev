import type { utility } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { withWarning } from "../outside-text";
import type { FetchResult } from "./types";

/** A fetched or crawled page, with a warning when its text earned one. */
export function withPageWarning(outsideText: utility.OutsideTextCheck | undefined, ctx: BlockContext, page: FetchResult): Promise<FetchResult> {
  return withWarning(outsideText, ctx, page.url, [page.title, page.metadata.description, page.markdown], page);
}
