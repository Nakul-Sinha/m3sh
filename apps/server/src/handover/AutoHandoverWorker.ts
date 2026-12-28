// Moves running threads off an account that is nearly out, when the user turned that on.
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AccountHandover from "./AccountHandover.ts";
import { planAutoHandovers } from "./planAutoHandovers.ts";

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* ProviderRegistry.ProviderRegistry;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const settings = yield* ServerSettings.ServerSettingsService;
    const handover = yield* AccountHandover.AccountHandover;
    // Kept in memory: after a restart a thread may be moved again, which the limit then bounds.
    const moved = new Map<string, Array<number>>();

    const sweep = Effect.fn("AutoHandoverWorker.sweep")(function* () {
      const preferences = yield* settings.getSettings;
      if (!preferences.autoHandover) return;
      const providers = yield* registry.getProviders;
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const snapshot = yield* threads.getShellSnapshot({ unsettledOnly: true });
      for (const { thread, modelSelection } of planAutoHandovers({
        providers,
        threads: snapshot.threads,
        defaults: preferences.accountDefaultModelSelections,
        moved,
        now,
      })) {
        // Recorded first, so a failing move is not retried on every usage update.
        moved.set(thread.id, [...(moved.get(thread.id) ?? []), now]);
        yield* Effect.gen(function* () {
          const brief = yield* handover.brief(thread.id);
          yield* handover.send({
            threadId: thread.id,
            modelSelection,
            brief: brief.text,
            stopCurrent: true,
          });
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Automatic hand over failed", { threadId: thread.id, cause }),
          ),
        );
      }
    });

    yield* forkParked(
      Stream.runForEach(registry.streamChanges, () =>
        sweep().pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Automatic hand over check failed", { cause }),
          ),
        ),
      ),
    );
  }),
);
