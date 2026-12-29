import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as AccountHandover from "../../../handover/AccountHandover.ts";
import { handoverTargets } from "../../../handover/handoverTargets.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { HandoverToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const handlers = {
  t3_handover: McpToolAccess.writesThreads(
    () => [],
    ({ to, brief }) =>
      Effect.gen(function* () {
        const { thread } = yield* McpInvocationContext.McpInvocationContext;
        if (thread === undefined) return yield* invalid("Only a thread can be handed over.");
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const registry = yield* ProviderRegistry.ProviderRegistry;
        const settings = yield* ServerSettings.ServerSettingsService;
        const preferences = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
        const shell = yield* threads
          .getThreadShell(thread.threadId)
          .pipe(Effect.mapError(unavailable));
        if (shell === null) return yield* unavailable();
        const targets = handoverTargets(
          yield* registry.getProviders,
          shell.modelSelection.instanceId,
          preferences.accountDefaultModelSelections,
          DateTime.toEpochMillis(yield* DateTime.now),
        );
        const accounts = targets.map((target) => ({
          id: target.instanceId,
          name: target.name,
          model: target.modelSelection.model,
          percentLeft: target.percentLeft,
        }));
        if (to === undefined) return { accounts };
        if (brief === undefined) return yield* invalid("A hand over needs a `brief`.");
        const target = targets.find((candidate) => candidate.instanceId === to);
        if (target === undefined) {
          return yield* invalid("That account cannot take over. Call with no arguments to list.");
        }
        const handover = yield* AccountHandover.AccountHandover;
        // The stored facts follow the agent's own account of the work.
        const stored = yield* handover.brief(thread.threadId).pipe(Effect.mapError(unavailable));
        yield* handover
          .send(
            {
              threadId: thread.threadId,
              modelSelection: target.modelSelection,
              brief: `${brief}\n\n${stored.text}`,
              // Queued behind this turn, which is the one asking.
              stopCurrent: false,
            },
            { createdBy: "agent", creationSource: "mcp" },
          )
          .pipe(Effect.mapError((error) => invalid(error.message)));
        return { accounts, handedOverTo: target.instanceId };
      }),
  ),
} satisfies McpToolAccess.Handlers<typeof HandoverToolkit.tools>;

export const layer = McpToolAccess.toLayer(HandoverToolkit, handlers);
