import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

export const HandoverBriefInput = Schema.Struct({ threadId: ThreadId });

export const HandoverBrief = Schema.Struct({
  /** Built from stored thread data, for the user to edit before sending. */
  text: Schema.String,
  /** A turn is running, so the hand over must wait for it or stop it. */
  running: Schema.Boolean,
});
export type HandoverBrief = typeof HandoverBrief.Type;

export const HandoverSendInput = Schema.Struct({
  threadId: ThreadId,
  /** The account and model that continue the thread. */
  modelSelection: ModelSelection,
  brief: TrimmedNonEmptyString,
  /** Stop the running turn first instead of queueing behind it. */
  stopCurrent: Schema.Boolean,
});
export type HandoverSendInput = typeof HandoverSendInput.Type;

export class HandoverError extends Schema.TaggedError<HandoverError>()("HandoverError", {
  reason: Schema.Literals(["thread_unavailable", "stop_failed", "send_failed"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "thread_unavailable":
        return "This thread could not be read.";
      case "stop_failed":
        return "The running turn could not be stopped, so nothing was handed over.";
      case "send_failed":
        return "The brief could not be sent to the new account.";
    }
  }
}
