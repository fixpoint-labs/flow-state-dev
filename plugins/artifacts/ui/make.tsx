/** The top of the page: one box to say what Maker should make, with what kind it should be, or the template to make it from, as a chip in it. */
import { type ReactNode } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { MakerForm } from "./maker";
import { Sign } from "./bits";
import { useKinds } from "./kinds";

/** A small drawing of each built-in kind. Its colours are the theme's. */
const DRAWN: Record<string, ReactNode> = {
  document: (
    <>
      <text x="14" y="28" fontSize="17" fill="var(--ink)">
        Aa
      </text>
      <path d="M44 18h50M44 26h34" stroke="var(--team-iris-tile)" />
      <path d="M14 42h84M14 52h76M14 62h84M14 72h50" stroke="var(--line3)" />
    </>
  ),
  app: (
    <>
      <path d="M14 14h.01M22 14h.01M30 14h.01" stroke="var(--line3)" strokeWidth="5" />
      <rect x="12" y="24" width="88" height="20" rx="4" fill="var(--team-teal-tile)" />
      <path d="M16 58h80" stroke="var(--line3)" />
      <circle cx="66" cy="58" r="6" fill="var(--team-teal-tile)" />
      <path d="M16 74h44" stroke="var(--line3)" />
    </>
  ),
  design: (
    <>
      <rect x="13" y="13" width="24" height="70" rx="5" fill="var(--team-orchid-tile)" />
      <rect x="44" y="13" width="24" height="70" rx="5" fill="var(--wash2)" stroke="var(--line3)" strokeWidth="1.5" />
      <rect x="75" y="13" width="24" height="70" rx="5" fill="var(--wash2)" stroke="var(--line3)" strokeWidth="1.5" />
      <path d="M50 24h12M50 32h8M81 24h12M81 44h12" stroke="var(--line3)" />
    </>
  ),
  drawing: (
    <>
      <path d="M36 26h22v36h18" stroke="var(--line3)" fill="none" strokeWidth="2" />
      <rect x="12" y="15" width="30" height="22" rx="5" fill="var(--team-amber-tile)" />
      <circle cx="84" cy="62" r="13" fill="var(--team-coral-tile)" />
      <path d="M58 26h16" stroke="var(--line3)" strokeWidth="2" />
      <rect x="72" y="16" width="26" height="20" rx="10" fill="var(--team-mint-tile)" />
    </>
  ),
};

export interface MakeProps {
  /** The kind chosen, or "". */
  readonly kind: string;
  readonly onKind: (kind: string) => void;
  readonly template?: { readonly name: string; readonly kind: string };
  /** The words are an answer to Maker, not something new. */
  readonly answering: boolean;
  /** Takes the template out of the box, or gives up the answer. */
  readonly onClear: () => void;
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly onSend: (text: string) => Promise<void>;
  readonly busy: boolean;
  readonly autoFocus: boolean;
  /** Each new number puts the keyboard in the box. */
  readonly start: number;
  /** About the template's model, under the box. */
  readonly children?: ReactNode;
}

export function Make({ kind: chosen, onKind, template, answering, onClear, children, ...form }: MakeProps) {
  const kinds = useKinds();
  const kind = kinds.find((one) => one.id === chosen);
  const chip = answering ? { label: "Answer", clear: onClear } : template !== undefined ? { label: template.name, kind: template.kind, clear: onClear } : kind === undefined ? undefined : { label: kind.title, kind: kind.id, clear: () => onKind("") };
  return (
    <div className="af-make">
      <MakerForm
        {...form}
        label={answering ? "Reply to Maker" : "What should Maker make?"}
        hint={answering ? "Your answer" : template !== undefined ? "What the new one is about" : "A brief, a small app, a screen, a diagram"}
        button={answering ? "Send" : "Ask Maker"}
        chip={
          chip === undefined ? null : (
            <span className="af-chip" key={chip.label}>
              {chip.kind === undefined ? null : <Sign kind={chip.kind} />}
              <span title={chip.label}>{chip.label}</span>
              <button type="button" aria-label={`Remove ${chip.label}`} onClick={chip.clear}>
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M3 3l6 6M9 3l-6 6" />
                </svg>
              </button>
            </span>
          )
        }
      />
      {children}
      {answering ? null : (
        <div className="af-kinds" role="group" aria-label="Kind">
          {kinds.map((one) => {
            const on = template === undefined && one.id === chosen;
            return (
              <button key={one.id} type="button" aria-pressed={on} onClick={() => onKind(on ? "" : one.id)}>
                <span>{one.title}</span>
                {DRAWN[one.id] === undefined ? (
                  <Sign kind={one.id} />
                ) : (
                  <svg viewBox="0 0 112 84" fill="none" strokeWidth="4" strokeLinecap="round" aria-hidden="true">
                    {DRAWN[one.id]}
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Before anything is kept: what this page is for. */
export function Nothing({ onFile, onSample }: { onFile: () => void; onSample: () => void }) {
  return (
    <div className="af-nothing">
      <p>What you keep shows up here: documents, small apps, screen designs and drawings, with every version. You can also save one from any reply.</p>
      <Button onClick={onFile}>Add a file</Button>
      <Button look="quiet" onClick={onSample}>
        Show me a sample
      </Button>
    </div>
  );
}
