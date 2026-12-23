/** The same screen in a sheet (`teammates.sheets`), where Teammates has no pages. */
import { useEffect, useState } from "react";
import { addressOf, type Place, placeAt } from "./places";
import { Questionnaires } from "./questionnaires";
import { FullWindow } from "./shared/parts";
import { useStartAtTop } from "./shared/page";

const PLACE = "questionnaires:place";

/** `item`: the place to open on, else the last one. */
export default function MainSheet({ item }: { item?: string }) {
  const [place, setPlace] = useState<Place>(() => placeAt(item ?? sessionStorage.getItem(PLACE) ?? undefined));
  const [full, setFull] = useState(false);
  const top = useStartAtTop();
  // A sheet has no address of its own, so the place is kept for the next time it opens.
  useEffect(() => {
    if (place.at !== "reply") sessionStorage.setItem(PLACE, addressOf(place) ?? "");
  }, [place]);
  return (
    <div className="qn-root" ref={top}>
      {full ? (
        <FullWindow title="Questionnaires" onClose={() => setFull(false)}>
          <Questionnaires place={place} go={setPlace} />
        </FullWindow>
      ) : (
        <Questionnaires place={place} go={setPlace} onFull={() => setFull(true)} />
      )}
    </div>
  );
}
