/** The job list in a sheet, for a Teammates without pages. */
import { Jobs } from "./jobs";
import { type Links, useStartAtTop } from "./shared/page";

export default function ListSheet(links: Links) {
  return (
    <div ref={useStartAtTop()}>
      <Jobs links={links} />
    </div>
  );
}
