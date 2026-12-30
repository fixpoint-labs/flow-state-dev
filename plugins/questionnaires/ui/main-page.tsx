/** The plugin's page (`workstation.pages`). Where it is stands in the address, so a reload, Back and a second window land there. */
import { useCallback } from "react";
import { Screen } from "@flow-state-dev/workstation/plugin-ui";
import { addressOf, type Go, placeAt } from "./places";
import { Questionnaires } from "./questionnaires";

export default function MainPage({ item, openPage }: { item?: string; openPage: (key: string, item?: string) => void }) {
  const go = useCallback<Go>((place) => openPage("questionnaires", addressOf(place)), [openPage]);
  return (
    <Screen accent="iris" className="qn-root qn-page">
      <Questionnaires place={placeAt(item)} go={go} />
    </Screen>
  );
}
