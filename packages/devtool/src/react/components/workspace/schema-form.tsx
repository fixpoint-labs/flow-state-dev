/**
 * A form for one action's input, drawn from its schema.
 *
 * It shows what will be sent: every required field, and each optional one the
 * reader added or that already holds a value. The rest are offered by name
 * underneath. An action can have a dozen optional fields, and drawing them all
 * hides the one that matters.
 */
import { useId, useRef, useState } from "react";
import { X } from "lucide-react";
import type { ActionInputSchema, ActionFieldSchema } from "@flow-state-dev/client";
import { cn } from "../../lib/utils";
import { Input } from "../ui/input";

type SchemaFormProps = {
  schema: ActionInputSchema;
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  disabled?: boolean;
  onSubmit?: () => void;
  /**
   * Fields whose value is fixed by the caller: drawn with that value and not
   * editable. The Tasks tab fixes a row action's `taskId` to the row's task.
   */
  locked?: Record<string, unknown>;
  /** The button that sends the form, drawn at its end. */
  children?: React.ReactNode;
};

const CONTROL =
  "border border-fs-ink/35 bg-fs-card font-fs-mono text-xs text-fs-ink outline-none focus:border-fs-blue focus:ring-2 focus:ring-fs-blue/20 disabled:opacity-50 aria-invalid:border-fs-red";

/** A text box that starts one line tall and grows with what is typed. */
export const GROWING = `${CONTROL} field-sizing-content block max-h-48 min-h-8 w-full resize-none px-2.5 py-[7px] leading-[1.5] placeholder:text-fs-ink4`;

/** Enter in a text box sends; Shift+Enter starts a line. Enter on a button or a choice keeps its own meaning. */
export function isSendKey(event: React.KeyboardEvent): boolean {
  return (
    event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing &&
    (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
  );
}

export function SchemaForm({ schema, values, onChange, disabled, onSubmit, locked, children }: SchemaFormProps) {
  // Two forms can be on screen at once, with fields of one name: the bar's and a task's.
  const formId = useId();
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  // The field or name to focus once it is drawn: adding and removing one swaps it for the other.
  const [focusOn, setFocusOn] = useState<string | null>(null);
  if (schema.type !== "object") return null;

  const fields = Object.entries(schema.fields);
  const isLocked = (name: string) => locked !== undefined && Object.hasOwn(locked, name);
  const isShown = ([name, field]: [string, ActionFieldSchema]) =>
    field.required || isLocked(name) || added.has(name) || values[name] !== undefined;
  const shown = fields.filter(isShown);
  const offered = fields.filter((entry) => !isShown(entry));

  const add = (name: string, field: ActionFieldSchema) => {
    setAdded((held) => new Set(held).add(name));
    setFocusOn(name);
    // A yes-or-no is added to change it from what it would have been.
    const start = field.type === "boolean" ? field.default !== true : field.default;
    if (start !== undefined) onChange({ ...values, [name]: start });
  };
  const remove = (name: string) => {
    setAdded((held) => new Set([...held].filter((other) => other !== name)));
    setFocusOn(name);
    const { [name]: _removed, ...rest } = values;
    onChange(rest);
  };

  return (
    <div
      className="flex flex-col gap-2.5"
      onKeyDown={(event) => {
        if (!isSendKey(event)) return;
        event.preventDefault();
        onSubmit?.();
      }}
    >
      {shown.length > 0 && (
        // The padding keeps a focus ring at the edge from being cut off by the scroll box.
        <div className="-m-0.5 grid max-h-[min(38vh,340px)] grid-cols-[fit-content(150px)_minmax(0,1fr)] gap-x-3 gap-y-2 overflow-y-auto p-0.5">
          {shown.map(([name, field]) =>
            isLocked(name) ? (
              <LockedField key={name} id={`${formId}${name}`} name={name} value={locked![name]} />
            ) : (
              <FieldLine
                key={name}
                id={`${formId}${name}`}
                name={name}
                field={field}
                value={values[name]}
                onChange={(value) => onChange({ ...values, [name]: value })}
                onRemove={field.required ? undefined : () => remove(name)}
                autoFocus={focusOn === name}
                disabled={disabled}
              />
            ),
          )}
        </div>
      )}
      <div className="flex items-end justify-between gap-4">
        <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-3 font-fs-mono text-[11.5px] text-fs-ink3">
          {fields.length === 0 && "This action takes no input."}
          {offered.length > 0 && <span>Add</span>}
          {offered.map(([name, field]) => (
            <button
              key={name}
              type="button"
              aria-label={`Add ${name}`}
              title={hintFor(field)}
              autoFocus={focusOn === name}
              disabled={disabled}
              onClick={() => add(name, field)}
              className="min-h-6 text-fs-ink2 underline decoration-fs-ink/30 decoration-dotted underline-offset-4 outline-none hover:text-fs-blue hover:decoration-fs-blue focus-visible:ring-2 focus-visible:ring-fs-blue/40 disabled:opacity-50"
            >
              {name}
            </button>
          ))}
        </div>
        {children}
      </div>
    </div>
  );
}

/** What a field that isn't drawn yet is for, and what it is when left out. */
function hintFor(field: ActionFieldSchema): string | undefined {
  const without = field.default === undefined ? undefined : `Left out, it is ${JSON.stringify(field.default)}.`;
  return [field.description, without].filter(Boolean).join(" ") || undefined;
}

/** A field's name and control. `contents` lets every line share the form's two columns. */
function Line({ name, htmlFor, children }: { name: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="contents" data-field={name}>
      <label id={`${htmlFor}-label`} htmlFor={htmlFor} className="pt-[7px] font-fs-mono text-[11.5px] leading-[1.5] text-fs-ink2 [overflow-wrap:anywhere]">
        {name}
      </label>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** A field the caller fixed: shown, never edited. */
function LockedField({ id, name, value }: { id: string; name: string; value: unknown }) {
  return (
    <Line name={name} htmlFor={id}>
      <Input
        id={id}
        className="border-dashed bg-transparent text-fs-ink3"
        type="text"
        value={typeof value === "string" ? value : JSON.stringify(value)}
        title="Set to this task"
        readOnly
        aria-readonly
      />
    </Line>
  );
}

type ControlProps = {
  id: string;
  field: ActionFieldSchema;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  autoFocus: boolean;
};

/** Controls as wide as what they hold; the rest fill the line. */
const SHORT: ReadonlySet<ActionFieldSchema["type"]> = new Set(["number", "boolean", "enum"]);

function FieldLine({ id, name, onRemove, ...control }: ControlProps & { name: string; onRemove?: () => void }) {
  return (
    <Line name={name} htmlFor={id}>
      <div className="flex items-start gap-1">
        <div className={cn("min-w-0", !SHORT.has(control.field.type) && "flex-1")}>
          <Control id={id} {...control} />
        </div>
        {onRemove !== undefined && (
          <button
            type="button"
            aria-label={`Remove ${name}`}
            title={`Leave ${name} out`}
            onClick={onRemove}
            className="grid size-8 shrink-0 place-items-center text-fs-ink4 outline-none hover:text-fs-ink focus-visible:ring-2 focus-visible:ring-fs-blue/40"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      {control.field.description !== undefined && (
        <p className="mt-1 line-clamp-2 text-xs text-fs-ink3" title={control.field.description}>
          {control.field.description}
        </p>
      )}
    </Line>
  );
}

function Control({ id, field, value, onChange, disabled, autoFocus }: ControlProps) {
  switch (field.type) {
    case "string":
      return (
        <textarea
          id={id}
          rows={1}
          className={GROWING}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          autoFocus={autoFocus}
        />
      );

    case "number":
      return (
        <Input
          id={id}
          className="w-32"
          type="number"
          value={value !== undefined && value !== null ? String(value) : ""}
          onChange={(event) => onChange(event.target.value === "" ? undefined : Number(event.target.value))}
          min={field.min}
          max={field.max}
          disabled={disabled}
          autoFocus={autoFocus}
        />
      );

    case "boolean":
      return (
        <div role="group" aria-labelledby={`${id}-label`} className="inline-flex border border-fs-ink/35">
          {[true, false].map((choice) => (
            <button
              key={String(choice)}
              type="button"
              aria-pressed={value === choice}
              onClick={() => onChange(choice)}
              disabled={disabled}
              autoFocus={autoFocus && choice}
              className="h-[30px] px-3 font-fs-mono text-xs text-fs-ink3 outline-none hover:text-fs-ink focus-visible:ring-2 focus-visible:ring-fs-blue/40 aria-pressed:bg-fs-ink aria-pressed:text-fs-paper"
            >
              {String(choice)}
            </button>
          ))}
        </div>
      );

    case "enum":
      return (
        <select
          id={id}
          className={cn(CONTROL, "h-8 max-w-full min-w-40 rounded-none px-2")}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          autoFocus={autoFocus}
        >
          {!field.required && field.default === undefined && <option value="">Pick one</option>}
          {field.enumValues?.map((choice) => (
            <option key={choice} value={choice}>
              {choice}
            </option>
          ))}
        </select>
      );

    default:
      return <JsonControl id={id} field={field} value={value} onChange={onChange} disabled={disabled} autoFocus={autoFocus} />;
  }
}

/**
 * A list, an object or a value of unknown shape, typed as JSON.
 *
 * It keeps what was typed: writing the parsed value back would move the cursor
 * and reflow the text each time it happened to parse. Text that isn't JSON is
 * sent as text, since a field of unknown shape may want just that.
 */
function JsonControl({ id, field, value, onChange, disabled, autoFocus }: ControlProps) {
  const typed = useRef<{ text: string; value: unknown }>({ text: "", value: undefined });
  // Changed from outside, such as cleared after a send.
  if (typed.current.value !== value) typed.current = { text: printed(value), value };
  const wants = field.type === "array" ? "list" : field.type === "object" ? "object" : null;
  const wrong =
    wants !== null && value !== undefined && value !== "" &&
    (wants === "list" ? !Array.isArray(value) : typeof value !== "object" || value === null || Array.isArray(value));
  return (
    <>
      <textarea
        id={id}
        rows={1}
        className={GROWING}
        value={typed.current.text}
        onChange={(event) => {
          const text = event.target.value;
          typed.current = { text, value: text === "" ? undefined : parsed(text) };
          onChange(typed.current.value);
        }}
        placeholder={wants === "list" ? '["one", "two"]' : wants === "object" ? '{"key": "value"}' : "Text or JSON"}
        aria-invalid={wrong || undefined}
        disabled={disabled}
        autoFocus={autoFocus}
      />
      {wrong && <p className="mt-1 text-xs text-fs-red">Not a JSON {wants} yet.</p>}
    </>
  );
}

function printed(value: unknown): string {
  if (value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
