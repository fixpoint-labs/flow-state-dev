// FIX-1989, FIX-2238.
/**
 * The pinned names of worker messages. A leaf module with
 * no imports, so the browser entry, the tool and the entry share one spelling.
 */

/** The internal entry a worker message arrives on. **Pinned**: the goal check reads deliveries by it. */
export const MESSAGE_RECEIVED_ENTRY = "onMessageReceived";

// FIX-3299.
/** The tool a worker's model tells another worker something with: news, wanting no reply. **Pinned**: an app draws its calls by name. */
export const TELL_TOOL = "tell";

// FIX-3311.
/** The roster flow's internal entry a workgroup's open runs on (`./workgroup`). */
export const OPEN_WORKGROUP_ENTRY = "openWorkgroup";

// FIX-3300.
/** The tool a worker's model puts a question to another worker with, and waits for the answer. **Pinned**: an app draws its calls by name. */
export const SESSION_QUESTION_TOOL = "askSession";

// FIX-2271.
/**
 * The mark on the mixin that offers {@link TELL_TOOL}, read by
 * the hire. A registered symbol, so two installed copies of this
 * package read each other's mark.
 */
export const SENDS_MESSAGES_MARK = Symbol.for("@flow-state-dev/workforce/sends-messages");

/** The client-only data record a received message is drawn from. **Pinned**: an app's renderer is keyed by it. */
export const RECEIVED_MESSAGE_DATA_TYPE = "workforce:received";

// FIX-2848 D1.
/** The client-only data record a message a worker sent (`tell`) is drawn from, refused ones too. **Pinned**: an app's renderer is keyed by it. */
export const SENT_MESSAGE_DATA_TYPE = "workforce:sent";

/** The client-only data record a task a conversation filed is drawn from. **Pinned**: an app's renderer is keyed by it. */
export const FILED_TASK_DATA_TYPE = "workforce:task";

/** The client-only data record a task's ending is drawn from, under the worker that ran it. **Pinned**: an app's renderer is keyed by it. */
export const TASK_RESULT_DATA_TYPE = "workforce:result";

// FIX-2240.
/** Server-written session state: the messages a session sent that haven't landed or ended yet, with the request that sent each. */
export const WORKER_MESSAGES_OWED_STATE = "workerMessagesOwed";

