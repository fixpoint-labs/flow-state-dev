/** Templates on screen: saving an artifact as one, and the page of one that is kept. */
import { useEffect, useId, useState, type ReactNode } from "react";
import { Button, Loading, Problem, Split, SplitToggle, errorText, useSplit } from "@flow-state-dev/workstation/plugin-ui";
import { useAct, useContent, useDraft, useModels, useTemplates } from "./api";
import { Sign, useEscape } from "./bits";
import { Drawn, useKinds } from "./kinds";
import type { Artifact, Version } from "./rules";
import { isSameModel, shortModel, type Template, TEMPLATE_LIMITS, type TemplateWords } from "./templates";

/** The words of a template, and its model. */
function Fields({ words, onWords, disabled }: { words: TemplateWords; onWords: (words: TemplateWords) => void; disabled: boolean }) {
  const models = useModels();
  const id = useId();
  const set = (part: Partial<TemplateWords>) => onWords({ ...words, ...part });
  const listed = models?.find((one) => isSameModel(one.id, words.model));
  return (
    <>
      <label htmlFor={`${id}-name`}>Name</label>
      <input id={`${id}-name`} className="wsp-field" value={words.name} disabled={disabled} maxLength={TEMPLATE_LIMITS.name} placeholder="Interactive diagram" onChange={(event) => set({ name: event.target.value })} />
      <label htmlFor={`${id}-use`}>When to use it</label>
      <textarea id={`${id}-use`} className="wsp-field" rows={2} value={words.use} disabled={disabled} maxLength={TEMPLATE_LIMITS.use} placeholder="Explaining how the parts of a system fit together" onChange={(event) => set({ use: event.target.value })} />
      <label htmlFor={`${id}-guide`}>What to keep</label>
      <textarea id={`${id}-guide`} className="wsp-field" rows={9} value={words.guide} disabled={disabled} maxLength={TEMPLATE_LIMITS.guide} placeholder="Look, layout, how it works and what it needs to be given" onChange={(event) => set({ guide: event.target.value })} />
      <label htmlFor={`${id}-model`}>Made with</label>
      <select id={`${id}-model`} className="af-select" value={listed?.id ?? words.model} disabled={disabled} onChange={(event) => set({ model: event.target.value })}>
        <option value="">Whatever Maker runs on</option>
        {words.model === "" || listed !== undefined ? null : <option value={words.model}>{shortModel(words.model)}{models === undefined ? "" : ", not enabled"}</option>}
        {(models ?? []).map((one) => (
          <option key={one.id} value={one.id}>
            {shortModel(one.id)}
            {one.available ? "" : ", can’t be used now"}
          </option>
        ))}
      </select>
    </>
  );
}

const EMPTY: TemplateWords = { name: "", use: "", guide: "", model: "" };

/** Saves one version of an artifact as a template. A model writes the words first; the user has the last one, because teammates choose by them. */
export function SaveTemplate({ artifact, version, madeWith, onSaved, onClose }: { artifact: Artifact; version: Version; madeWith: string | undefined; onSaved: (id: string) => void; onClose: () => void }) {
  const act = useAct();
  const draft = useDraft();
  const [words, setWords] = useState<TemplateWords>();
  const [picked, setPicked] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  useEscape(!saving, onClose);
  const { id } = artifact;
  const { n } = version;
  useEffect(() => {
    let current = true;
    draft(id, n).then(
      (drafted) => current && setWords((now) => now ?? { ...drafted, name: drafted.name.slice(0, TEMPLATE_LIMITS.name), use: drafted.use.slice(0, TEMPLATE_LIMITS.use), guide: drafted.guide.slice(0, TEMPLATE_LIMITS.guide), model: "" }),
      (error: unknown) => {
        if (!current) return;
        setWords((now) => now ?? EMPTY);
        setProblem(`This couldn’t be described for you, so write it yourself. ${errorText(error)}`);
      },
    );
    return () => {
      current = false;
    };
  }, [draft, id, n]);
  const model = picked ?? madeWith ?? "";
  return (
    <form
      className="af-panel"
      aria-label="Save as template"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setProblem(undefined);
        try {
          onSaved((await act("saveTemplate", { artifact: id, version: n, ...words, model })).id!);
        } catch (error) {
          setProblem(errorText(error));
          setSaving(false);
        }
      }}
    >
      <h3>Save as template</h3>
      <p className="af-quiet">A new one will look and work like this one, about something else. Chief of Staff uses it when it fits what you ask for.</p>
      {words === undefined ? (
        <>
          <p role="status">Describing what makes it work</p>
          <Loading />
        </>
      ) : (
        <Fields
          words={{ ...words, model }}
          disabled={saving}
          onWords={(next) => {
            setPicked(next.model);
            setWords(next);
          }}
        />
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="af-line">
        {words === undefined ? (
          <Button onClick={() => setWords(EMPTY)}>Write it myself</Button>
        ) : (
          <Button type="submit" look="primary" disabled={saving}>
            {saving ? "Saving" : "Save template"}
          </Button>
        )}
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The page of one template. */
export function TemplateView({ id, back, onUse, onGone }: { id: string; back: ReactNode; onUse: () => void; onGone: () => void }) {
  const { templates, answered, failed, refresh } = useTemplates();
  const template = templates?.find((one) => one.id === id);
  if (template !== undefined) return <Opened template={template} back={back} onUse={onUse} onGone={onGone} onChanged={refresh} />;
  return (
    <>
      {back}
      {templates !== undefined && answered && failed === undefined ? (
        <p className="af-quiet">This template was deleted.</p>
      ) : failed === undefined ? (
        <Loading />
      ) : (
        <Problem onRetry={refresh}>This didn’t load.</Problem>
      )}
    </>
  );
}

function Opened({ template, back, onUse, onGone, onChanged }: { template: Template; back: ReactNode; onUse: () => void; onGone: () => void; onChanged: () => void }) {
  const kinds = useKinds();
  const act = useAct();
  const { text, failed, retry } = useContent(template.key);
  const { name, use, guide, model } = template;
  const split = useSplit("artifacts.template");
  /** What was saved here, until the next read has it too. */
  const [saved, setSaved] = useState<TemplateWords>();
  useEffect(() => setSaved(undefined), [name, use, guide, model]);
  const [changed, setChanged] = useState<TemplateWords>();
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const kind = kinds.find((one) => one.id === template.kind)?.title ?? "Unknown kind";
  const run = async (work: () => Promise<unknown>, then: () => void) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await work();
      then();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  useEscape(deleting, () => setDeleting(false));
  return (
    <Split
      split={split}
      label="About this template"
      title={<h3>About this template</h3>}
      back="Template"
      side={
        <form
          className="af-template af-beside af-panels"
          onSubmit={(event) => {
            event.preventDefault();
            void run(
              () => act("changeTemplate", { id: template.id, ...changed }),
              () => {
                setSaved(changed);
                setChanged(undefined);
                onChanged();
              },
            );
          }}
        >
          <Fields words={changed ?? saved ?? { name, use, guide, model }} disabled={busy} onWords={setChanged} />
          {problem === undefined ? null : <Problem>{problem}</Problem>}
          {changed === undefined ? null : (
            <div className="af-line">
              <Button type="submit" look="primary" disabled={busy}>
                {busy ? "Saving" : "Save changes"}
              </Button>
              <Button look="quiet" disabled={busy} onClick={() => setChanged(undefined)}>
                Undo
              </Button>
            </div>
          )}
        </form>
      }
    >
      {back}
      <header className="af-head">
        <Sign kind={template.kind} />
        <div>
          <h2 title={name}>{name}</h2>
          <p className="af-quiet">
            Template, {kind.toLowerCase()}
            {model === "" ? "" : `, made with ${shortModel(model)}`}
          </p>
        </div>
        <div className="af-line af-end">
          <SplitToggle split={split}>Details</SplitToggle>
        </div>
      </header>
      <div className="af-bar">
        <Button look="primary" disabled={changed !== undefined} onClick={onUse}>
          Use this template
        </Button>
        {deleting ? null : <Button onClick={() => setDeleting(true)}>Delete</Button>}
      </div>
      {!deleting ? null : (
        <div className="wsp-note" role="group" aria-label="Delete">
          <span>Delete the template “{name}”? What was made from it stays.</span>
          <Button look="danger" disabled={busy} onClick={() => void run(() => act("removeTemplate", { id: template.id }), onGone)}>
            Delete
          </Button>
          <Button autoFocus onClick={() => setDeleting(false)}>
            Keep it
          </Button>
        </div>
      )}
      <div className="af-body">
        {failed !== undefined ? <Problem onRetry={retry}>{failed}</Problem> : text === undefined ? <Loading /> : <Drawn kinds={kinds} kind={template.kind} id={template.key} content={text} title={name} version={1} fill />}
      </div>
    </Split>
  );
}
