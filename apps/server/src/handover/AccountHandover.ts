// Moves a thread to another account: the same thread, a brief as the next message, and the
// existing provider switch carrying the history.
import {
  CommandId,
  CONTEXT_SPACE_BODY_MAX_BYTES,
  type HandoverBrief,
  HandoverError,
  type HandoverSendInput,
  MessageId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ContextSpace from "../contextSpace/ContextSpace.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { handoverBrief } from "./handoverBrief.ts";

export class AccountHandover extends Context.Service<
  AccountHandover,
  {
    readonly brief: (threadId: ThreadId) => Effect.Effect<HandoverBrief, HandoverError>;
    readonly send: (
      input: HandoverSendInput,
      /** Who asked; the user unless said otherwise. */
      provenance?: ThreadManagementService.ThreadManagementProvenance,
    ) => Effect.Effect<void, HandoverError>;
  }
>()("t3/handover/AccountHandover") {}

const fail = (reason: HandoverError["reason"]) => (cause: unknown) =>
  new HandoverError({ reason, cause });

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const space = yield* ContextSpace.ContextSpace;
  const random = yield* SecureRandom.SecureRandom;

  const read = (threadId: ThreadId) =>
    threads.getThreadProjection(threadId).pipe(Effect.mapError(fail("thread_unavailable")));
  const isRunning = (projection: Effect.Success<ReturnType<typeof read>>) =>
    projection.runs.some(ThreadManagementService.isActiveRun);

  const brief: AccountHandover["Service"]["brief"] = Effect.fn("AccountHandover.brief")(
    function* (threadId) {
      const projection = yield* read(threadId);
      return { text: handoverBrief(projection), running: isRunning(projection) };
    },
  );

  const send: AccountHandover["Service"]["send"] = Effect.fn("AccountHandover.send")(function* (
    input,
    provenance = { createdBy: "user", creationSource: "web" },
  ) {
    const projection = yield* read(input.threadId);
    const { projectId, title } = projection.thread;
    const id = yield* random.uuidV4().pipe(Effect.mapError(fail("send_failed")));
    if (input.stopCurrent && isRunning(projection)) {
      yield* threads
        .interruptThread({
          projectId,
          threadId: input.threadId,
          commandId: CommandId.make(`handover-stop-${id}`),
          reason: "Handed over to another account",
        })
        .pipe(Effect.mapError(fail("stop_failed")));
    }
    yield* threads
      .sendToThread({
        projectId,
        threadId: input.threadId,
        commandId: CommandId.make(`handover-send-${id}`),
        messageId: MessageId.make(`handover-${id}`),
        text: input.brief,
        attachments: [],
        modelSelection: input.modelSelection,
        // Never steers: the old account must not receive the brief.
        mode: "queue",
        ...provenance,
      })
      .pipe(Effect.mapError(fail("send_failed")));
    // A record for the project's other agents; the hand over itself has already happened.
    yield* space
      .create({
        projectId,
        kind: "brief",
        title: `Hand over: ${title}`.slice(0, 200),
        body: Buffer.from(input.brief)
          .subarray(0, CONTEXT_SPACE_BODY_MAX_BYTES - 4)
          .toString(),
        author: { type: "user" },
      })
      .pipe(
        Effect.catchCause(() =>
          Effect.logWarning("Failed to save the hand over brief", { threadId: input.threadId }),
        ),
      );
  });

  return AccountHandover.of({ brief, send });
});

export const layer = Layer.effect(AccountHandover, make);
