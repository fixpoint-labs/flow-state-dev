/** The facts beside an open document, in the Artifacts plugin (`artifacts.beside`). */
import type { RefObject } from "react";
import { Screen } from "@flow-state-dev/workstation/plugin-ui";
import type { Document } from "./api";
import { Panel } from "./panel";

interface BesideProps {
  readonly artifact: Document;
  readonly version: number;
  readonly content: string;
  readonly drawn: RefObject<HTMLElement | null>;
  readonly ask: (text: string) => void;
  /** Bring this panel up when another tab stands in its place. An Artifacts that shows the panels one under the other has none. */
  readonly show?: () => void;
}

export default function Beside({ artifact, version, content, drawn, ask, show }: BesideProps) {
  // Facts follow the newest version. An older one is history.
  if (version !== artifact.versions.at(-1)!.n)
    return (
      <Screen accent="rose" className="fs-root fs-panel">
        <h3>Facts</h3>
        <p className="fs-quiet">They are tracked on the newest version.</p>
      </Screen>
    );
  return <Panel key={artifact.id} document={artifact} content={content} drawn={drawn} ask={ask} show={show} />;
}
