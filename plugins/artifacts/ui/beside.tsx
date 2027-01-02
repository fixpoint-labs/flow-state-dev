/** The panels other plugins put beside an open artifact, through the `artifacts.beside` slot. */
import { useMemo, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useLive } from "@flow-state-dev/workstation/plugin-ui";
import { Guard, useLoaded, type Fill } from "./kinds";
import type { Artifact } from "./rules";

/** What a panel is drawn with. */
export interface BesideProps {
  readonly artifact: Artifact;
  /** The version on screen, and its content. */
  readonly version: number;
  readonly content: string;
  /** Where the artifact is drawn. A document's own element in it has `data-document`. While it is edited or compared, there is none. */
  readonly drawn: RefObject<HTMLElement | null>;
  /** Write a request in the box of the conversation with Maker, for the user to send. */
  readonly ask: (text: string) => void;
  /** Bring this panel's tab up, when the user presses something of it in the document. */
  readonly show: () => void;
}

/** The panels there are for an artifact of `kind`. Each has a tab of its own beside it. */
export function useBeside(kind: string | undefined): readonly Fill[] {
  const { value } = useLive<readonly Fill[]>("app-ui", "fills", { slot: "artifacts.beside" });
  return useMemo(() => (kind === undefined ? [] : (value ?? []).filter(({ fields }) => fields?.kind === undefined || fields.kind === kind)), [value, kind]);
}

/** Draws each panel in its tab's place. */
export function Beside({ places, onShow, ...props }: Omit<BesideProps, "show"> & { places: Readonly<Record<string, HTMLElement | null>>; onShow: (key: string) => void }) {
  return useBeside(props.artifact.kind).map((fill) => {
    const place = places[fill.key];
    return place ? createPortal(<Panel fill={fill} {...props} show={() => onShow(fill.key)} />, place, fill.key) : null;
  });
}

function Panel({ fill, ...props }: BesideProps & { fill: Fill }) {
  const { component: Added, failed } = useLoaded<BesideProps>(fill);
  const title = fill.title ?? fill.key;
  const broken = <p className="af-quiet">{title} didn’t load.</p>;
  if (Added === undefined) return failed ? broken : null;
  return (
    <section aria-label={title}>
      <Guard instead={broken}>
        <Added {...props} />
      </Guard>
    </section>
  );
}
