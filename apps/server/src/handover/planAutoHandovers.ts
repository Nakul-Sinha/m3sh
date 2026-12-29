// Which running threads must leave their account now, and where each one goes.
import type {
  ModelSelection,
  OrchestrationV2ThreadShell,
  ServerProvider,
} from "@t3tools/contracts";
import { accountUsage } from "@t3tools/shared/usageLimits";

import { handoverTargets } from "./handoverTargets.ts";

/** An account with less than this left is not worth moving to. */
const MIN_TARGET_PERCENT = 20;
const HOUR_MS = 60 * 60 * 1_000;
/** A thread that keeps running dry is left for the user after this many moves an hour. */
const MAX_PER_HOUR = 3;
/** Long enough for the stop and the new turn to show up in the thread. */
const SETTLE_MS = 10 * 60 * 1_000;

export interface AutoHandover {
  readonly thread: OrchestrationV2ThreadShell;
  readonly modelSelection: ModelSelection;
}

export function planAutoHandovers(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly defaults: Readonly<Record<string, ModelSelection>>;
  /** When each thread was last moved, oldest first. */
  readonly moved: ReadonlyMap<string, ReadonlyArray<number>>;
  readonly now: number;
}): ReadonlyArray<AutoHandover> {
  const { providers, defaults, moved, now } = input;
  const dry = new Set<string>(
    providers
      .filter((provider) => {
        const { state } = accountUsage(provider, now);
        return state === "handover" || state === "exhausted";
      })
      .map((provider) => provider.instanceId),
  );
  if (dry.size === 0) return [];
  return input.threads.flatMap((thread) => {
    const instanceId = thread.modelSelection.instanceId;
    if (!dry.has(instanceId) || thread.activeRunId === null) return [];
    // An open approval or question belongs to the old session, and a subagent to its parent.
    if (thread.pendingRuntimeRequest !== null) return [];
    if (thread.lineage.relationshipToParent === "subagent") return [];
    if (thread.archivedAt !== null || thread.deletedAt !== null) return [];
    const recent = (moved.get(thread.id) ?? []).filter((at) => now - at < HOUR_MS);
    const last = recent.at(-1);
    if (recent.length >= MAX_PER_HOUR || (last !== undefined && now - last < SETTLE_MS)) return [];
    // Unknown usage is never picked: the move could land on an empty account.
    const target = handoverTargets(providers, instanceId, defaults, now).find(
      (candidate) => (candidate.percentLeft ?? 0) >= MIN_TARGET_PERCENT,
    );
    return target ? [{ thread, modelSelection: target.modelSelection }] : [];
  });
}
