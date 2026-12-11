// FIX-849; FIX-3180 (moved out of `SchemaFormRenderer`, widened for the app kit's settings page).
/**
 * One form control per schema field, shared by the suspension form
 * (`SchemaFormRenderer`) and the app kit's plugin settings page.
 *
 * The suspension form's fields are flat scalars and enums, which draw as they
 * always have. A settings page's fields also draw as a fieldset of their own
 * fields (`object`), a list edited one item per line (`list`, kept as the
 * text typed, read back by the page), or shown read-only with the key to
 * edit by hand (`readonly`). A field marked `trustedOnly` carries a note
 * that it runs on this machine.
 */
import { createElement, type ReactNode } from "react";
import type { SchemaField, SettingsField } from "@flow-state-dev/contracts/types/suspension";

/** Where a field sits, for the read-only hint and nested fields' names. */
export interface SchemaFieldOptions {
  /** The dotted path of the field's parent value (a settings key such as `plugins.<name>`). */
  readonly path?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The control for one field, bound to `value[field.key]`. */
function controlFor(
  field: SchemaField | SettingsField,
  value: Record<string, unknown>,
  setField: (key: string, next: unknown) => void,
  path: string
): ReactNode {
  const current = value[field.key];
  const kind = field.kind;
  if (kind === "boolean") {
    return createElement("input", {
      type: "checkbox",
      checked: current === true,
      onChange: (e: { target: { checked: boolean } }) => setField(field.key, e.target.checked)
    });
  }
  if (kind === "enum") {
    return createElement(
      "select",
      {
        value: typeof current === "string" ? current : "",
        onChange: (e: { target: { value: string } }) => setField(field.key, e.target.value)
      },
      createElement("option", { value: "" }, "Select…"),
      ...(field.options ?? []).map((option) => createElement("option", { key: option, value: option }, option))
    );
  }
  if (kind === "enum-multi") {
    const selected = Array.isArray(current) ? (current as string[]) : [];
    return createElement(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: 2 } },
      ...(field.options ?? []).map((option) =>
        createElement(
          "label",
          { key: option, style: { display: "flex", gap: 6, alignItems: "center" } },
          createElement("input", {
            type: "checkbox",
            checked: selected.includes(option),
            onChange: () =>
              setField(field.key, selected.includes(option) ? selected.filter((o) => o !== option) : [...selected, option])
          }),
          option
        )
      )
    );
  }
  if (kind === "object") {
    const own = isRecord(current) ? current : {};
    const nested = (field as SettingsField).fields ?? [];
    return createElement(
      "fieldset",
      { style: { margin: 0, padding: "4px 8px" } },
      ...nested.map((child) =>
        renderSchemaField(child, own, (key, next) => setField(field.key, { ...own, [key]: next }), undefined, { path })
      )
    );
  }
  if (kind === "list") {
    return createElement("textarea", {
      value: Array.isArray(current) ? current.join("\n") : typeof current === "string" ? current : "",
      rows: 3,
      style: { width: "100%" },
      onChange: (e: { target: { value: string } }) => setField(field.key, e.target.value)
    });
  }
  if (kind === "readonly") {
    return createElement(
      "div",
      null,
      createElement("code", { style: { fontSize: 12 } }, current === undefined ? "(not set)" : JSON.stringify(current)),
      createElement("p", { style: { fontSize: 11, opacity: 0.7, margin: "2px 0 0 0" } }, `Edit "${path}" in settings.json by hand.`)
    );
  }
  // string | number
  return createElement("input", {
    type: kind === "number" ? "number" : "text",
    value: current === undefined || current === null ? "" : String(current),
    style: { width: "100%" },
    onChange: (e: { target: { value: string } }) => setField(field.key, e.target.value)
  });
}

/**
 * Render one field's label, description, control and error. A number or list
 * is kept as the text typed: the form reading it back converts it.
 */
export function renderSchemaField(
  field: SchemaField | SettingsField,
  value: Record<string, unknown>,
  setField: (key: string, next: unknown) => void,
  error: string | undefined,
  options: SchemaFieldOptions = {}
): ReactNode {
  const path = options.path === undefined ? field.key : `${options.path}.${field.key}`;
  const trustedOnly = (field as SettingsField).trustedOnly === true;
  return createElement(
    "div",
    { key: field.key, "data-field": options.path === undefined ? field.key : path, style: { marginBottom: 8 } },
    createElement(
      "label",
      { style: { display: "block", fontSize: 13, fontWeight: 500, marginBottom: 2 } },
      field.label,
      field.required ? createElement("span", { style: { color: "red" } }, " *") : null
    ),
    field.description ? createElement("p", { style: { fontSize: 11, opacity: 0.7, margin: "0 0 4px 0" } }, field.description) : null,
    trustedOnly
      ? createElement("p", { "data-trusted-only": "", style: { fontSize: 11, margin: "0 0 4px 0" } }, "Runs on this machine.")
      : null,
    controlFor(field, value, setField, path),
    error !== undefined ? createElement("p", { style: { color: "red", fontSize: 11, margin: "2px 0 0 0" } }, error) : null
  );
}
