/** Posting findings on GitHub: what goes there, word for word, before it goes. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Announce, Button, errorText, Loading, Problem, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { PAGE } from "./api";
import type { Draft } from "./rules";
import { count } from "./words";

interface Props {
  readonly n: number;
  readonly run: string;
  readonly ids: readonly string[];
  readonly onClose: () => void;
  readonly onPosted: () => void;
}
export function Posting({ n, run, ids, onClose, onPosted }: Props) {
  const ask = useRun(PAGE);
  const top = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<Draft>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string>();
  const look = useCallback(async () => {
    setDraft(undefined);
    setProblem(undefined);
    try {
      const { refused, ...found } = await ask<Draft & { refused?: string }>("draft", { n, run, ids });
      if (refused === undefined) setDraft(found);
      else setProblem(refused);
    } catch (error) {
      setProblem(errorText(error));
    }
  }, [ask, n, run, ids]);
  useEffect(() => {
    top.current?.focus();
    void look();
  }, [look]);
  const send = async () => {
    setBusy(true);
    try {
      const done = await ask<{ url?: string; refused?: string }>("send", { n, run, ids, key: draft!.key });
      if (done.url === undefined) throw new Error(done.refused);
      setUrl(done.url);
      setProblem(done.refused);
      onPosted();
    } catch (error) {
      // What is on GitHub may not be what was shown, so it has to be looked at again.
      setDraft(undefined);
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  const loose = draft === undefined ? 0 : ids.length - draft.comments.length;
  return (
    <section className="prm-posting" aria-label="Post on GitHub">
      <h5 ref={top} tabIndex={-1}>
        {url === undefined ? "What will be posted" : "Posted"}
      </h5>
      <Announce>{url === undefined ? "" : "Posted on GitHub."}</Announce>
      {url !== undefined ? (
        <p>
          {ids.length === 1 ? "The finding is" : `${count(ids.length, "finding")} are`} on pull request #{n}.{" "}
          <a href={url} target="_blank" rel="noreferrer">
            See it on GitHub
          </a>
        </p>
      ) : problem !== undefined ? null : draft === undefined ? (
        <Loading label="Finding the lines on GitHub" />
      ) : (
        <p>
          {draft.body === "" ? "One comment on its line" : `One review${draft.comments.length === 0 ? "" : ` with ${count(draft.comments.length, "comment")} on the code`}`}, on pull request #{n}, {draft.as === null ? "with the GitHub sign-in Workstation has" : `as ${draft.as}`}. It only comments: it doesn’t approve or ask for changes.
          {loose === 0 ? "" : ` ${loose === 1 ? "One finding has" : `${loose} findings have`} no line in the change as it is now, so GitHub takes no comment there. ${loose === 1 ? "It stands" : "They stand"} in the review’s own text.`}
        </p>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="prm-buttons">
        {draft !== undefined && url === undefined ? (
          <Button look="primary" disabled={busy} onClick={() => void send()}>
            {busy ? "Posting" : "Post on GitHub"}
          </Button>
        ) : null}
        {problem === undefined || url !== undefined ? null : <Button onClick={() => void look()}>Look again</Button>}
        <Button disabled={busy} onClick={onClose}>
          {url === undefined ? "Cancel" : "Close"}
        </Button>
      </div>
      {draft === undefined || url !== undefined ? null : (
        <>
          {draft.body === "" ? null : <pre>{draft.body}</pre>}
          {draft.comments.map((one, at) => (
            <div key={at}>
              <p className="prm-quiet">
                <code>{one.path}</code>, {one.from === one.to ? `line ${one.to}` : `lines ${one.from} to ${one.to}`}
                {one.before ? " as it was before" : ""}
              </p>
              <pre>{one.body}</pre>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
