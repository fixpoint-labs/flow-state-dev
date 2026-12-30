/** The record in a sheet (`teammates.sheets`), where Teammates has no pages. */
import { useState } from "react";
import { type Links, useStartAtTop } from "./shared/page";
import { FocusGroup, type Place } from "./record";

export default function MainSheet({ openTeammate }: Links) {
  const top = useStartAtTop();
  const [at, go] = useState<Place>("requests");
  return (
    <div className="fg-root" ref={top}>
      <FocusGroup at={at} go={go} wide={false} openTeammate={openTeammate} />
    </div>
  );
}
