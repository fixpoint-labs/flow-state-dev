/**
 * Contextual detail sidebar for the selected item.
 *
 * Layout adapts per item type:
 * - Messages: content breakdown, role, token hint.
 * - Block outputs: full I/O JSON, model usage, tool call metadata, provenance.
 * - State/resource changes: scope, operation, delta.
 * - Containers: child info, block kind.
 *
 * Provenance is always available in a collapsible section.
 */
import { useState } from "react";
import { Copy, ChevronDown, ChevronRight } from "lucide-react";
import type { BlockTraceItem, OutputItem, ResourceLoadRecord } from "@flow-state-dev/core/items";

// Generator config + connected-input view used by DebugPayloadSection.
// Sourced directly from `block_trace.generator` and `block_trace.input.connected`.
type BlockDebugPayload = {
  model?: string;
  prompt?: string;
  tools?: string[];
  user?: unknown[];
  history?: unknown[];
  connectedInput?: unknown;
  modelOutput?: string;
  // Raw `.md` template source when the prompt was authored via a PromptFile.
  // Lets the inspector show the source alongside the rendered prompt.
  templateSource?: string;
};
import type { DevtoolItem } from "../../lib/item-types";
import { Button } from "../ui/button";
import { useSelection } from "../../context/selection-context";
import { StatusBadge } from "../shared/status-badge";
import { JsonViewer } from "../shared/json-viewer";
import { BlockValueView, OmittedValueView, ToolOutputView } from "../shared/block-value-view";
import { EmptyState } from "../shared/empty-state";
import { SequencerStateSection } from "./sequencer-state-panel";
import { safeParseJson } from "../../lib/utils";
import type { TraceNode } from "../../lib/trace-tree";

type ItemDetailProps = {
  /**
   * The active tab opens a selected block's or item's detail under its own
   * row (the Trace tab), so the rail leaves the selection to it.
   */
  detailInline?: boolean;
};

export function ItemDetail({ detailInline = false }: ItemDetailProps = {}) {
  const { selection, selectedItem, selectedStateSnapshots, selectedBlockNode } = useSelection();

  if (selection === null) {
    return (
      <EmptyState message="Select a block or item to inspect." className="h-full" />
    );
  }

  if (selection.kind === "block") {
    if (detailInline || !selectedBlockNode) return null;
    return <BlockNodeDetail node={selectedBlockNode} />;
  }

  if (detailInline) return null;

  if (selectedItem) {
    return <ItemDetailContent item={selectedItem} stateSnapshots={selectedStateSnapshots} />;
  }

  return null;
}

/**
 * Block-level detail. Composes every observability surface attached to a
 * block into one panel so users don't hunt through sibling rows for debug
 * payload / state timeline / final output. The Trace tab renders it under the
 * block's row; the rail renders it for a block selected from another tab.
 */
export function BlockNodeDetail({ node }: { node: TraceNode }) {
  const traceItem = node.traceItem as BlockTraceItem | undefined;
  const generator = traceItem?.generator;
  const connectedInput = traceItem?.input?.connected;
  const debugPayload: BlockDebugPayload | undefined =
    generator !== undefined || connectedInput !== undefined
      ? {
          ...(generator ?? {}),
          ...(connectedInput !== undefined ? { connectedInput } : {}),
        }
      : undefined;

  const handleCopy = () => {
    const payload = {
      block: {
        name: node.blockName,
        kind: node.blockKind,
        instanceId: node.blockInstanceId,
        status: node.blockStatus,
        durationMs: node.blockDuration,
      },
      debug: debugPayload,
      stateSnapshots: node.stateSnapshots,
      output: traceItem?.output,
      error: traceItem?.error,
    };
    void navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
  };

  const prompt = debugPayload?.prompt;

  return (
    <div className="space-y-3 text-xs">
      <div className="border border-fs-ink/30 bg-fs-card">
        <div className="flex items-center justify-between gap-2 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="font-fs-mono text-[10px] font-medium uppercase tracking-[.14em] text-fs-ink3">Block</span>
            <span className="border border-fs-ink/45 px-1 font-fs-mono text-[9.5px] uppercase tracking-[.08em] text-fs-ink3">
              {node.blockKind ?? "?"}
            </span>
            <span className="truncate font-fs-mono text-[12.5px] font-medium text-fs-ink">{node.blockName}</span>
          </div>
          <Button variant="ghost" size="icon-xs" onClick={handleCopy} title="Copy block detail">
            <Copy className="h-3 w-3 text-fs-ink3" />
          </Button>
        </div>

        {node.blockStatus && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-fs-ink/14 px-3 py-1.5 font-fs-mono text-[10.5px] font-medium text-fs-ink3">
            <StatusBadge status={node.blockStatus} />
            {node.blockStartedAt !== undefined && (
              <span>start {new Date(node.blockStartedAt).toISOString().slice(11, 23)}</span>
            )}
            {node.blockDuration !== undefined && (
              <span>took {node.blockDuration}ms</span>
            )}
          </div>
        )}
      </div>

      {traceItem?.status === "failed" && traceItem.error && (
        <ErrorPanel error={traceItem.error} />
      )}

      {/* Tool call — surfaces the originating tool_call's arguments on the
          failed block's detail panel for tool-invoked blocks. */}
      {traceItem?.toolCall && (
        <CollapsibleSection title="Tool Call" defaultOpen>
          <MetadataRow label="Call ID" value={traceItem.toolCall.callId} mono />
          <MetadataRow label="Generator" value={traceItem.toolCall.generatorBlock} />
          <div className="mt-1">
            <span className="font-fs-mono text-[10px] uppercase tracking-[.12em] text-fs-ink4">Arguments</span>
            <JsonViewer data={safeParseJson(traceItem.toolCall.arguments)} className="mt-0.5" />
          </div>
        </CollapsibleSection>
      )}

      {/* Input — the value the block was invoked with. For tool-invoked
          blocks this is the same as `toolCall.arguments`; for normally-invoked
          blocks it is whatever the upstream produced. A step inside a
          sequencer records a ref to the previous step, which resolves here.
          Open for evaluators: the input is what the questions were asked of. */}
      {traceItem?.input?.source !== undefined &&
        !(traceItem.input.source.kind === "inline" && traceItem.input.source.value === undefined) && (
        <CollapsibleSection
          title="Input"
          defaultOpen={traceItem.status === "failed" || traceItem.evaluator !== undefined}
        >
          <BlockValueView value={traceItem.input.source} />
        </CollapsibleSection>
      )}

      {/* Prompt — the #1 thing you want to see for generators */}
      {prompt && (
        <CollapsibleSection title="Prompt" defaultOpen>
          <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap font-fs-mono text-[11px] leading-[1.55] text-fs-ink2">
            {prompt}
          </pre>
        </CollapsibleSection>
      )}

      {/* Template source — the .md file the rendered prompt came from, so you
          can see why it rendered the way it did. Only present for PromptFile
          generators. */}
      {debugPayload?.templateSource && (
        <CollapsibleSection title="Template Source" defaultOpen={false}>
          <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap font-fs-mono text-[11px] leading-[1.55] text-fs-ink2">
            {debugPayload.templateSource}
          </pre>
        </CollapsibleSection>
      )}

      {/* User message(s) for this turn — what the caller actually sent in */}
      {debugPayload?.user && debugPayload.user.length > 0 && (
        <CollapsibleSection
          title={`User Message${debugPayload.user.length > 1 ? `s (${debugPayload.user.length})` : ""}`}
          defaultOpen
        >
          <MessageList messages={debugPayload.user} />
        </CollapsibleSection>
      )}

      {/* Conversation history sent alongside the user message */}
      {debugPayload?.history && debugPayload.history.length > 0 && (
        <CollapsibleSection
          title={`History (${debugPayload.history.length})`}
          defaultOpen={false}
        >
          <MessageList messages={debugPayload.history} />
        </CollapsibleSection>
      )}

      {/* Resolved generator config */}
      {debugPayload && <DebugPayloadSection payload={debugPayload} />}

      {/* Evaluator — the model asked, the questions, and the answers */}
      {traceItem?.evaluator && (
        <CollapsibleSection title="Evaluator" defaultOpen>
          <MetadataRow label="Model" value={traceItem.evaluator.model} />
          {traceItem.model?.actual && <MetadataRow label="Answered by" value={traceItem.model.actual} />}
          <div className="mt-1">
            <span className="font-fs-mono text-[10px] uppercase tracking-[.12em] text-fs-ink4">Questions</span>
            <JsonViewer data={traceItem.evaluator.questions} className="mt-0.5" />
          </div>
          {traceItem.output?.kind === "inline" && traceItem.output.value !== undefined && (
            <div className="mt-1">
              <span className="font-fs-mono text-[10px] uppercase tracking-[.12em] text-fs-ink4">Answers</span>
              <JsonViewer
                data={(traceItem.output.value as { answers?: unknown }).answers}
                className="mt-0.5"
              />
            </div>
          )}
        </CollapsibleSection>
      )}

      {/* State snapshots timeline (sequencers) */}
      {node.stateSnapshots && node.stateSnapshots.length > 0 && (
        <SequencerStateSection snapshots={node.stateSnapshots} />
      )}

      {/* Output — open: the value is what a reader opens a block for. Large
          blobs scroll inside the detail's bounded height. */}
      {traceItem?.output !== undefined && (
        <CollapsibleSection title="Output" defaultOpen>
          <BlockValueView value={traceItem.output} />
        </CollapsibleSection>
      )}

      {/* Model usage for generators */}
      {traceItem?.modelUsage && (
        <CollapsibleSection title="Model Usage" defaultOpen={false}>
          <div className="space-y-1">
            {traceItem.modelUsage.model && <MetadataRow label="Model" value={traceItem.modelUsage.model} />}
            {traceItem.modelUsage.promptTokens !== undefined && <MetadataRow label="Input tokens" value={String(traceItem.modelUsage.promptTokens)} />}
            {traceItem.modelUsage.completionTokens !== undefined && <MetadataRow label="Output tokens" value={String(traceItem.modelUsage.completionTokens)} />}
            {traceItem.modelUsage.cacheReadTokens !== undefined && <MetadataRow label="Cache read" value={String(traceItem.modelUsage.cacheReadTokens)} />}
          </div>
        </CollapsibleSection>
      )}

      {/* Resource loads (FIX-701): what this block declared vs what actually
          loaded, with per-load source/timing/cache-hit. */}
      {(loadsForNode(node).length > 0 ||
        (traceItem?.declaredResources?.length ?? 0) > 0) && (
        <CollapsibleSection title="Resource Loads" defaultOpen={false}>
          <ResourceLoadsSection
            declared={traceItem?.declaredResources}
            loads={loadsForNode(node)}
          />
        </CollapsibleSection>
      )}

      {/* Request-level aggregate: hoists this block's subtree loads (the whole
          request when the entry block is selected) into total/slowest/hit-rate
          metrics, with flow-eager/action-eager request-init loads surfaced. */}
      {(() => {
        const subtree = collectSubtreeLoads(node);
        return subtree.length > 0 ? (
          <CollapsibleSection title="Resource Load Summary" defaultOpen={false}>
            <ResourceLoadsSummary loads={subtree} />
          </CollapsibleSection>
        ) : null;
      })()}

      {/* Identity */}
      <CollapsibleSection title="Identity" defaultOpen={false}>
        <div className="space-y-1">
          {node.blockInstanceId && <MetadataRow label="Instance" value={node.blockInstanceId} mono />}
          {node.blockKind && <MetadataRow label="Kind" value={node.blockKind} />}
          {node.blockStartedAt !== undefined && (
            <MetadataRow label="Started" value={new Date(node.blockStartedAt).toISOString().slice(11, 23)} mono />
          )}
          {node.blockCompletedAt !== undefined && (
            <MetadataRow label="Completed" value={new Date(node.blockCompletedAt).toISOString().slice(11, 23)} mono />
          )}
        </div>
      </CollapsibleSection>
    </div>
  );
}

/**
 * Renders an array of generator messages (user-slot or history) as compact
 * role-tagged bubbles. String content is shown inline; everything else falls
 * through to the JsonViewer so unusual shapes (multi-part content, tool
 * calls/results in history) stay inspectable without losing fidelity.
 */
function MessageList({ messages }: { messages: unknown[] }) {
  return (
    <div className="space-y-2">
      {messages.map((msg, i) => (
        <MessageRow key={i} message={msg} />
      ))}
    </div>
  );
}

function MessageRow({ message }: { message: unknown }) {
  const role = isObject(message) && typeof message.role === "string" ? message.role : null;
  const content = isObject(message) ? message.content : undefined;
  const badge = classifyMessageBadge(role, content);

  return (
    <div className="border border-fs-ink/20 bg-fs-card p-2">
      <div className="mb-1 flex items-center gap-2">
        <span className={`border px-1 font-fs-mono text-[9.5px] font-medium uppercase tracking-[.08em] ${badge.className}`}>
          {badge.label}
        </span>
      </div>
      {typeof content === "string" ? (
        <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap font-fs-mono text-[11px] leading-[1.55] text-fs-ink2">
          {content}
        </pre>
      ) : (
        <JsonViewer data={role ? content : message} />
      )}
    </div>
  );
}

/**
 * Pick the badge label/color from message shape. Pure tool-call payloads
 * (assistant role, content is only `tool-call` parts) read as "TOOL CALL"
 * rather than ASSISTANT — the role describes who emitted it on the wire,
 * but for debug viewing the payload kind is what the reader cares about.
 * Mixed assistant content (text + tool-call) keeps the ASSISTANT badge
 * since the prose is the user-visible part.
 */
function classifyMessageBadge(
  role: string | null,
  content: unknown
): { label: string; className: string } {
  const partTypes = collectContentPartTypes(content);
  if (partTypes && partTypes.size > 0) {
    if (partTypes.size === 1 && partTypes.has("tool-call")) {
      return { label: "tool call", className: TOOL_CALL_BADGE };
    }
    if (partTypes.size === 1 && partTypes.has("tool-result")) {
      return { label: "tool result", className: TOOL_RESULT_BADGE };
    }
  }
  return {
    label: role ?? "msg",
    className: role
      ? ROLE_BADGE_COLORS[role] ?? "border-fs-ink/45 text-fs-ink3"
      : "border-dashed border-fs-ink/45 text-fs-ink4",
  };
}

function collectContentPartTypes(content: unknown): Set<string> | null {
  if (!Array.isArray(content)) return null;
  const types = new Set<string>();
  for (const part of content) {
    if (isObject(part) && typeof part.type === "string") types.add(part.type);
  }
  return types;
}

// Roles and payload kinds are told apart by their mono label, not by hue:
// conversational turns take a solid hairline tag, tool traffic and the
// system prompt the dashed secondary one.
const TOOL_CALL_BADGE = "border-dashed border-fs-ink/45 text-fs-ink3";
const TOOL_RESULT_BADGE = "border-dashed border-fs-ink/45 text-fs-ink3";

const ROLE_BADGE_COLORS: Record<string, string> = {
  user: "border-fs-ink/45 text-fs-ink",
  assistant: "border-fs-ink/45 text-fs-ink2",
  system: "border-dashed border-fs-ink/45 text-fs-ink3",
  tool: TOOL_RESULT_BADGE,
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function DebugPayloadSection({ payload }: { payload: BlockDebugPayload }) {
  const hasConfig = payload.model || (payload.tools && payload.tools.length > 0);
  const hasConnected = payload.connectedInput !== undefined;
  const hasModelOutput = payload.modelOutput !== undefined;
  if (!hasConfig && !hasConnected && !hasModelOutput) return null;
  return (
    <>
      {hasConfig && (
        <CollapsibleSection title="Resolved Config" defaultOpen={false}>
          <div className="space-y-1">
            {payload.model && <MetadataRow label="Model" value={payload.model} mono />}
            {payload.tools && payload.tools.length > 0 && (
              <div>
                <span className="font-fs-mono text-[10px] uppercase tracking-[.12em] text-fs-ink4">Tools ({payload.tools.length})</span>
                <div className="mt-0.5 space-y-0.5">
                  {payload.tools.map((name) => (
                    <div key={name} className="font-fs-mono text-[11px] text-fs-ink2">{name}</div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </CollapsibleSection>
      )}
      {hasConnected && (
        <CollapsibleSection title="Connected Input" defaultOpen>
          <JsonViewer data={payload.connectedInput} />
        </CollapsibleSection>
      )}
      {hasModelOutput && (
        <CollapsibleSection title="Model-visible Output" defaultOpen>
          <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap border-l-2 border-fs-ink/30 pl-2 font-fs-mono text-[11px] leading-[1.55] text-fs-ink">
            {payload.modelOutput}
          </pre>
        </CollapsibleSection>
      )}
    </>
  );
}

/**
 * An item's detail: type-specific body, copy button, provenance. The Trace tab
 * renders it under the item's row; the rail renders it for an item selected
 * from another tab.
 */
export function ItemDetailContent({ item, stateSnapshots }: { item: DevtoolItem; stateSnapshots: import("../../lib/trace-tree").StateSnapshot[] | null }) {
  const handleCopy = () => {
    void navigator.clipboard.writeText(JSON.stringify(item, null, 2));
  };

  const isSequencerBlock =
    item.type === "block_trace" && item.blockKind === "sequencer";

  return (
    <div className="space-y-3 text-xs">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-fs-mono text-[10px] font-medium uppercase tracking-[.14em] text-fs-ink3">Detail</span>
          <TypePill type={item.type} />
        </div>
        <Button variant="ghost" size="icon-xs" onClick={handleCopy} title="Copy raw JSON">
          <Copy className="h-3 w-3 text-fs-ink3" />
        </Button>
      </div>

      {/* Type-specific content */}
      <ItemTypeDetail item={item} />

      {/* Sequencer state inspector — shown for sequencer blocks with state */}
      {isSequencerBlock && stateSnapshots && stateSnapshots.length > 0 && (
        <SequencerStateSection snapshots={stateSnapshots} />
      )}

      {/* Provenance (collapsible) */}
      <CollapsibleSection title="Provenance" defaultOpen={false}>
        <div className="space-y-1">
          <MetadataRow label="Block" value={item.provenance.blockName} />
          <MetadataRow label="Instance" value={item.provenance.blockInstanceId} mono />
          {item.provenance.parentBlockInstanceId && (
            <MetadataRow label="Parent" value={item.provenance.parentBlockInstanceId} mono />
          )}
          <MetadataRow label="Phase" value={item.provenance.phase} />
          {item.provenance.stepIndex !== undefined && (
            <MetadataRow label="Step" value={String(item.provenance.stepIndex)} />
          )}
          {item.provenance.attempt !== undefined && (
            <MetadataRow label="Attempt" value={String(item.provenance.attempt)} />
          )}
          <MetadataRow label="Item Index" value={String(item.itemIndex)} />
          <MetadataRow label="Status">
            <StatusBadge status={item.status} />
          </MetadataRow>
        </div>
      </CollapsibleSection>
    </div>
  );
}

function ItemTypeDetail({ item }: { item: DevtoolItem }) {
  switch (item.type) {
    case "message":
      return <MessageDetail item={item} />;
    case "block_trace":
      return <BlockOutputDetail item={item} />;
    case "error":
      return <ErrorDetail item={item} />;
    case "reasoning":
      return <ReasoningDetail item={item} />;
    case "data":
      return <DataDetail item={item} />;
    case "container":
      return <ContainerDetail item={item} />;
    case "state_change":
      return <StateChangeDetail item={item} />;
    case "resource_change":
      return <ResourceChangeDetail item={item} />;
    case "status":
      return <StatusDetail item={item} />;
    case "tool_output":
      return <BlockToolOutputDetail item={item} />;
    case "router_decision":
      return <RouterDecisionDetail item={item} />;
    case "source":
      return <SourceDetail item={item} />;
    case "state_snapshot":
      return <StateSnapshotDetail item={item} />;
    default:
      return <JsonViewer data={item} />;
  }
}

/* --- Per-type detail sections --- */

function MessageDetail({ item }: { item: DevtoolItem & { type: "message" } }) {
  return (
    <div className="space-y-2">
      <MetadataRow label="Role" value={item.role} />
      <CollapsibleSection title="Content" defaultOpen>
        {item.content.map((part, i) => (
          <div key={i} className="mb-1.5">
            <span className="font-fs-mono text-[10px] uppercase tracking-[.12em] text-fs-ink4">{part.type}</span>
            {"text" in part && (
              <p className="mt-0.5 whitespace-pre-wrap text-[13px] text-fs-ink2">{part.text}</p>
            )}
          </div>
        ))}
      </CollapsibleSection>
    </div>
  );
}

function BlockOutputDetail({ item }: { item: DevtoolItem & { type: "block_trace" } }) {
  return (
    <div className="space-y-2">
      <MetadataRow label="Block" value={item.blockName} mono />
      {item.status === "failed" && item.error && (
        <ErrorPanel error={item.error} />
      )}
      {item.toolCall && (
        <CollapsibleSection title="Tool Call" defaultOpen>
          <MetadataRow label="Call ID" value={item.toolCall.callId} mono />
          <MetadataRow label="Generator" value={item.toolCall.generatorBlock} />
          <div className="mt-1">
            <span className="font-fs-mono text-[10px] uppercase tracking-[.12em] text-fs-ink4">Arguments</span>
            <JsonViewer data={safeParseJson(item.toolCall.arguments)} className="mt-0.5" />
          </div>
        </CollapsibleSection>
      )}
      {item.output !== undefined && (
        <CollapsibleSection title="Output" defaultOpen>
          <BlockValueView value={item.output} />
        </CollapsibleSection>
      )}
      {item.modelUsage && (
        <CollapsibleSection title="Model Usage" defaultOpen>
          <div className="space-y-1">
            {item.modelUsage.model && <MetadataRow label="Model" value={item.modelUsage.model} />}
            {item.modelUsage.promptTokens !== undefined && <MetadataRow label="Input tokens" value={String(item.modelUsage.promptTokens)} />}
            {item.modelUsage.completionTokens !== undefined && <MetadataRow label="Output tokens" value={String(item.modelUsage.completionTokens)} />}
            {item.modelUsage.cacheReadTokens !== undefined && <MetadataRow label="Cache read" value={String(item.modelUsage.cacheReadTokens)} />}
          </div>
        </CollapsibleSection>
      )}
    </div>
  );
}

function ErrorDetail({ item }: { item: DevtoolItem & { type: "error" } }) {
  return <ErrorPanel error={{ message: item.message, code: item.code, details: item.details }} />;
}

function ReasoningDetail({ item }: { item: DevtoolItem & { type: "reasoning" } }) {
  const text = item.summary.map((c) => ("text" in c ? (c as { text: string }).text : "")).join("");
  return (
    <div>
      <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-fs-ink2">{text}</p>
    </div>
  );
}

function DataDetail({ item }: { item: DevtoolItem & { type: "data" } }) {
  return (
    <div className="space-y-2">
      <MetadataRow label="Data type" value={item.dataType} mono />
      {item.key !== undefined && <MetadataRow label="Key" value={item.key} mono />}
      {Object.keys(item.value).length > 0 && (
        <CollapsibleSection title="Value" defaultOpen>
          <JsonViewer data={item.value} />
        </CollapsibleSection>
      )}
    </div>
  );
}

function ContainerDetail({ item }: { item: DevtoolItem & { type: "container" } }) {
  return (
    <div className="space-y-1">
      <MetadataRow label="Block" value={item.blockName} mono />
      {item.label && <MetadataRow label="Label" value={item.label} />}
    </div>
  );
}

function StateChangeDetail({ item }: { item: DevtoolItem & { type: "state_change" } }) {
  return (
    <div className="space-y-2">
      <MetadataRow label="Scope" value={item.scope} />
      <MetadataRow label="Operation" value={item.operation} mono />
      {item.path && <MetadataRow label="Path" value={item.path} mono />}
      <MetadataRow label="Version" value={String(item.version)} />
      {item.delta !== undefined && (
        <CollapsibleSection title="Delta" defaultOpen>
          <JsonViewer data={item.delta} />
        </CollapsibleSection>
      )}
    </div>
  );
}

function ResourceChangeDetail({ item }: { item: DevtoolItem & { type: "resource_change" } }) {
  return (
    <div className="space-y-2">
      <MetadataRow label="Resource" value={item.resourcePath} mono />
      <MetadataRow label="Change" value={item.changeType} />
      <MetadataRow label="Scope" value={item.scope} />
      {item.delta !== undefined && (
        <CollapsibleSection title="Delta" defaultOpen>
          <JsonViewer data={item.delta} />
        </CollapsibleSection>
      )}
    </div>
  );
}

function StatusDetail({ item }: { item: DevtoolItem & { type: "status" } }) {
  return (
    <div className="space-y-1">
      <MetadataRow label="Message" value={item.message} />
      {item.detail !== undefined && (
        <CollapsibleSection title="Detail" defaultOpen>
          <JsonViewer data={item.detail} />
        </CollapsibleSection>
      )}
    </div>
  );
}

function BlockToolOutputDetail({ item }: { item: DevtoolItem & { type: "tool_output" } }) {
  const isFailed = item.status === "failed";
  return (
    <div className="space-y-2">
      <MetadataRow label="Block" value={item.blockName} mono />
      <MetadataRow label="Tool" value={item.toolCall.name} mono />
      <MetadataRow label="Call ID" value={item.toolCall.callId} mono />
      <MetadataRow label="Generator" value={item.toolCall.generatorBlock} />
      {isFailed && item.error && <ErrorPanel error={item.error} />}
      <CollapsibleSection title="Arguments" defaultOpen>
        <JsonViewer data={safeParseJson(item.toolCall.arguments)} />
      </CollapsibleSection>
      {!isFailed && item.outputOmitted !== undefined && (
        <CollapsibleSection title="Output" defaultOpen>
          <OmittedValueView value={item.outputOmitted} />
        </CollapsibleSection>
      )}
      {!isFailed && item.outputOmitted === undefined && item.output !== undefined && (
        <CollapsibleSection title="Output" defaultOpen>
          <ToolOutputView value={item.output} />
        </CollapsibleSection>
      )}
    </div>
  );
}

function RouterDecisionDetail({ item }: { item: DevtoolItem & { type: "router_decision" } }) {
  return (
    <div className="space-y-1">
      <MetadataRow label="Router" value={item.routerName} mono />
      <MetadataRow label="Selected Route" value={item.selectedRoute} />
    </div>
  );
}

function SourceDetail({ item }: { item: DevtoolItem & { type: "source" } }) {
  return (
    <div className="space-y-1">
      <MetadataRow label="Source ID" value={item.sourceId} mono />
      <MetadataRow label="URL">
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all text-right font-fs-mono text-[11px] text-fs-blue hover:text-fs-ink"
        >
          {item.url}
        </a>
      </MetadataRow>
      {item.title && <MetadataRow label="Title" value={item.title} />}
    </div>
  );
}

function StateSnapshotDetail({ item }: { item: DevtoolItem & { type: "state_snapshot" } }) {
  return (
    <div className="space-y-2">
      <MetadataRow label="Block" value={item.provenance.blockName} mono />
      <MetadataRow label="Step" value={item.stepName === "__initial__" ? "initial" : item.stepName} />
      <MetadataRow label="Step Index" value={item.stepIndex === -1 ? "initial" : String(item.stepIndex)} />
      <MetadataRow label="Version" value={String(item.version)} />
      <CollapsibleSection title="State" defaultOpen>
        <JsonViewer data={item.state} />
      </CollapsibleSection>
    </div>
  );
}

// FIX-573: BlockDebugDetail removed; block_trace.generator + input.connected
// surface in BlockNodeDetail instead.

/* --- Shared components --- */

function TypePill({ type }: { type: string }) {
  // The type is read from the mono label; only an error carries a state
  // colour. Structural/bookkeeping items take the dashed secondary tag.
  const colors: Record<string, string> = {
    error: "text-fs-red border-fs-red",
    container: "text-fs-ink3 border-dashed border-fs-ink/45",
    context: "text-fs-ink3 border-dashed border-fs-ink/45",
    status: "text-fs-ink3 border-dashed border-fs-ink/45",
  };
  return (
    <span className={`border px-1 font-fs-mono text-[9.5px] uppercase tracking-[.08em] ${colors[type] ?? "text-fs-ink2 border-fs-ink/45"}`}>
      {type}
    </span>
  );
}

function MetadataRow({ label, value, mono, children }: { label: string; value?: string; mono?: boolean; children?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <span className="shrink-0 text-fs-ink3">{label}</span>
      {children ?? (
        <span className={`break-all text-right text-fs-ink2 ${mono ? "font-fs-mono text-[11px]" : ""}`}>
          {value}
        </span>
      )}
    </div>
  );
}

// FIX-723.
/** Serialized error node as produced by core's `serializeError`. */
type SerializedErrorNode = {
  name: string;
  message: string;
  code?: string;
  cause?: SerializedErrorNode;
};

function isSerializedError(value: unknown): value is SerializedErrorNode {
  return (
    isObject(value) &&
    typeof value.name === "string" &&
    typeof value.message === "string"
  );
}

/**
 * Render a serialized `cause` chain as nested rows — each level shows the error
 * name, its message, and the system/undici `code` when present, so a buried
 * `ECONNRESET` is visible without expanding raw JSON.
 */
function CauseChain({ cause }: { cause: SerializedErrorNode }) {
  return (
    <div className="space-y-0.5">
      <div className="font-fs-mono text-[11px] text-fs-ink2">
        <span className="text-fs-red">{cause.name}</span>
        {cause.code && <span className="ml-1.5 text-fs-red">[{cause.code}]</span>}
        <span className="text-fs-ink3">: {cause.message}</span>
      </div>
      {cause.cause && (
        <div className="border-l border-fs-ink/20 pl-3">
          <CauseChain cause={cause.cause} />
        </div>
      )}
    </div>
  );
}

// FIX-723.
/**
 * Shared render for `{ message, code?, details? }` shaped errors used by the
 * block-trace, block-output, and tool-output detail panels. When `details` is
 * present it renders a JSON section; when `details.rawOutput` / `details.issues`
 * (the runtime-emitted shape from `OutputValidationError`) are present, they
 * each render as dedicated sections so a generator-validation failure shows
 * the raw model text and a typed Zod-issues list without traversing JSON.
 *
 * The fetch tool's well-known keys (`errorType`, `httpStatus`, `responseBody`,
 * and the serialized `cause` chain) likewise render as dedicated
 * sections so a failed fetch is diagnosable without reading raw JSON.
 */
function ErrorPanel({
  error,
}: {
  error: { message: string; code?: string; details?: Record<string, unknown> };
}) {
  const details = error.details;
  const rawOutput = typeof details?.rawOutput === "string" ? (details.rawOutput as string) : undefined;
  const issues = Array.isArray(details?.issues)
    ? (details.issues as Array<{ path?: Array<string | number>; message?: string }>)
    : undefined;
  const errorType = typeof details?.errorType === "string" ? (details.errorType as string) : undefined;
  const httpStatus = typeof details?.httpStatus === "number" ? (details.httpStatus as number) : undefined;
  const httpStatusText =
    typeof details?.httpStatusText === "string" ? (details.httpStatusText as string) : undefined;
  const responseBody =
    typeof details?.responseBody === "string" ? (details.responseBody as string) : undefined;
  const cause = isSerializedError(details?.cause) ? details.cause : undefined;
  // Strip the well-known keys that already have dedicated sections above so
  // the Details JSON catch-all doesn't duplicate them. `phase` is contextual to
  // validation failures and is shown via the issues list framing; omit it too.
  const WELL_KNOWN = new Set([
    "rawOutput",
    "issues",
    "phase",
    "errorType",
    "httpStatus",
    "httpStatusText",
    "responseBody",
    "cause",
  ]);
  const remainingDetails =
    details !== undefined
      ? Object.fromEntries(Object.entries(details).filter(([k]) => !WELL_KNOWN.has(k)))
      : undefined;
  return (
    <div className="space-y-2">
      <div className="border border-fs-red bg-fs-card px-3 py-2">
        <span className="font-fs-mono text-[10px] font-medium uppercase tracking-[.14em] text-fs-red">Error</span>
        <p className="mt-0.5 whitespace-pre-wrap font-fs-mono text-[11.5px] text-fs-ink">{error.message}</p>
        {(httpStatus !== undefined || errorType !== undefined) && (
          <div className="flex items-center gap-1.5 mt-1">
            {httpStatus !== undefined && (
              <span className="border border-fs-red px-1 font-fs-mono text-[9.5px] uppercase tracking-[.08em] text-fs-red">
                HTTP {httpStatus}{httpStatusText ? ` ${httpStatusText}` : ""}
              </span>
            )}
            {errorType !== undefined && errorType !== "http" && (
              <span className="border border-dashed border-fs-red px-1 font-fs-mono text-[9.5px] uppercase tracking-[.08em] text-fs-red">
                {errorType}
              </span>
            )}
          </div>
        )}
        {error.code && (
          <p className="mt-0.5 font-fs-mono text-[10.5px] text-fs-ink3">{error.code}</p>
        )}
      </div>
      {responseBody !== undefined && (
        <CollapsibleSection title="Response body" defaultOpen={true}>
          <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap font-fs-mono text-[11px] leading-[1.55] text-fs-ink2">
            {responseBody}
          </pre>
        </CollapsibleSection>
      )}
      {cause !== undefined && (
        <CollapsibleSection title="Cause" defaultOpen={true}>
          <CauseChain cause={cause} />
        </CollapsibleSection>
      )}
      {rawOutput !== undefined && (
        <CollapsibleSection title="Raw output" defaultOpen={true}>
          <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap font-fs-mono text-[11px] leading-[1.55] text-fs-ink2">
            {rawOutput}
          </pre>
        </CollapsibleSection>
      )}
      {issues !== undefined && issues.length > 0 && (
        <CollapsibleSection title="Validation issues" defaultOpen={true}>
          <ul className="space-y-0.5">
            {issues.map((issue, idx) => {
              const path = Array.isArray(issue.path) ? issue.path.join(".") : "";
              return (
                <li key={idx} className="font-fs-mono text-[11px] text-fs-ink2">
                  {path ? <span className="text-fs-red">{path}</span> : <span className="text-fs-ink4">(root)</span>}
                  {": "}
                  <span>{issue.message ?? "schema violation"}</span>
                </li>
              );
            })}
          </ul>
        </CollapsibleSection>
      )}
      {remainingDetails !== undefined && Object.keys(remainingDetails).length > 0 && (
        <CollapsibleSection title="Details" defaultOpen={true}>
          <JsonViewer data={remainingDetails} />
        </CollapsibleSection>
      )}
    </div>
  );
}

// --- Resource loads (FIX-701) -------------------------------------------

/** Resource-load records recorded on a node's `block_trace`, or empty. */
function loadsForNode(node: TraceNode): ResourceLoadRecord[] {
  const item = node.traceItem;
  return item?.type === "block_trace" ? item.resourceLoads ?? [] : [];
}

/** Gather resource-load records from a node and all its block descendants.
 *  Selecting the request's entry block therefore yields the request-wide set. */
function collectSubtreeLoads(node: TraceNode): ResourceLoadRecord[] {
  const out: ResourceLoadRecord[] = [...loadsForNode(node)];
  for (const child of node.children) {
    if (child.type === "block") out.push(...collectSubtreeLoads(child));
  }
  return out;
}

const SOURCE_LABEL: Record<ResourceLoadRecord["source"], string> = {
  "flow-eager": "Flow eager",
  "action-eager": "Action eager",
  "block-eager": "Block eager",
  lazy: "Lazy",
};

// Load sources are told apart by label; eager loads take the solid tag,
// lazy loads the dashed secondary one.
const SOURCE_BADGE: Record<ResourceLoadRecord["source"], string> = {
  "flow-eager": "border-fs-ink/45 text-fs-ink2",
  "action-eager": "border-fs-ink/45 text-fs-ink2",
  "block-eager": "border-fs-ink/45 text-fs-ink2",
  lazy: "border-dashed border-fs-ink/45 text-fs-ink3",
};

/** One declared-vs-loaded view: the accessor keys the block declared, then a
 *  row per load (source, accessor, cache-hit/fetch, wall time, ×count). */
function ResourceLoadsSection({
  declared,
  loads,
}: {
  declared?: string[];
  loads: ResourceLoadRecord[];
}) {
  return (
    <div className="space-y-2">
      {declared !== undefined && declared.length > 0 && (
        <div>
          <span className="font-fs-mono text-[10px] uppercase tracking-[.12em] text-fs-ink4">Declared</span>
          <div className="flex flex-wrap gap-1 mt-0.5">
            {declared.map((key) => (
              <span
                key={key}
                className="border border-fs-ink/30 px-1.5 py-0 font-fs-mono text-[11px] text-fs-ink2"
              >
                {key}
              </span>
            ))}
          </div>
        </div>
      )}
      {loads.length > 0 ? (
        <div>
          <span className="font-fs-mono text-[10px] uppercase tracking-[.12em] text-fs-ink4">Loaded</span>
          <div className="space-y-0.5 mt-0.5">
            {loads.map((load, i) => (
              <ResourceLoadRow key={i} load={load} />
            ))}
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-fs-ink4">No loads fired for this block.</p>
      )}
    </div>
  );
}

function ResourceLoadRow({ load }: { load: ResourceLoadRecord }) {
  return (
    <div className="flex items-center gap-1.5 font-fs-mono text-[11px]">
      <span
        className={`shrink-0 border px-1 py-0 text-[9.5px] uppercase tracking-[.08em] ${SOURCE_BADGE[load.source]}`}
      >
        {SOURCE_LABEL[load.source]}
      </span>
      <span className="flex-1 break-all text-fs-ink2">{load.storageKey}</span>
      {load.accessor && <span className="shrink-0 text-fs-ink4">.{load.accessor}()</span>}
      <span className={`shrink-0 ${load.cacheHit ? "text-fs-green" : "text-fs-ink2"}`}>
        {load.cacheHit ? "cache hit" : "fetch"}
      </span>
      {load.count > 1 && <span className="shrink-0 text-fs-ink4">×{load.count}</span>}
      {!load.cacheHit && (
        <span className="shrink-0 text-fs-ink4">{load.durationMs.toFixed(1)}ms</span>
      )}
    </div>
  );
}

/** Request-level aggregate: total loads, total store-fetch time, slowest fetch,
 *  cache-hit rate. Counts respect each record's collapsed `count`. */
function ResourceLoadsSummary({ loads }: { loads: ResourceLoadRecord[] }) {
  let totalAccesses = 0;
  let fetchCount = 0;
  let totalFetchMs = 0;
  let slowestMs = 0;
  let slowestKey = "";
  for (const load of loads) {
    totalAccesses += load.count;
    if (!load.cacheHit) {
      fetchCount += load.count;
      totalFetchMs += load.durationMs;
      if (load.durationMs > slowestMs) {
        slowestMs = load.durationMs;
        slowestKey = load.storageKey;
      }
    }
  }
  const hitRate =
    totalAccesses > 0 ? Math.round(((totalAccesses - fetchCount) / totalAccesses) * 100) : 0;
  return (
    <div className="space-y-1">
      <MetadataRow label="Total loads" value={String(totalAccesses)} />
      <MetadataRow label="Store fetches" value={String(fetchCount)} />
      <MetadataRow label="Total fetch time" value={`${totalFetchMs.toFixed(1)}ms`} />
      <MetadataRow label="Cache-hit rate" value={`${hitRate}%`} />
      {slowestKey !== "" && (
        <MetadataRow label="Slowest fetch" value={`${slowestKey} (${slowestMs.toFixed(1)}ms)`} mono />
      )}
    </div>
  );
}

function CollapsibleSection({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        className="flex w-full items-center gap-1.5 py-0.5 text-left text-fs-ink3 hover:text-fs-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fs-blue/40"
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
      >
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        <span className="font-fs-mono text-[10px] font-medium uppercase tracking-[.14em]">{title}</span>
      </button>
      {open && <div className="pl-4 mt-0.5">{children}</div>}
    </div>
  );
}

