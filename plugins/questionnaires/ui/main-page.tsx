/** The plugin's page (`workstation.pages`). Where it is stands in the address, so a reload, Back and a second window land there. */
import { useCallback } from "react";
import { addressOf, type Go, placeAt } from "./places";
import { Questionnaires } from "./questionnaires";

export default function MainPage({ item, openPage }: { item?: string; openPage: (key: string, item?: string) => void }) {
  const go = useCallback<Go>((place) => openPage("questionnaires", addressOf(place)), [openPage]);
  return (
    <div className="qn-root qn-page">
      <Questionnaires place={placeAt(item)} go={go} />
    </div>
  );
}
