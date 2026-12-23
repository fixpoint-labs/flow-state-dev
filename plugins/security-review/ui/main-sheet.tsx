/** Security Review's sheet (`teammates.sheets`), for a Teammates without pages. It can grow to the full window. */
import { useState } from "react";
import { SecurityReview } from "./register";
import { type Links, useStartAtTop } from "./shared/page";
import { FullWindow } from "./shared/parts";

export default function MainSheet(links: Links) {
  const top = useStartAtTop();
  const [item, onItem] = useState<string>();
  const [full, setFull] = useState(false);
  const place = { item, onItem };
  return (
    <div className="sr-root" ref={top}>
      {full ? (
        <>
          <p className="sr-quiet">Open in the full window.</p>
          <FullWindow title="Security Review" onClose={() => setFull(false)}>
            <SecurityReview links={links} place={place} onWindow={undefined} />
          </FullWindow>
        </>
      ) : (
        <SecurityReview links={links} place={place} onWindow={() => setFull(true)} />
      )}
    </div>
  );
}
