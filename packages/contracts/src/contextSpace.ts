import * as Schema from "effect/Schema";

import {
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

/** UTF-8 bytes one entry's body may hold. */
export const CONTEXT_SPACE_BODY_MAX_BYTES = 16_384;

export const ContextSpaceEntryKind = Schema.Literals([
  "goal",
  "plan",
  "decision",
  "finding",
  "brief",
  "result",
]);
export type ContextSpaceEntryKind = typeof ContextSpaceEntryKind.Type;

export const ContextSpaceEntryId = TrimmedNonEmptyString.pipe(Schema.brand("ContextSpaceEntryId"));
export type ContextSpaceEntryId = typeof ContextSpaceEntryId.Type;

export const ContextSpaceAuthor = Schema.Union([
  Schema.Struct({ type: Schema.Literal("user") }),
  Schema.Struct({
    type: Schema.Literal("agent"),
    threadId: ThreadId,
    providerInstanceId: ProviderInstanceId,
  }),
]);
export type ContextSpaceAuthor = typeof ContextSpaceAuthor.Type;

export const ContextSpaceEntry = Schema.Struct({
  id: ContextSpaceEntryId,
  projectId: ProjectId,
  kind: ContextSpaceEntryKind,
  title: TrimmedNonEmptyString,
  body: Schema.String,
  /** Rises with every change to this entry; writers name the one they read. */
  revision: PositiveInt,
  /** Orders changes across a project. */
  sequence: NonNegativeInt,
  removed: Schema.Boolean,
  /** Who made the latest change. */
  author: ContextSpaceAuthor,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type ContextSpaceEntry = typeof ContextSpaceEntry.Type;

export class ContextSpaceError extends Schema.TaggedError<ContextSpaceError>()(
  "ContextSpaceError",
  {
    reason: Schema.Literals([
      "not_found",
      "stale_revision",
      "body_too_large",
      "goal_needs_user",
      "incomplete",
      "storage",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not_found":
        return "No such context space entry in this project.";
      case "stale_revision":
        return "The entry changed since you read it. Read it again before writing.";
      case "body_too_large":
        return `An entry body holds at most ${CONTEXT_SPACE_BODY_MAX_BYTES} bytes.`;
      case "goal_needs_user":
        return "Only the user can write the goal.";
      case "incomplete":
        return "A new entry needs a kind, title and body; a change needs the revision it read.";
      case "storage":
        return "The context space could not be read or written.";
    }
  }
}

export const ContextSpaceSubscribeInput = Schema.Struct({ projectId: ProjectId });

export const ContextSpaceSnapshot = Schema.Struct({
  /** Includes removed entries, so they can be restored. */
  entries: Schema.Array(ContextSpaceEntry),
});
export type ContextSpaceSnapshot = typeof ContextSpaceSnapshot.Type;

/** A write by the user: a new entry without `id`, else a change to the named revision. */
export const ContextSpaceWriteInput = Schema.Struct({
  projectId: ProjectId,
  id: Schema.optionalKey(ContextSpaceEntryId),
  expectedRevision: Schema.optionalKey(PositiveInt),
  kind: Schema.optionalKey(ContextSpaceEntryKind),
  title: Schema.optionalKey(TrimmedNonEmptyString),
  body: Schema.optionalKey(Schema.String),
  removed: Schema.optionalKey(Schema.Boolean),
});
export type ContextSpaceWriteInput = typeof ContextSpaceWriteInput.Type;
