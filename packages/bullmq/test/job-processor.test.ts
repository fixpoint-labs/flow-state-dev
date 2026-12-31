/**
 * Unit tests for the flow-job processor: terminal-publish semantics across
 * BullMQ retry attempts, and event-sequence resumption when a retry re-runs
 * an action under the same requestId.
 *
 * `runAction` is mocked — these tests pin the processor's mapping between
 * execution results and BullMQ retry/terminal behavior, not flow execution.
 * BullMQ semantics under test: inside a processor `job.attemptsMade` counts
 * *completed* attempts (incremented after moveToCompleted/moveToFailed), so
 * the final attempt is `attemptsMade + 1 >= opts.attempts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { UnrecoverableError } from "bullmq";
import type { Job } from "bullmq";

vi.mock("@flow-state-dev/engine", () => ({
  runAction: vi.fn(),
  defaultBodyUserIdPrincipalResolver: vi.fn()
}));
vi.mock("@flow-state-dev/engine/host", () => ({
  // The registry as the processor received it: these cases stub only the
  // store methods they read. What the wrap does is the engine's to test.
  withChangeBus: vi.fn((stores: unknown) => stores),
  installBuiltIns: vi.fn(),
  holdLeasePlace: vi.fn(() => ({ stop: vi.fn() })),
  planQueueWait: vi.fn(() => ({ kind: "wait", delayMs: 10 })),
  settleUnstartedRequest: vi.fn().mockResolvedValue(undefined),
  // Matched by NAME in the processor's catch (cross-realm safe), so the mock
  // only has to carry the same name the real class sets.
  OrgRequiredError: class OrgRequiredError extends Error {
    constructor(flowKind: string, seam = "this call") {
      super(`${seam} requires an organization for flow "${flowKind}".`);
      this.name = "OrgRequiredError";
    }
  },
  LegacySessionlessRequestError: class LegacySessionlessRequestError extends Error {
    readonly reason = "legacy-sessionless-request";
    constructor(seam: string) {
      super(`legacy-sessionless-request: ${seam} cannot run it again.`);
      this.name = "LegacySessionlessRequestError";
    }
  }
}));

import { holdLeasePlace, settleUnstartedRequest, withChangeBus } from "@flow-state-dev/engine/host";
import { runAction } from "@flow-state-dev/engine";
import { createFlowJobProcessor, type JobProcessorDeps } from "../src/job-processor";
import type { FlowJobData } from "../src/types";

const runActionMock = vi.mocked(runAction);
const holdMock = vi.mocked(holdLeasePlace);
const settleMock = vi.mocked(settleUnstartedRequest);

function makeBridge() {
  const publisher = {
    publishEvent: vi.fn().mockResolvedValue(undefined),
    publishTerminal: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined)
  };
  const bridge = {
    createPublisher: vi.fn(() => publisher),
    createSubscriber: vi.fn()
  };
  return { bridge, publisher };
}

function makeDeps(bridge?: unknown, overrides: Record<string, unknown> = {}): JobProcessorDeps {
  return {
    registry: { get: vi.fn(() => ({ kind: "chat", actions: {} })) },
    stores: { request: { getEvents: vi.fn().mockResolvedValue([]) } },
    runtimeConfig: {},
    bridge,
    ...overrides
  } as unknown as JobProcessorDeps;
}

function makeJob(overrides: Record<string, unknown> = {}): Job<FlowJobData> {
  return {
    id: "job_1",
    data: {
      flowKind: "chat",
      actionName: "send",
      input: {},
      userId: "u1",
      orgId: DEFAULT_ORG_ID,
      sessionId: "s_1",
      requestId: "req_1"
    },
    attemptsMade: 0,
    opts: { attempts: 3 },
    ...overrides
  } as unknown as Job<FlowJobData>;
}

beforeEach(() => {
  runActionMock.mockReset();
  settleMock.mockClear();
  holdMock.mockClear();
});

describe("createFlowJobProcessor — change notices", () => {
  it("runs the job on its registry as the bus wrap returns it, so the run's writes publish", async () => {
    const wrapped = { request: { getEvents: vi.fn().mockResolvedValue([]) }, bus: {} };
    vi.mocked(withChangeBus).mockReturnValueOnce(wrapped as never);
    runActionMock.mockResolvedValue({ output: "ok" } as never);
    const deps = makeDeps(makeBridge().bridge);

    await createFlowJobProcessor(deps)(makeJob());

    expect(withChangeBus).toHaveBeenCalledWith(deps.stores);
    expect(runActionMock.mock.calls[0]?.[0]).toMatchObject({ stores: wrapped });
  });
});

describe("createFlowJobProcessor — terminal publish semantics", () => {
  it("publishes the result terminal once on success", async () => {
    const { bridge, publisher } = makeBridge();
    runActionMock.mockResolvedValue({ output: "ok" } as never);

    const result = await createFlowJobProcessor(makeDeps(bridge))(makeJob());

    expect(result).toEqual({ output: "ok" });
    expect(publisher.publishTerminal).toHaveBeenCalledTimes(1);
    expect(publisher.publishTerminal).toHaveBeenCalledWith({ output: "ok" });
    expect(publisher.close).toHaveBeenCalledTimes(1);
  });

  it("skips terminal publish for a retryable error on a non-final attempt", async () => {
    const { bridge, publisher } = makeBridge();
    runActionMock.mockResolvedValue({
      error: { message: "boom", retryable: true }
    } as never);

    await expect(
      createFlowJobProcessor(makeDeps(bridge))(makeJob({ attemptsMade: 0 }))
    ).rejects.toThrow("boom");

    expect(publisher.publishTerminal).not.toHaveBeenCalled();
    expect(publisher.close).toHaveBeenCalledTimes(1);
  });

  it("publishes the error terminal on the final attempt of a retryable error", async () => {
    const { bridge, publisher } = makeBridge();
    runActionMock.mockResolvedValue({
      error: { message: "boom", retryable: true }
    } as never);

    await expect(
      createFlowJobProcessor(makeDeps(bridge))(makeJob({ attemptsMade: 2 }))
    ).rejects.toThrow("boom");

    expect(publisher.publishTerminal).toHaveBeenCalledTimes(1);
    expect(publisher.publishTerminal).toHaveBeenCalledWith({
      error: { message: "boom" }
    });
  });

  it("publishes the full result terminal for a non-retryable error on any attempt", async () => {
    const { bridge, publisher } = makeBridge();
    const result = { error: { message: "bad input", retryable: false } };
    runActionMock.mockResolvedValue(result as never);

    await expect(
      createFlowJobProcessor(makeDeps(bridge))(makeJob({ attemptsMade: 0 }))
    ).rejects.toThrow(UnrecoverableError);

    expect(publisher.publishTerminal).toHaveBeenCalledTimes(1);
    expect(publisher.publishTerminal).toHaveBeenCalledWith(result);
  });

  // A retry runs the turn from its start, so a tool that sent a mail or took a payment would do it again.
  it("fails outright, with the result's own terminal, once the run called a tool", async () => {
    const { bridge, publisher } = makeBridge();
    const result = { error: { message: "boom", retryable: true } };
    runActionMock.mockImplementation(async (options) => {
      options.onItem?.({ type: "tool_output" } as never, "added");
      return result as never;
    });

    await expect(
      createFlowJobProcessor(makeDeps(bridge))(makeJob({ attemptsMade: 0 }))
    ).rejects.toMatchObject({ name: "UnrecoverableError", message: "boom" });

    expect(publisher.publishTerminal).toHaveBeenCalledTimes(1);
    expect(publisher.publishTerminal).toHaveBeenCalledWith(result);
  });

  it("fails outright when runAction throws after the run called a tool", async () => {
    const { bridge, publisher } = makeBridge();
    runActionMock.mockImplementation(async (options) => {
      options.onItem?.({ type: "tool_output" } as never, "added");
      throw new Error("store went away");
    });

    await expect(
      createFlowJobProcessor(makeDeps(bridge))(makeJob({ attemptsMade: 0 }))
    ).rejects.toMatchObject({ name: "UnrecoverableError", message: "store went away" });

    expect(publisher.publishTerminal).toHaveBeenCalledTimes(1);
  });

  it("skips terminal publish when runAction throws on a non-final attempt", async () => {
    const { bridge, publisher } = makeBridge();
    runActionMock.mockRejectedValue(new Error("redis blip"));

    await expect(
      createFlowJobProcessor(makeDeps(bridge))(makeJob({ attemptsMade: 1 }))
    ).rejects.toThrow("redis blip");

    expect(publisher.publishTerminal).not.toHaveBeenCalled();
    expect(publisher.close).toHaveBeenCalledTimes(1);
  });

  it("publishes the error terminal when runAction throws on the final attempt", async () => {
    const { bridge, publisher } = makeBridge();
    runActionMock.mockRejectedValue(new Error("redis blip"));

    await expect(
      createFlowJobProcessor(makeDeps(bridge))(makeJob({ attemptsMade: 2 }))
    ).rejects.toThrow("redis blip");

    expect(publisher.publishTerminal).toHaveBeenCalledTimes(1);
    expect(publisher.publishTerminal).toHaveBeenCalledWith({
      error: { message: "redis blip" }
    });
  });

  it("throws UnrecoverableError for an unknown flow without creating a publisher", async () => {
    const { bridge } = makeBridge();
    const deps = makeDeps(bridge, {
      registry: { get: vi.fn(() => undefined) }
    });

    await expect(createFlowJobProcessor(deps)(makeJob())).rejects.toThrow(
      UnrecoverableError
    );
    expect(bridge.createPublisher).not.toHaveBeenCalled();
  });
});

describe("createFlowJobProcessor — event sequence resumption", () => {
  it("resumes numbering past the last persisted event on a retry attempt", async () => {
    const deps = makeDeps(undefined, {
      stores: {
        request: {
          getEvents: vi
            .fn()
            .mockResolvedValue([{ sequence_number: 3 }, { sequence_number: 7 }])
        }
      }
    });
    runActionMock.mockResolvedValue({ output: "ok" } as never);

    await createFlowJobProcessor(deps)(makeJob({ attemptsMade: 1 }));

    expect(
      (deps.stores as unknown as { request: { getEvents: ReturnType<typeof vi.fn> } })
        .request.getEvents
    ).toHaveBeenCalledWith("req_1");
    expect(runActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ startSequenceNumber: 7 })
    );
  });

  it("starts fresh numbering on the first attempt without reading the store", async () => {
    const deps = makeDeps();
    runActionMock.mockResolvedValue({ output: "ok" } as never);

    await createFlowJobProcessor(deps)(makeJob({ attemptsMade: 0 }));

    expect(
      (deps.stores as unknown as { request: { getEvents: ReturnType<typeof vi.fn> } })
        .request.getEvents
    ).not.toHaveBeenCalled();
    expect(runActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ startSequenceNumber: undefined })
    );
  });

  it("falls back to fresh numbering when the prior-events read fails", async () => {
    const deps = makeDeps(undefined, {
      stores: {
        request: { getEvents: vi.fn().mockRejectedValue(new Error("store down")) }
      }
    });
    runActionMock.mockResolvedValue({ output: "ok" } as never);

    await createFlowJobProcessor(deps)(makeJob({ attemptsMade: 2 }));

    expect(runActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ startSequenceNumber: undefined })
    );
  });
});

describe("createFlowJobProcessor — a job enqueued before organizations were required", () => {
  /**
   * The refusal is correct; where it happened was not. Thrown between the
   * publisher's creation and the `try`, it skipped every terminal path: no
   * error terminal, so a web-side subscriber waited forever; no `close()`, so
   * the publisher leaked; and not an `UnrecoverableError`, so BullMQ retried a
   * job that can never become valid until its attempts ran out.
   *
   * Nothing about such a job changes between attempts — a worker runs below
   * principal resolution and there is no organization to recover — so the only
   * correct outcome is one terminal, one close, and no retry.
   */
  it("fails it terminally instead of retrying it forever", async () => {
    const { bridge, publisher } = makeBridge();

    const job = makeJob({
      data: {
        flowKind: "chat",
        actionName: "send",
        input: {},
        userId: "u1",
        sessionId: "s_1",
        requestId: "req_1"
      }
    });

    await expect(createFlowJobProcessor(makeDeps(bridge))(job)).rejects.toThrow(
      UnrecoverableError
    );

    expect(runActionMock).not.toHaveBeenCalled();
    expect(publisher.publishTerminal).toHaveBeenCalledTimes(1);
    expect(publisher.close).toHaveBeenCalledTimes(1);
  });
});

describe("createFlowJobProcessor — a job enqueued before every request named its session", () => {
  // It never started, so it has no gates: the worker settles it by name and
  // fails the job as not retryable. It is never run in a session made up here,
  // which would be a second way to create one.
  it("settles it by name and fails it without retrying or running it", async () => {
    const { bridge, publisher } = makeBridge();
    const job = makeJob({
      data: { flowKind: "chat", actionName: "send", input: {}, userId: "u1", orgId: DEFAULT_ORG_ID, requestId: "req_1" }
    });

    await expect(createFlowJobProcessor(makeDeps(bridge))(job)).rejects.toThrow(UnrecoverableError);

    expect(runActionMock).not.toHaveBeenCalled();
    expect(settleMock).toHaveBeenCalledTimes(1);
    const [, requestId, ending] = settleMock.mock.calls[0]!;
    expect(requestId).toBe("req_1");
    expect(ending).toMatchObject({ status: "failed" });
    expect(((ending as { cause: Error }).cause).name).toBe("LegacySessionlessRequestError");
    expect(publisher.publishTerminal).toHaveBeenCalledTimes(1);
    expect(publisher.close).toHaveBeenCalledTimes(1);
  });

  it("settles it by name even when its flow is gone since it was queued", async () => {
    // An upgrade can rename or remove the flow a queued job names; the old
    // job is still settled by name, never left as an unsettled stub.
    const { bridge, publisher } = makeBridge();
    const job = makeJob({
      data: { flowKind: "renamed-away", actionName: "send", input: {}, userId: "u1", orgId: DEFAULT_ORG_ID, requestId: "req_1" }
    });
    const deps = makeDeps(bridge, { registry: { get: vi.fn(() => undefined) } });

    await expect(createFlowJobProcessor(deps)(job)).rejects.toThrow(UnrecoverableError);

    expect(runActionMock).not.toHaveBeenCalled();
    expect(settleMock).toHaveBeenCalledTimes(1);
    const [, requestId, ending] = settleMock.mock.calls[0]!;
    expect(requestId).toBe("req_1");
    expect(((ending as { cause: Error }).cause).name).toBe("LegacySessionlessRequestError");
    expect(publisher.publishTerminal).toHaveBeenCalledTimes(1);
  });
});

describe("createFlowJobProcessor — a job that holds a place on a concurrency key", () => {
  const place = { key: "session:s_1", ticket: "t_1" };
  const placeJob = (overrides: Record<string, unknown> = {}) =>
    makeJob({
      data: {
        flowKind: "chat",
        actionName: "send",
        input: {},
        userId: "u1",
        orgId: DEFAULT_ORG_ID,
        sessionId: "s_1",
        requestId: "req_1",
        leasePlace: place
      },
      updateData: vi.fn().mockResolvedValue(undefined),
      ...overrides
    });
  const backendThat = (overrides: Record<string, unknown> = {}) => ({
    take: vi.fn(),
    isMyTurn: vi.fn().mockResolvedValue(true),
    renew: vi.fn().mockResolvedValue(undefined),
    giveBack: vi.fn().mockResolvedValue(undefined),
    ...overrides
  });
  const stores = () => ({
    request: {
      getEvents: vi.fn().mockResolvedValue([]),
      isAbortRequested: vi.fn().mockResolvedValue(false)
    }
  });

  it("settles the request and gives its place back when the turn check fails on the final attempt", async () => {
    // Nothing else will end the request: no run started, so runAction never
    // wrote a terminal record, and BullMQ will not try the job again.
    const { bridge, publisher } = makeBridge();
    const backend = backendThat({ renew: vi.fn().mockRejectedValue(new Error("Connection is closed.")) });
    const processor = createFlowJobProcessor(makeDeps(bridge, { leaseBackend: backend, stores: stores() }));

    await expect(processor(placeJob({ attemptsMade: 2 }))).rejects.toThrow("Connection is closed.");

    expect(runActionMock).not.toHaveBeenCalled();
    expect(settleMock).toHaveBeenCalledWith(expect.anything(), "req_1", {
      status: "failed",
      cause: expect.objectContaining({ message: "Connection is closed." })
    });
    expect(publisher.publishTerminal).toHaveBeenCalledWith({ error: { message: "Connection is closed." } });
    expect(backend.giveBack).toHaveBeenCalledWith(place);
  });

  it("gives the place back when it refuses a job queued with no session", async () => {
    // A job queued before every request named its session could still hold a
    // place through a custom key. Refused, it never runs, so nothing else
    // would give the place back before its lease lapses.
    const { bridge } = makeBridge();
    const backend = backendThat();
    const processor = createFlowJobProcessor(makeDeps(bridge, { leaseBackend: backend, stores: stores() }));

    await expect(processor(placeJob({ data: { ...placeJob().data, sessionId: undefined } }))).rejects.toThrow(UnrecoverableError);

    expect(runActionMock).not.toHaveBeenCalled();
    expect(backend.giveBack).toHaveBeenCalledWith(place);
  });

  it("publishes a terminal for a turn cancelled while it waited, so its dispatcher stops waiting", async () => {
    // The run never starts, so no result terminal will follow. Without one
    // the dispatching process keeps its subscriber and the dispatch's
    // bookkeeping until something else ends them.
    const terminals: unknown[] = [];
    const bridge = {
      createPublisher: vi.fn(() => ({
        publishEvent: vi.fn().mockResolvedValue(undefined),
        publishTerminal: vi.fn(async (result: unknown) => void terminals.push(result)),
        close: vi.fn().mockResolvedValue(undefined)
      })),
      createSubscriber: vi.fn()
    };
    const cancelled = stores();
    cancelled.request.isAbortRequested.mockResolvedValue(true);
    const processor = createFlowJobProcessor(
      makeDeps(bridge, { leaseBackend: backendThat(), stores: cancelled })
    );

    await expect(processor(placeJob())).resolves.toBeUndefined();

    expect(runActionMock).not.toHaveBeenCalled();
    expect(terminals).toEqual([{ error: { message: expect.stringMatching(/cancelled/) } }]);
  });

  it("keeps the request open and the place held when the turn check fails with a retry to come", async () => {
    const { bridge, publisher } = makeBridge();
    const backend = backendThat({ renew: vi.fn().mockRejectedValue(new Error("Connection is closed.")) });
    const processor = createFlowJobProcessor(makeDeps(bridge, { leaseBackend: backend, stores: stores() }));

    await expect(processor(placeJob({ attemptsMade: 0 }))).rejects.toThrow("Connection is closed.");

    expect(settleMock).not.toHaveBeenCalled();
    expect(publisher.publishTerminal).not.toHaveBeenCalled();
    expect(backend.giveBack).not.toHaveBeenCalled();
  });

  it("does not fail a run that completed when its place is lost as it finishes", async () => {
    // The loss lands after the run's work is done: nothing is left to stop,
    // and reporting the completed work as interrupted would be the costly way
    // to be wrong.
    const { bridge, publisher } = makeBridge();
    let onLost!: (error: Error) => void;
    const stop = vi.fn();
    holdMock.mockImplementationOnce(((_b: unknown, _p: unknown, lost: (error: Error) => void) => {
      onLost = lost;
      return { stop };
    }) as never);
    runActionMock.mockImplementationOnce(async () => {
      onLost(new Error("lease lost"));
      return { output: "ok" } as never;
    });
    const processor = createFlowJobProcessor(
      makeDeps(bridge, { leaseBackend: backendThat(), stores: stores() })
    );

    const result = await processor(placeJob());

    expect(result).toEqual({ output: "ok" });
    expect(publisher.publishTerminal).toHaveBeenCalledWith({ output: "ok" });
    expect(stop).toHaveBeenCalled();
  });

  it("fails a run its lost place stopped, without a retry", async () => {
    const { bridge } = makeBridge();
    let onLost!: (error: Error) => void;
    holdMock.mockImplementationOnce(((_b: unknown, _p: unknown, lost: (error: Error) => void) => {
      onLost = lost;
      return { stop: vi.fn() };
    }) as never);
    runActionMock.mockImplementationOnce(async () => {
      onLost(new Error("lease lost"));
      return { output: undefined, error: { message: "interrupted" } } as never;
    });
    const processor = createFlowJobProcessor(
      makeDeps(bridge, { leaseBackend: backendThat(), stores: stores() })
    );

    await expect(processor(placeJob())).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
