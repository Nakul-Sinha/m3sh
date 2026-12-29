import type { ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import { accountUsage } from "@t3tools/shared/usageLimits";

export interface UsageWarning {
  readonly instanceId: ProviderInstanceId;
  readonly name: string;
  readonly percent: number;
}

const KEPT_KEYS = 100;

/**
 * Accounts that just fell to 20% or 10% left. Each warns once per level until its window
 * resets; an account that drops straight past 20% warns only once.
 */
export function dueUsageWarnings(
  providers: ReadonlyArray<ServerProvider>,
  seen: ReadonlyArray<string>,
  now: number,
): { readonly warnings: ReadonlyArray<UsageWarning>; readonly seen: ReadonlyArray<string> } {
  const known = new Set(seen);
  const warnings: Array<UsageWarning> = [];
  for (const provider of providers) {
    if (!provider.enabled) continue;
    const usage = accountUsage(provider, now);
    if (usage.state === "unknown" || usage.state === "ok") continue;
    const window = `${provider.instanceId}:${usage.window.id}:${usage.window.resetsAt ?? ""}`;
    const key = `${window}:${usage.state === "low" ? 20 : 10}`;
    if (known.has(key)) continue;
    known.add(key);
    if (usage.state !== "low") known.add(`${window}:20`);
    warnings.push({
      instanceId: provider.instanceId,
      name: provider.displayName ?? provider.instanceId,
      percent: usage.remainingPercent,
    });
  }
  return { warnings, seen: [...known].slice(-KEPT_KEYS) };
}
