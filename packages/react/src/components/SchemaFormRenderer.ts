// FIX-849.
/**
 * Built-in default card for a flat-form suspension.
 *
 * Chosen by `ItemRenderer` for a `user_input` suspension whose `resumeSchema` is
 * a flat object of scalars and enums. Renders one control per property (text /
 * number / checkbox / select), validates via `useSuspensionForm`, and submits the
 * collected object. A single flat object can mix a free-text field, a selection,
 * and a checkbox — covering "one or all three in one resume". Each control is
 * the shared field renderer's (`schemaField.ts`).
 *
 * Nested objects, arrays of objects, and unions are out of bounds here — those
 * route to an author-supplied `render.component` renderer instead.
 */
import { createElement, type ReactNode } from "react";
import { useSuspensionForm } from "../hooks/useSuspensionForm";
import {
  renderActions,
  renderErrorLine,
  renderReceipt,
  type SuspensionFormRendererProps
} from "./suspensionFormShared";
import { renderSchemaField } from "./schemaField";

/** Flat schema-driven form card. */
export function SchemaFormRenderer(props: SuspensionFormRendererProps): ReactNode {
  const { item, isResolved, resolution } = props;
  const form = useSuspensionForm(item, { isResolved, resolution });

  if (form.resolved) return renderReceipt(item, form);

  const value = (form.value ?? {}) as Record<string, unknown>;

  return createElement(
    "div",
    { "data-suspension": item.suspensionId, style: { margin: "4px 0" } },
    createElement("p", { style: { margin: "0 0 8px 0", fontWeight: 500 } }, item.message),
    ...form.fields.map((field) => renderSchemaField(field, value, form.setField, form.errors[field.key])),
    renderErrorLine(form.error),
    renderActions(form)
  );
}
