/** The screen in a sheet (`teammates.sheets`), where Teammates has no pages. */
import { useEffect } from "react";
import { type Links, useStartAtTop } from "./shared/page";
import { Screen } from "./screen";

export default function MainSheet({ openTeammate }: Links) {
  const start = useStartAtTop();
  // The sheet opens over the page with the keyboard still behind it.
  useEffect(() => {
    if (document.activeElement?.closest(".rw-root") == null) document.querySelector<HTMLElement>(".rw-root")?.focus({ preventScroll: true });
  }, []);
  return <Screen openTeammate={openTeammate} root={start} />;
}
