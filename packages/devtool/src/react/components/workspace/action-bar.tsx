import { useState, useCallback, useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import type { ActionInputSchema } from "@flow-state-dev/client";
import { Button } from "../ui/button";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";
import { useDebug } from "../../context/debug-context";
import { readLastAction, writeLastAction } from "../../config";
import { GROWING, SchemaForm, isSendKey } from "./schema-form";

type ActionBarProps = {
  /**
   * The exact instance the dispatch is addressed to, and the key the
   * last-used action is remembered under. Two copies of a kind declare the same
   * actions but run different code, so remembering per kind would carry one
   * copy's choice onto the other.
   */
  flowId: string | null;
  sessionId: string | null;
  availableActions: string[];
  actionSchemas?: Record<string, ActionInputSchema>;
  onSendAction: (action: string, input: unknown) => Promise<unknown>;
  isSending: boolean;
};

/**
 * What a form starts with: a required choice on its first value. Everything
 * else starts empty. A field with a default is left out, so the server applies
 * it and the form shows only what it sends.
 */
export function getDefaults(schema: ActionInputSchema | undefined): Record<string, unknown> {
  if (!schema || schema.type !== "object") return {};
  const defaults: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(schema.fields)) {
    if (field.type === "enum" && field.required && field.enumValues?.length) {
      // Never an optional choice, which is left out unless picked: an action that
      // refuses a field alongside another (an answer sent with a status) must
      // not be sent one nobody chose.
      defaults[key] = field.enumValues[0];
    }
  }
  return defaults;
}

/** Whether a form can draw a schema. One with no fields draws as such. */
function isRenderable(schema: ActionInputSchema | undefined): boolean {
  return schema !== undefined && schema.type === "object";
}

/** The action input a filled form stands for; empty optional fields are left out. */
export function buildInputFromForm(
  schema: ActionInputSchema,
  values: Record<string, unknown>
): unknown {
  if (schema.type !== "object") return values;
  const result: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(schema.fields)) {
    const val = values[key];
    // Omit undefined optional fields
    if (val === undefined || val === "") {
      if (!field.required && field.default === undefined) continue;
      // Include empty string for required string fields (server will validate)
      if (field.type === "string" && val === "") {
        result[key] = val;
        continue;
      }
      if (field.default !== undefined) continue; // let server apply default
      continue;
    }
    result[key] = val;
  }
  return result;
}

export function ActionBar({
  flowId,
  sessionId,
  availableActions,
  actionSchemas,
  onSendAction,
  isSending
}: ActionBarProps) {
  const { isDebugMode, toggleDebugMode } = useDebug();

  const [selectedAction, setSelectedAction] = useState<string>("");
  const [jsonInput, setJsonInput] = useState("{}");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});
  const [inputMode, setInputMode] = useState<"form" | "json">("json");

  // Sync selectedAction when availableActions arrive or flow changes
  useEffect(() => {
    if (availableActions.length === 0) {
      setSelectedAction((prev) => prev === "" ? prev : "");
      return;
    }
    const persisted = flowId ? readLastAction(flowId) : null;
    const target = persisted && availableActions.includes(persisted)
      ? persisted
      : availableActions[0];
    setSelectedAction((prev) => prev === target ? prev : target);
  }, [availableActions, flowId]);

  // Derive current schema reactively
  const currentSchema = actionSchemas?.[selectedAction];
  const hasForm = isRenderable(currentSchema);

  // Track what we last initialized for to avoid re-running on object reference changes.
  const initializedRef = useRef("");
  useEffect(() => {
    if (!selectedAction) return;
    const schema = actionSchemas?.[selectedAction];
    const key = selectedAction + ":" + (schema ? JSON.stringify(schema) : "null");
    if (key === initializedRef.current) return;
    initializedRef.current = key;
    const renderable = isRenderable(schema);
    const defaults = getDefaults(schema);
    setFormValues(defaults);
    setInputMode(renderable ? "form" : "json");
    setJsonInput(renderable ? JSON.stringify(defaults, null, 2) : "{}");
  }, [selectedAction, actionSchemas]);

  // Sync form ↔ JSON when toggling modes
  const handleModeChange = useCallback((mode: string) => {
    if (mode === "json" && inputMode === "form") {
      const input = buildInputFromForm(currentSchema!, formValues);
      setJsonInput(JSON.stringify(input, null, 2));
    } else if (mode === "form" && inputMode === "json") {
      try {
        const parsed = JSON.parse(jsonInput);
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          setFormValues({ ...getDefaults(currentSchema), ...parsed });
        }
      } catch {
        // Keep existing form values on parse failure
      }
    }
    setInputMode(mode as "form" | "json");
  }, [inputMode, formValues, jsonInput, currentSchema]);

  const handleActionChange = (action: string) => {
    initializedRef.current = "";
    setSelectedAction(action);
    if (flowId) writeLastAction(flowId, action);
  };

  const handleSend = useCallback(async () => {
    if (!selectedAction || !flowId || !sessionId) return;
    // Remember which field is focused so we can restore it after reset.
    const activeEl = document.activeElement as HTMLElement | null;
    const focusedField = activeEl?.closest("[data-field]")?.getAttribute("data-field");
    try {
      let input: unknown;
      if (inputMode === "json") {
        input = JSON.parse(jsonInput);
      } else {
        input = buildInputFromForm(currentSchema!, formValues);
      }
      setJsonError(null);
      await onSendAction(selectedAction, input);
      // Reset fields to defaults — clears text inputs but preserves defaults/enums.
      const defaults = getDefaults(currentSchema);
      setFormValues(defaults);
      setJsonInput(isRenderable(currentSchema) ? JSON.stringify(defaults, null, 2) : "{}");
      // Restore focus to the same field after React re-renders.
      if (focusedField) {
        requestAnimationFrame(() => {
          const container = document.querySelector(`[data-field="${focusedField}"]`);
          const input = container?.querySelector("input, textarea, select") as HTMLElement | null;
          input?.focus();
        });
      }
    } catch (err) {
      if (err instanceof SyntaxError) {
        setJsonError(err.message);
      }
    }
  }, [selectedAction, flowId, sessionId, inputMode, jsonInput, formValues, currentSchema, onSendAction]);

  const disabled = !flowId || !sessionId || isSending;

  const send = (
    <Button className="h-8 flex-none" onClick={handleSend} disabled={disabled} aria-label="Send action" title="Enter sends. Shift+Enter starts a new line.">
      {isSending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      <span>Send ↵</span>
    </Button>
  );

  return (
    // The panel frames the composer (top hairline, inspector ground, padding),
    // so this root adds none of its own.
    <div className="flex flex-col gap-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <select
          aria-label="Action"
          className="h-8 min-w-0 max-w-full rounded-none border border-fs-ink bg-fs-card px-2 font-fs-mono text-xs font-semibold text-fs-ink outline-none focus:border-fs-blue focus:ring-2 focus:ring-fs-blue/20 disabled:opacity-50"
          value={selectedAction}
          onChange={(e) => handleActionChange(e.target.value)}
          disabled={disabled}
        >
          {availableActions.length === 0 && <option value="">No actions</option>}
          {availableActions.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>

        <div className="flex-1" />

        {hasForm && (
          <Tabs value={inputMode} onValueChange={handleModeChange} className="flex-none">
            <TabsList className="items-stretch gap-0 border border-fs-ink/35">
              <TabsTrigger value="form" className={SEGMENT}>Form</TabsTrigger>
              <TabsTrigger value="json" className={`${SEGMENT} border-l border-l-fs-ink/35`}>JSON</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        <button
          type="button"
          onClick={toggleDebugMode}
          title="Debug Mode"
          aria-pressed={isDebugMode}
          className={`h-7 flex-none border px-2.5 font-fs-mono text-[11px] font-medium whitespace-nowrap outline-none hover:border-fs-ink focus-visible:ring-2 focus-visible:ring-fs-blue/40 ${
            isDebugMode ? "border-fs-blue text-fs-blue" : "border-fs-ink/35 text-fs-ink2"
          }`}
        >
          debug {isDebugMode ? "on" : "off"}
        </button>
      </div>

      {inputMode === "form" && currentSchema ? (
        <SchemaForm
          // Which fields are open belongs to one action of one flow.
          key={`${flowId}:${selectedAction}`}
          schema={currentSchema}
          values={formValues}
          onChange={setFormValues}
          disabled={disabled}
          onSubmit={handleSend}
        >
          {send}
        </SchemaForm>
      ) : (
        <div className="flex items-end gap-4">
          <div className="min-w-0 flex-1">
            <textarea
              rows={1}
              aria-label="Input as JSON"
              className={GROWING}
              value={jsonInput}
              onChange={(e) => { setJsonInput(e.target.value); setJsonError(null); }}
              onKeyDown={(e) => {
                if (!isSendKey(e) || isSending) return;
                e.preventDefault();
                void handleSend();
              }}
              placeholder='{"key": "value"}'
              aria-invalid={jsonError !== null || undefined}
              disabled={disabled}
            />
            {jsonError !== null && <p role="alert" className="mt-1 text-xs text-fs-red">{jsonError}</p>}
          </div>
          {send}
        </div>
      )}
    </div>
  );
}

/** One half of the Form/JSON switch; the active half is ink-filled. */
const SEGMENT =
  "border-b-0 px-2.5 pt-[5px] pb-[5px] text-[11px] text-fs-ink data-[state=active]:border-fs-ink/45 data-[state=active]:bg-fs-ink data-[state=active]:text-fs-paper data-[state=active]:hover:text-fs-paper";
