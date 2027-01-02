/** Every brainstorm, newest first, or those in the archive. */
import { useState } from "react";
import { Button, Loading, Problem, Welcome, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useList, useStudio } from "./api";
import { PluginIcon } from "./icon";
import { Picture } from "./pictures";
import { newest, standing } from "./words";

export function All({ archived, openPage }: { archived: boolean } & Pick<WorkstationLinks, "openPage">) {
  const { value, answered, failed, refresh } = useList();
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
  const move = async (id: string) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await studio("edit", { id, change: { do: "archive", on: !archived } });
      refresh();
    } catch (error) {
      setProblem(errorText(error));
    }
    setBusy(false);
  };
  // An empty list kept from before may have its first brainstorm by now.
  const known = value !== undefined && (answered || value.brainstorms.length > 0) ? value.brainstorms : undefined;
  const lines = known && newest(known, archived);
  const away = known && newest(known, true).length;
  return (
    <>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your brainstorms didn't load." : "This may be out of date."}</Problem>}
      {lines === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : !archived && lines.length === 0 && away === 0 ? (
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
            {archived ? (
              <>
                <Button look="quiet" className="ux-back" onClick={() => openPage("ux-studio")}>
                  ← All brainstorms
                </Button>
                <h2>Archived</h2>
              </>
            ) : (
              <>
                <h2>Brainstorms</h2>
                {away === 0 ? null : (
                  <Button look="quiet" onClick={() => openPage("ux-studio", "archived")}>
                    Archived ({away})
                  </Button>
                )}
                <Button look="primary" onClick={() => openPage("ux-studio", "new")}>
                  New brainstorm
                </Button>
              </>
            )}
          </header>
          {lines.length > 0 ? null : <p className="ux-soft">{archived ? "Nothing is archived." : "All of your brainstorms are archived."}</p>}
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
                {line.sample ? null : (
                  <Button look="quiet" className="ux-put" disabled={busy} aria-label={`${archived ? "Bring back" : "Archive"}: ${line.title}`} onClick={() => void move(line.id)}>
                    {archived ? "Bring back" : "Archive"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
