/** The plugin's screen in the main content area (`workstation.pages`). What is open is in the address, so a reload, Back and a link land on it. */
import { useCallback, useRef } from "react";
import { Screen as PluginScreen } from "@flow-state-dev/workstation/plugin-ui";
import { Screen } from "./screen";

export default function MainPage({ item, openPage }: { item?: string; openPage: (key: string, item?: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const toTop = useCallback(() => {
    for (let up = root.current?.parentElement; up; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
  }, []);
  return (
    <PluginScreen accent="teal" ref={root} className="it-root it-page">
      <Screen item={item} onOpen={(next) => openPage("instruction-tests", next)} toTop={toTop} />
    </PluginScreen>
  );
}
