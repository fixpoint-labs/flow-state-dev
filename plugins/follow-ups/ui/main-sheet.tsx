/** Follow-ups in a sheet (`teammates.sheets`), where Teammates has no pages. */
import { FollowUps } from "./desk";
import { useStartAtTop } from "./shared/page";

export default function MainSheet({ item }: { item?: string }) {
  return <FollowUps item={item} top={useStartAtTop()} />;
}
