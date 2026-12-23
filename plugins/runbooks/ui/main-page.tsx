/** Runbooks across the main area (`teammates.pages`). What is open is in the address. */
import { Runbooks } from "./runbooks";
import type { Links } from "./shared/page";

export default function MainPage({ item, openPage, openTeammate }: { item?: string; openPage: (key: string, item?: string) => void } & Links) {
  return (
    <div className="rb-page">
      <Runbooks item={item} onOpen={(next) => openPage("runbooks", next)} links={{ openTeammate }} />
    </div>
  );
}
