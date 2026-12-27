// The per-project notes every agent and account reads: goal, plan, decisions and results.
import {
  CONTEXT_SPACE_BODY_MAX_BYTES,
  type ContextSpaceAuthor,
  ContextSpaceEntry,
  ContextSpaceEntryId,
  ContextSpaceEntryKind,
  type ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export class ContextSpaceError extends Schema.TaggedError<ContextSpaceError>()(
  "ContextSpaceError",
  {
    reason: Schema.Literals([
      "not_found",
      "stale_revision",
      "body_too_large",
      "goal_needs_user",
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
      case "storage":
        return "The context space could not be read or written.";
    }
  }
}

export class ContextSpace extends Context.Service<
  ContextSpace,
  {
    /** Entries in the order they last changed, newest last. */
    readonly list: (
      projectId: ProjectId,
    ) => Effect.Effect<ReadonlyArray<ContextSpaceEntry>, ContextSpaceError>;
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
      return (yield* decode(rows))[0]!;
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
      return entry ?? (yield* new ContextSpaceError({ reason: "stale_revision" }));
    },
  );

  return ContextSpace.of({ list, get, create, update });
});

export const layer = Layer.effect(ContextSpace, make);
