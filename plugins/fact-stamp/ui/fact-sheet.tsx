/** One fact of a document, opened from the Facts tab (`workstation.sheets`): why it stands as it does, and what to do about it. */
import { useState } from "react";
import { Button, errorText, Loading, Problem, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { type Document, useDocument, useSheet } from "./api";
import { type Fact, placed } from "./facts";
import { Details, Line, lookOf } from "./panel";
import { readable } from "./text";

interface SheetProps {
  /** The document's id and the fact's. */
  readonly item?: string;
  readonly openPage: (key: string, item?: string) => void;
}

export default function FactSheet({ item = "", openPage }: SheetProps) {
  const [id, fact] = [item.slice(0, item.lastIndexOf("/")), item.slice(item.lastIndexOf("/") + 1)];
  const { document, content, failed, answered, refresh } = useDocument(id);
  return (
    <Screen accent="rose" className="fs-root fs-one">
      {document === null ? (
        <p className="fs-quiet">This document isn’t in Artifacts any more.</p>
      ) : document === undefined || content === undefined ? (
        failed === undefined ? <Loading label="Loading the fact" /> : <Problem onRetry={refresh}>This didn’t load.</Problem>
      ) : (
        <>
          <One key={item} document={document} content={content} current={answered} id={fact} />
          <div className="fs-acts">
            <Button onClick={() => openPage("artifacts", id)}>Open the document</Button>
          </div>
        </>
      )}
    </Screen>
  );
}

/** `current` is false while the document shown is from before the sheet opened. */
function One({ document, content, current, id }: { document: Document; content: string; current: boolean; id: string }) {
  const { sheet, live, keep, correct } = useSheet(document, content);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** What the document says since the user corrected it here. */
  const [corrected, setCorrected] = useState<string>();
  const attempt = async (work: () => Promise<unknown>, then?: () => void) => {
    setProblem(undefined);
    setSaving(true);
    try {
      await work();
      then?.();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setSaving(false);
    }
  };
  if (corrected !== undefined) return <p role="status">Corrected. The document now says “{corrected}”.</p>;
  const fact: Fact | undefined = sheet && placed(sheet.facts, content).find((one) => one.fact.id === id)?.fact;
  // Only what was read since this opened can say that a fact is gone: a new one isn't in an older answer.
  if (sheet === undefined || (fact === undefined && !(current && live.answered && live.failed === undefined)))
    return live.failed === undefined ? <Loading label="Loading the fact" /> : <Problem onRetry={live.refresh}>This didn’t load.</Problem>;
  if (fact === undefined) return <p className="fs-quiet">The document doesn’t say this any more.</p>;
  return (
    <>
      {live.failed === undefined ? null : <Problem onRetry={live.refresh}>This may be out of date.</Problem>}
      <div data-kind={lookOf(fact)}>
        <div>
          <Line fact={fact} />
        </div>
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <Details
        fact={fact}
        document={document}
        saving={saving}
        onCorrect={() => void attempt(() => correct([fact]), () => setCorrected(readable(fact.wording!).words))}
        onKeep={(note) => void attempt(() => keep(fact, note))}
      />
    </>
  );
}
