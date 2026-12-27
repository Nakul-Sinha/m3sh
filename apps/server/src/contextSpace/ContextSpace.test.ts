import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { estimateTextTokens } from "@t3tools/provider-core/server/handoffBudget";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as ContextSpace from "./ContextSpace.ts";
import { contextChangeNote, contextSnapshot } from "./contextSnapshot.ts";

const user = { type: "user" } as const;
const agent = {
  type: "agent",
  threadId: ThreadId.make("thread-a"),
  providerInstanceId: ProviderInstanceId.make("codex"),
} as const;

const layer = ContextSpace.layer.pipe(
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(SecureRandom.layerWebCrypto),
  Layer.provideMerge(NodeServices.layer),
);

it.layer(layer)("ContextSpace", (it) => {
  it.effect("keeps projects apart and refuses stale or unauthorised writes", () =>
    Effect.gen(function* () {
      const space = yield* ContextSpace.ContextSpace;
      const projectId = ProjectId.make("project-a");
      const decision = yield* space.create({
        projectId,
        kind: "decision",
        title: "Use SQLite",
        body: "One file, no server.",
        author: agent,
      });
      const edit = {
        projectId,
        id: decision.id,
        expectedRevision: decision.revision,
        body: "One file.",
        author: agent,
      };
      const updated = yield* space.update(edit);
      assert.equal(updated.revision, 2);
      assert.isAbove(updated.sequence, decision.sequence);
      assert.equal((yield* Effect.flip(space.update(edit))).reason, "stale_revision");
      assert.equal(
        (yield* Effect.flip(space.get(ProjectId.make("project-b"), decision.id))).reason,
        "not_found",
      );
      assert.equal(
        (yield* Effect.flip(
          space.create({ projectId, kind: "goal", title: "Goal", body: "x", author: agent }),
        )).reason,
        "goal_needs_user",
      );
      assert.equal(
        (yield* Effect.flip(
          space.update({ ...edit, expectedRevision: 2, body: "é".repeat(9_000) }),
        )).reason,
        "body_too_large",
      );
      assert.deepEqual(yield* space.list(ProjectId.make("project-b")), []);
    }),
  );

  it.effect("renders a bounded snapshot and only other threads' changes", () =>
    Effect.gen(function* () {
      const space = yield* ContextSpace.ContextSpace;
      const projectId = ProjectId.make("project-c");
      assert.isNull(contextSnapshot(yield* space.list(projectId)));
      for (let index = 0; index < 30; index++) {
        yield* space.create({
          projectId,
          kind: "finding",
          title: `Finding ${index}`,
          body: "detail ".repeat(200),
          author: agent,
        });
      }
      const goal = yield* space.create({
        projectId,
        kind: "goal",
        title: "Ship it",
        body: "Accounts share context.",
        author: user,
      });
      const entries = yield* space.list(projectId);
      const snapshot = contextSnapshot(entries)!;
      assert.isAtMost(estimateTextTokens(snapshot), 4_000);
      assert.include(snapshot, "Accounts share context.");
      assert.include(snapshot, "Also recorded:");

      const since = goal.sequence - 1;
      const note = contextChangeNote(entries, { sinceSequence: since, threadId: "thread-a" })!;
      assert.include(note, "Ship it");
      assert.notInclude(note, "Finding");
      assert.isNull(
        contextChangeNote(entries, { sinceSequence: goal.sequence, threadId: "thread-b" }),
      );
    }),
  );

  it.effect("tells a session once, then only what others changed", () =>
    Effect.gen(function* () {
      const space = yield* ContextSpace.ContextSpace;
      const projectId = ProjectId.make("project-d");
      const tell = (nativeThreadId: string) =>
        space.briefing({
          projectId,
          threadId: "thread-b",
          providerThreadId: "provider-b",
          nativeThreadId,
        });
      yield* space.create({
        projectId,
        kind: "plan",
        title: "Plan",
        body: "Step one",
        author: user,
      });
      const first = yield* tell("native-1");
      assert.include(first.text, "Step one");
      yield* first.delivered;
      assert.equal((yield* tell("native-1")).text, "");

      yield* space.create({
        projectId,
        kind: "decision",
        title: "Use SQLite",
        body: "No server.",
        author: agent,
      });
      const change = yield* tell("native-1");
      assert.include(change.text, "Use SQLite");
      assert.notInclude(change.text, "Step one");
      // A replaced native session starts over.
      assert.include((yield* tell("native-2")).text, "Step one");
    }),
  );
});
