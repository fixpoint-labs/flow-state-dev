/** An artifact's own conversation with Maker, beside it: Workstation's chat, with each version where it was made. */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { FileContent } from "@flow-state-dev/core/items";
import { Chat, ChatTime } from "@flow-state-dev/workstation/plugin-ui";
import { MAKER, takeEarly, useEarly, useStart, useWorkforce } from "./api";
import { exactly, when } from "./bits";
import type { Artifact } from "./rules";
import SavedCard from "./saved-card";
import { fromVersion, readSent } from "./sent";

/** Words something on the page put in the box, for the user to go on with. Each has a new `n`. */
export interface Asked {
  readonly text: string;
  readonly n: number;
}
export interface MakerChatProps {
  /** The conversation. None until the first words are sent. */
  readonly session?: string;
  /** What it is about, once that is made. */
  readonly artifact?: Artifact;
  /** The version on screen, when that isn't the newest. */
  readonly older?: number;
  readonly hint: string;
  readonly asked: Asked;
  /** Put the version `n` on screen, or what changed in it. */
  readonly onVersion: (n: number) => void;
  readonly onChanges: (n: number) => void;
  /** Maker saved something this page hasn't read yet. */
  readonly onSaved: () => void;
  /** Something was sent, so what comes next is about the newest version. */
  readonly onSent: () => void;
}

const Around = createContext<MakerChatProps | undefined>(undefined);

/** Where Maker saved a version: one line that puts it on screen. */
function VersionLine({ item }: { item: { value: { id: string; version: number } } }) {
  const { artifact, older, onVersion, onChanges, onSaved } = useContext(Around)!;
  const { id, version } = item.value;
  const unread = artifact === undefined || (artifact.id === id && artifact.versions.at(-1)!.n < version);
  const read = useRef(onSaved);
  read.current = onSaved;
  useEffect(() => {
    if (unread) read.current();
  }, [unread]);
  // Something else, made here all the same, is the card it is in every conversation.
  if (artifact !== undefined && artifact.id !== id) return <SavedCard item={item} />;
  const saved = artifact?.versions.find((one) => one.n === version);
  if (saved === undefined) return <p className="af-quiet">Version {version}{unread ? "" : ", which isn’t kept any more"}</p>;
  return (
    <div className="af-made" data-on={(older ?? artifact!.versions.at(-1)!.n) === version || undefined}>
      <button type="button" title={exactly(saved.at)} onClick={() => onVersion(version)}>
        <strong>Version {version}</strong>
        {saved.note === "" ? null : <span>{saved.note}</span>}
      </button>
      {artifact!.versions[0]!.n === version ? null : (
        <button type="button" className="af-link" aria-label={`See what changed in version ${version}`} onClick={() => onChanges(version)}>
          See what changed
        </button>
      )}
      <ChatTime />
    </div>
  );
}
const CARDS = { "artifacts:saved": VersionLine };

/** What each of Maker's tools does, and did. Two with the same words are one step. */
const TOOLS = {
  listArtifacts: ["looking through your artifacts", "looked through your artifacts"],
  readArtifact: ["reading it", "read it"],
  searchArtifact: ["reading it", "read it"],
  editArtifact: ["making the change", "made the change"],
  saveArtifact: ["writing it", "wrote it"],
  readTemplate: ["reading the template", "read the template"],
  makeFromTemplate: ["making it from the template", "made it from the template"],
  handToCoder: ["writing down what to make", ""],
  createTask: ["handing it over", ""],
  getTask: ["looking how it goes", ""],
  globProjectSource: ["looking through your project", "looked through your project"],
  readProjectSource: ["looking through your project", "looked through your project"],
  grepProjectSource: ["looking through your project", "looked through your project"],
  askUser: ["asking you", ""],
} as const;

export function MakerChat(props: MakerChatProps) {
  const { session, artifact, older, hint, asked, onSent } = props;
  const workforce = useWorkforce();
  const start = useStart();
  /** The conversation just opened, until the artifact itself names it. */
  const [opened, setOpened] = useState<string>();
  const here = session ?? opened;
  const reply = useEarly(here);
  // The same box while what it is about gets made or its conversation opens.
  const [about] = useState(artifact?.id ?? session ?? "");
  const send = async (text: string, files: readonly FileContent[]) => {
    const words = fromVersion(text, older);
    let response: Response | undefined;
    if (here !== undefined) response = await workforce.send(here, words, { stream: true, attachments: files });
    else {
      const session = await start(words, artifact, {}, files);
      response = takeEarly(session);
      setOpened(session);
    }
    onSent();
    return response;
  };
  return (
    <Around.Provider value={props}>
      <Chat
        worker={MAKER}
        sessionId={here}
        draftId={`artifacts:${about}`}
        reply={reply}
        onSend={send}
        cards={CARDS}
        toolWords={TOOLS}
        readSent={readSent}
        about={older === undefined ? undefined : `About version ${older}. The change is saved as the newest.`}
        placeholder={hint}
        prefill={asked}
        empty={artifact === undefined ? undefined : <Empty artifact={artifact} />}
      />
    </Around.Provider>
  );
}

function Empty({ artifact }: { artifact: Artifact }) {
  const last = artifact.versions.at(-1)!;
  return (
    <div className="af-empty">
      <strong>Work on this with Maker</strong>
      <p>Ask for a change and it is saved as a new version. The older ones stay, and so does this conversation.</p>
      <p className="af-quiet">
        Now at version {last.n}, from {when(last.at)}.
      </p>
    </div>
  );
}
