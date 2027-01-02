/** The panels other plugins put beside an open artifact, through the `artifacts.beside` slot. */
import type { RefObject } from "react";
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
  /** Write a request to Maker in the box above, for the user to send. */
  readonly ask: (text: string) => void;
}

export function Beside(props: BesideProps) {
  const { value } = useLive<readonly Fill[]>("app-ui", "fills", { slot: "artifacts.beside" });
  return (value ?? []).filter(({ fields }) => fields?.kind === undefined || fields.kind === props.artifact.kind).map((fill) => <Panel key={fill.key} fill={fill} {...props} />);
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
