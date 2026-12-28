import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type OrchestrationV2ThreadProjection,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ContextSpace from "../contextSpace/ContextSpace.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as AccountHandover from "./AccountHandover.ts";

const item = (value: object) => ({ item: value });
const projection = {
  thread: { projectId: "project-a", title: "Login bug", branch: "fix/login", worktreePath: null },
  runs: [{ status: "waiting" }],
  visibleTurnItems: [
    item({ type: "user_message", text: "Fix the login bug" }),
    item({ type: "file_change", fileName: "src/login.ts" }),
    item({ type: "command_execution", input: "vp test run login", exitCode: 1 }),
    item({ type: "user_message", text: "Also keep the session" }),
    item({ type: "assistant_message", text: "Half done: the token check is next." }),
  ],
} as unknown as OrchestrationV2ThreadProjection;

const calls: Array<string> = [];
const layer = AccountHandover.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadProjection: () => Effect.succeed(projection),
        interruptThread: () => Effect.sync(() => void calls.push("stop")) as never,
        sendToThread: (input) =>
          Effect.sync(
            () => void calls.push(`send ${input.mode} ${input.modelSelection?.instanceId}`),
          ) as never,
      }),
      Layer.mock(ContextSpace.ContextSpace)({
        create: () => Effect.sync(() => void calls.push("record")) as never,
      }),
      SecureRandom.layerWebCrypto,
    ),
  ),
  Layer.provideMerge(NodeServices.layer),
);

it.layer(layer)("AccountHandover", (it) => {
  it.effect("briefs from stored data, then stops and queues on the new account", () =>
    Effect.gen(function* () {
      const handover = yield* AccountHandover.AccountHandover;
      const threadId = ThreadId.make("thread-a");
      const brief = yield* handover.brief(threadId);
      assert.isTrue(brief.running);
      for (const fact of [
        "Fix the login bug",
        "Also keep the session",
        "the token check is next",
        "src/login.ts",
        "vp test run login (failed)",
        "fix/login",
      ]) {
        assert.include(brief.text, fact);
      }
      yield* handover.send({
        threadId,
        modelSelection: { instanceId: ProviderInstanceId.make("codex_2"), model: "gpt-6-astra" },
        brief: brief.text,
        stopCurrent: true,
      });
      assert.deepEqual(calls, ["stop", "send queue codex_2", "record"]);
    }),
  );
});
