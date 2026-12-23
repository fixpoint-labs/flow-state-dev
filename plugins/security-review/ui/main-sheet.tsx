/** Security Review's sheet (`teammates.sheets`), for a Teammates without pages. It can grow to the full window. */
import { useEffect, useRef, useState } from "react";
import { SecurityReview } from "./register";
import { type Links, useStartAtTop } from "./shared/page";
import { FullWindow } from "./shared/parts";

const scrolled = (node: HTMLElement | null): boolean => node !== null && (node.scrollTop > 0 || scrolled(node.parentElement));

export default function MainSheet(links: Links) {
  const top = useStartAtTop();
  const sheet = useRef<HTMLDivElement>(null);
  const [item, onItem] = useState<string>();
  const [full, setFull] = useState(false);
  // At its beginning to start with, and for each finding opened.
  useEffect(() => top(sheet.current), [top, item]);
  const place = { item, onItem };
  return (
    <div
      className="sr-root"
      ref={(node) => {
        sheet.current = node;
      }}
      // What a press brings in moves the sheet to its end as well. One made at the top stays there.
      onClick={() => scrolled(sheet.current) || top(sheet.current)}
    >
      <SecurityReview
        links={links}
        place={place}
        onWindow={full ? undefined : () => setFull(true)}
        frame={
          full
            ? (screen) => (
                <>
                  <p className="sr-quiet">Open in the full window.</p>
                  <FullWindow title="Security Review" onClose={() => setFull(false)}>
                    {screen}
                  </FullWindow>
                </>
              )
            : undefined
        }
      />
    </div>
  );
}
