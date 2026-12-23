/** War Room in a sheet (`teammates.sheets`), where Teammates has no pages. */
import { type Links, useStartAtTop } from "./shared/page";
import { WarRoom } from "./screen";

export default function RoomSheet({ openTask }: Links) {
  return (
    <div ref={useStartAtTop()}>
      <WarRoom openTask={openTask} />
    </div>
  );
}
