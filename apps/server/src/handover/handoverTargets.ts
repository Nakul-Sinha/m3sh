import type { ModelSelection, ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import { accountUsage } from "@t3tools/shared/usageLimits";

export interface HandoverTarget {
  readonly instanceId: ProviderInstanceId;
  readonly name: string;
  readonly modelSelection: ModelSelection;
  /** Null when the account's usage could not be read. */
  readonly percentLeft: number | null;
}

/** The accounts that can take over from `currentInstanceId`, the one with the most left first. */
export function handoverTargets(
  providers: ReadonlyArray<ServerProvider>,
  currentInstanceId: string,
  defaults: Readonly<Record<string, ModelSelection>>,
  now: number,
): ReadonlyArray<HandoverTarget> {
  const targets = providers.flatMap((provider) => {
    if (provider.instanceId === currentInstanceId) return [];
    if (!provider.enabled || !provider.installed || provider.availability === "unavailable") {
      return [];
    }
    if (provider.auth.status === "unauthenticated") return [];
    const saved = defaults[provider.instanceId];
    const fallback = provider.models.find((model) => model.isDefault) ?? provider.models[0];
    const modelSelection = provider.models.some((model) => model.slug === saved?.model)
      ? saved
      : fallback && { instanceId: provider.instanceId, model: fallback.slug };
    if (!modelSelection) return [];
    const usage = accountUsage(provider, now);
    return [
      {
        instanceId: provider.instanceId,
        name: provider.displayName ?? provider.instanceId,
        modelSelection,
        percentLeft: usage.state === "unknown" ? null : usage.remainingPercent,
      },
    ];
  });
  return targets.toSorted((a, b) => (b.percentLeft ?? -1) - (a.percentLeft ?? -1));
}
