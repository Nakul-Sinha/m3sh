// Which running threads must leave their account now, and where each one goes.
import type {
  ModelSelection,
  OrchestrationV2ThreadShell,
  ServerProvider,
} from "@t3tools/contracts";
import { accountUsage } from "@t3tools/shared/usageLimits";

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

function bestTarget(
  providers: ReadonlyArray<ServerProvider>,
  currentInstanceId: string,
  defaults: Readonly<Record<string, ModelSelection>>,
  now: number,
): ModelSelection | null {
  const ranked = providers.flatMap((provider) => {
    if (provider.instanceId === currentInstanceId) return [];
    if (!provider.enabled || !provider.installed || provider.availability === "unavailable") {
      return [];
    }
    if (provider.auth.status === "unauthenticated") return [];
    const usage = accountUsage(provider, now);
    // Unknown usage is never picked: the move could land on an empty account.
    if (usage.state === "unknown" || usage.remainingPercent < MIN_TARGET_PERCENT) return [];
    const saved = defaults[provider.instanceId];
    const fallback = provider.models.find((model) => model.isDefault) ?? provider.models[0];
    const selection = provider.models.some((model) => model.slug === saved?.model)
      ? saved
      : fallback && { instanceId: provider.instanceId, model: fallback.slug };
    return selection ? [{ selection, percent: usage.remainingPercent }] : [];
  });
  return ranked.toSorted((a, b) => b.percent - a.percent)[0]?.selection ?? null;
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
    const modelSelection = bestTarget(providers, instanceId, defaults, now);
    return modelSelection ? [{ thread, modelSelection }] : [];
  });
}
