/** The Living Spec as a sheet (`teammates.sheets`), where Teammates has no pages for plugins. */
import { type Links, useStartAtTop } from "./shared/page";
import { SpecScreen } from "./spec";

export default function SpecSheet({ openTeammate, openTask }: Links) {
  const top = useStartAtTop();
  return (
    <div className="ls-root" ref={top}>
      <SpecScreen openTeammate={openTeammate} openTask={openTask} />
    </div>
  );
}
