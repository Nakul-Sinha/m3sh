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
