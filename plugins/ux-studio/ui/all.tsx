/** Every brainstorm, newest first. */
import { useState } from "react";
import { Button, Loading, Problem, Welcome, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useList, useStudio } from "./api";
import { PluginIcon } from "./icon";
import { Picture } from "./pictures";
import { newest, standing } from "./words";

export function All({ openPage }: Pick<WorkstationLinks, "openPage">) {
  const { value, failed, refresh } = useList();
  const studio = useStudio();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const sample = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      openPage("ux-studio", (await studio("sample")).one!.id);
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  };
  const lines = value && newest(value.brainstorms);
  return (
    <>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your brainstorms didn't load." : "This may be out of date."}</Problem>}
      {lines === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : lines.length === 0 ? (
        <Welcome
          icon={<PluginIcon size={64} />}
          title="See your app improved before anyone builds it"
          actions={
            <>
              <Button look="primary" onClick={() => openPage("ux-studio", "new")}>
                New brainstorm
              </Button>
              <Button look="quiet" disabled={busy} onClick={() => void sample()}>
                Show me a sample
              </Button>
            </>
          }
        >
          UX Studio takes a picture of your running app and brings back ideas drawn as finished screens. Pick the ones to build, or ask for a new set.
        </Welcome>
      ) : (
        <>
          <header className="ux-head">
            <h2>Brainstorms</h2>
            <Button look="primary" onClick={() => openPage("ux-studio", "new")}>
              New brainstorm
            </Button>
          </header>
          <ul className="ux-cards">
            {lines.map((line) => (
              <li key={line.id}>
                <button type="button" className="ux-card" onClick={() => openPage("ux-studio", line.id)}>
                  <Picture brainstorm={line.id} of={line.screen} alt="" size={line.size} top />
                  <span className="ux-card-words">
                    <strong>{line.title}</strong>
                    <span className="ux-soft">{standing(line)}</span>
                    {line.unseen ? <span className="ux-new-mark">New ideas</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
