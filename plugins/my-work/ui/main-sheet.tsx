/** The office in a sheet over the conversation, where Teammates has no pages for plugins. */
import { Office } from "./office";
import type { Links } from "./shared/page";

export default function MainSheet(links: Links) {
  return <Office {...links} />;
}
