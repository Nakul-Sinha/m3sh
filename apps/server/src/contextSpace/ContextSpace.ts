// The per-project notes every agent and account reads: goal, plan, decisions and results.
import {
  CONTEXT_SPACE_BODY_MAX_BYTES,
  type ContextSpaceAuthor,
  ContextSpaceEntry,
  ContextSpaceEntryId,
  ContextSpaceEntryKind,
  ContextSpaceError,
  type ContextSpaceWriteInput,
  type ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { contextChangeNote, contextSnapshot } from "./contextSnapshot.ts";

export class ContextSpace extends Context.Service<
  ContextSpace,
  {
    /** Entries in the order they last changed, newest last. */
    readonly list: (
      projectId: ProjectId,
    ) => Effect.Effect<ReadonlyArray<ContextSpaceEntry>, ContextSpaceError>;
    /** The project's entries now, and again after every change. */
    readonly watch: (
      projectId: ProjectId,
    ) => Stream.Stream<ReadonlyArray<ContextSpaceEntry>, ContextSpaceError>;
    readonly write: (
      input: ContextSpaceWriteInput,
      author: ContextSpaceAuthor,
    ) => Effect.Effect<ContextSpaceEntry, ContextSpaceError>;
    /** What one provider session should be told with its next prompt. */
    readonly briefing: (input: {
      readonly projectId: ProjectId;
      readonly threadId: string;
      readonly providerThreadId: string;
      readonly nativeThreadId: string | null;
    }) => Effect.Effect<ContextBriefing, ContextSpaceError>;
    readonly get: (
      projectId: ProjectId,
      id: ContextSpaceEntryId,
    ) => Effect.Effect<ContextSpaceEntry, ContextSpaceError>;
    readonly create: (input: {
      readonly projectId: ProjectId;
      readonly kind: ContextSpaceEntryKind;
      readonly title: string;
      readonly body: string;
      readonly author: ContextSpaceAuthor;
    }) => Effect.Effect<ContextSpaceEntry, ContextSpaceError>;
    /** Changes the named revision only. `removed` removes or restores the entry. */
    readonly update: (input: {
      readonly projectId: ProjectId;
      readonly id: ContextSpaceEntryId;
      readonly expectedRevision: number;
      readonly title?: string | undefined;
      readonly body?: string | undefined;
      readonly removed?: boolean | undefined;
      readonly author: ContextSpaceAuthor;
    }) => Effect.Effect<ContextSpaceEntry, ContextSpaceError>;
  }
>()("t3/contextSpace/ContextSpace") {}

export interface ContextBriefing {
  /** Empty when the session has nothing new to hear. */
  readonly text: string;
  /** Call once the provider accepted the prompt that carried `text`. */
  readonly delivered: Effect.Effect<void, ContextSpaceError>;
}

const EntryRow = Schema.Struct({
  ...ContextSpaceEntry.fields,
  removed: Schema.BooleanFromBit,
  author: Schema.fromJsonString(ContextSpaceEntry.fields.author),
});
const encodeAuthor = Schema.encodeSync(Schema.fromJsonString(ContextSpaceEntry.fields.author));
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(EntryRow));

const storage = (cause: unknown) => new ContextSpaceError({ reason: "storage", cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<ProjectId>();

  const columns = sql.literal(`
    id, project_id AS "projectId", kind, title, body, revision, sequence, removed,
    author_json AS "author", created_at AS "createdAt", updated_at AS "updatedAt"
  `);
  const decode = (rows: ReadonlyArray<unknown>) => decodeRows(rows).pipe(Effect.mapError(storage));
  const nextSequence = (projectId: ProjectId) => sql`(
    SELECT COALESCE(MAX(sequence), 0) + 1 FROM context_space_entries WHERE project_id = ${projectId}
  )`;

  const checkWrite = Effect.fn("ContextSpace.checkWrite")(function* (
    kind: ContextSpaceEntryKind,
    body: string | undefined,
    author: ContextSpaceAuthor,
  ) {
    if (kind === "goal" && author.type !== "user") {
      return yield* new ContextSpaceError({ reason: "goal_needs_user" });
    }
    if (body !== undefined && Buffer.byteLength(body) > CONTEXT_SPACE_BODY_MAX_BYTES) {
      return yield* new ContextSpaceError({ reason: "body_too_large" });
    }
  });

  const list = Effect.fn("ContextSpace.list")(function* (projectId: ProjectId) {
    const rows = yield* sql`
      SELECT ${columns} FROM context_space_entries
      WHERE project_id = ${projectId}
      ORDER BY sequence
    `.pipe(Effect.mapError(storage));
    return yield* decode(rows);
  });

  const get = Effect.fn("ContextSpace.get")(function* (
    projectId: ProjectId,
    id: ContextSpaceEntryId,
  ) {
    const rows = yield* sql`
      SELECT ${columns} FROM context_space_entries
      WHERE project_id = ${projectId} AND id = ${id}
    `.pipe(Effect.mapError(storage));
    const [entry] = yield* decode(rows);
    return entry ?? (yield* new ContextSpaceError({ reason: "not_found" }));
  });

  const create: ContextSpace["Service"]["create"] = Effect.fn("ContextSpace.create")(
    function* (input) {
      yield* checkWrite(input.kind, input.body, input.author);
      const id = ContextSpaceEntryId.make(yield* random.uuidV4().pipe(Effect.mapError(storage)));
      const now = DateTime.formatIso(yield* DateTime.now);
      const rows = yield* sql`
        INSERT INTO context_space_entries (
          id, project_id, kind, title, body, revision, sequence, removed,
          author_json, created_at, updated_at
        )
        VALUES (
          ${id}, ${input.projectId}, ${input.kind}, ${input.title}, ${input.body}, 1,
          ${nextSequence(input.projectId)}, 0, ${encodeAuthor(input.author)}, ${now}, ${now}
        )
        RETURNING ${columns}
      `.pipe(Effect.mapError(storage));
      const entry = (yield* decode(rows))[0]!;
      yield* PubSub.publish(changes, input.projectId);
      return entry;
    },
  );

  const update: ContextSpace["Service"]["update"] = Effect.fn("ContextSpace.update")(
    function* (input) {
      const current = yield* get(input.projectId, input.id);
      yield* checkWrite(current.kind, input.body, input.author);
      const now = DateTime.formatIso(yield* DateTime.now);
      const removed = input.removed ?? current.removed;
      const rows = yield* sql`
        UPDATE context_space_entries SET
          title = ${input.title ?? current.title},
          body = ${input.body ?? current.body},
          removed = ${removed ? 1 : 0},
          revision = revision + 1,
          sequence = ${nextSequence(input.projectId)},
          author_json = ${encodeAuthor(input.author)},
          updated_at = ${now}
        WHERE project_id = ${input.projectId}
          AND id = ${input.id}
          AND revision = ${input.expectedRevision}
        RETURNING ${columns}
      `.pipe(Effect.mapError(storage));
      const [entry] = yield* decode(rows);
      if (entry === undefined) {
        return yield* new ContextSpaceError({ reason: "stale_revision" });
      }
      yield* PubSub.publish(changes, input.projectId);
      return entry;
    },
  );

  const briefing: ContextSpace["Service"]["briefing"] = Effect.fn("ContextSpace.briefing")(
    function* (input) {
      const [seen] = yield* sql<{ nativeThreadId: string | null; sequence: number }>`
        SELECT native_thread_id AS "nativeThreadId", sequence FROM context_space_deliveries
        WHERE provider_thread_id = ${input.providerThreadId}
      `.pipe(Effect.mapError(storage));
      const entries = yield* list(input.projectId);
      // A replaced native session remembers nothing, so it gets the whole snapshot again.
      const sameSession =
        seen !== undefined &&
        (seen.nativeThreadId === null || seen.nativeThreadId === input.nativeThreadId);
      const text = sameSession
        ? contextChangeNote(entries, { sinceSequence: seen.sequence, threadId: input.threadId })
        : contextSnapshot(entries);
      const sequence = entries.at(-1)?.sequence ?? 0;
      return {
        text: text ?? "",
        delivered: sql`
          INSERT INTO context_space_deliveries (provider_thread_id, native_thread_id, sequence)
          VALUES (${input.providerThreadId}, ${input.nativeThreadId}, ${sequence})
          ON CONFLICT (provider_thread_id) DO UPDATE SET
            native_thread_id = excluded.native_thread_id,
            sequence = excluded.sequence
        `.pipe(Effect.asVoid, Effect.mapError(storage)),
      };
    },
  );

  const write: ContextSpace["Service"]["write"] = Effect.fn("ContextSpace.write")(
    function* (input, author) {
      const { projectId, id, expectedRevision, kind, title, body, removed } = input;
      if (id === undefined) {
        if (kind === undefined || title === undefined || body === undefined) {
          return yield* new ContextSpaceError({ reason: "incomplete" });
        }
        return yield* create({ projectId, kind, title, body, author });
      }
      if (expectedRevision === undefined) {
        return yield* new ContextSpaceError({ reason: "incomplete" });
      }
      return yield* update({ projectId, id, expectedRevision, title, body, removed, author });
    },
  );

  // Subscribe before the first read, so no change falls between them.
  const watch: ContextSpace["Service"]["watch"] = (projectId) =>
    Stream.unwrap(
      Effect.map(PubSub.subscribe(changes), (subscription) =>
        Stream.concat(
          Stream.make(projectId),
          Stream.fromSubscription(subscription).pipe(Stream.filter((id) => id === projectId)),
        ).pipe(Stream.mapEffect(() => list(projectId))),
      ),
    );

  return ContextSpace.of({ list, watch, write, briefing, get, create, update });
});

export const layer = Layer.effect(ContextSpace, make);
