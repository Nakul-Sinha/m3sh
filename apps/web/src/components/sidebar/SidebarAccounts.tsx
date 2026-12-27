import { useAtom, useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import { accountUsage, remainingPercent, resetCountdown } from "@t3tools/shared/usageLimits";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { memo } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { deriveProviderInstanceEntries, shouldShowInstanceBadge } from "../../providerInstances";
import { sidebarAccountFilterAtom } from "../../state/accountFilter";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { primaryServerProvidersAtom } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

// A string, so streaming thread updates that change no count never re-render the list.
const runningCountsAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  return get(environmentThreadShells.threadShellsAtom)
    .filter(
      (thread) => thread.environmentId === environmentId && threadRuntimeIsActive(thread.runtime),
    )
    .map((thread) => thread.runtime!.providerInstanceId)
    .toSorted()
    .join("\n");
}).pipe(Atom.withLabel("web-sidebar-account-running"));

function isAccount(provider: ServerProvider) {
  // A configured account that could not start reports itself disabled, so it is kept visible.
  return (
    provider.availability === "unavailable" ||
    (provider.enabled &&
      provider.installed &&
      (provider.usageLimits !== undefined || provider.auth.status === "unauthenticated"))
  );
}

function formatDuration(ms: number) {
  const minutes = Math.round(ms / 60_000);
  if (minutes >= 48 * 60) return `${Math.round(minutes / (24 * 60))}d`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${minutes}m`;
}

const BAR_COLORS = {
  ok: "bg-emerald-500",
  low: "bg-amber-500",
  critical: "bg-orange-500",
  handover: "bg-red-500",
  exhausted: "bg-red-500",
} as const;

export const SidebarAccounts = memo(function SidebarAccounts() {
  const gt = useGT();
  const navigate = useNavigate();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const running = useAtomValue(runningCountsAtom);
  const [filter, setFilter] = useAtom(sidebarAccountFilterAtom);
  const [expanded, setExpanded] = useLocalStorage(
    "sidebar-accounts-expanded",
    true,
    Schema.Boolean,
  );
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const accounts = deriveProviderInstanceEntries(providers.filter(isAccount));
  if (accounts.length === 0) return null;
  const runningByInstance = new Map<string, number>();
  for (const id of running ? running.split("\n") : []) {
    runningByInstance.set(id, (runningByInstance.get(id) ?? 0) + 1);
  }
  const toggle = (instanceId: ProviderInstanceId) =>
    setFilter(filter === instanceId ? null : instanceId);

  return (
    <div className="flex flex-col gap-0.5 text-xs">
      <div className="flex items-center justify-between px-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-1 py-1 text-muted-foreground hover:text-foreground"
        >
          <ChevronRightIcon className={cn("size-3", expanded && "rotate-90")} />
          <T>Accounts</T>
        </button>
        {filter !== null ? (
          <button
            type="button"
            onClick={() => setFilter(null)}
            className="text-muted-foreground underline hover:text-foreground"
          >
            <T>Show all threads</T>
          </button>
        ) : null}
      </div>
      {expanded ? (
        <ul className="flex max-h-48 flex-col overflow-y-auto">
          {accounts.map((account) => {
            const { snapshot } = account;
            const usage = accountUsage(snapshot, now);
            const limits = snapshot.usageLimits;
            const broken = snapshot.availability === "unavailable";
            const fix = broken
              ? { label: gt`Fix`, to: "/settings/providers" as const }
              : snapshot.auth.status === "unauthenticated"
                ? { label: gt`Sign in`, to: "/settings/providers" as const }
                : limits?.needsUsageAccess
                  ? { label: gt`Allow usage`, to: "/usage" as const }
                  : null;
            const count = runningByInstance.get(account.instanceId) ?? 0;
            const percent = usage.state === "unknown" ? null : usage.remainingPercent;
            return (
              <li key={account.instanceId} className="flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-pressed={filter === account.instanceId}
                        onClick={() => toggle(account.instanceId)}
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 hover:bg-accent",
                          filter === account.instanceId && "bg-accent",
                        )}
                      />
                    }
                  >
                    <ProviderInstanceIcon
                      driverKind={account.driverKind}
                      displayName={account.displayName}
                      accentColor={account.accentColor}
                      acpRegistryIconUrl={account.acpRegistryIconUrl}
                      showBadge={shouldShowInstanceBadge(account, accounts)}
                      size="compact"
                    />
                    <span className="min-w-0 flex-1 truncate text-left">{account.displayName}</span>
                    {count > 0 ? (
                      <span className="text-muted-foreground">{gt`${{ count }} running`}</span>
                    ) : null}
                    {percent !== null ? (
                      <span className="h-1 w-10 overflow-hidden rounded-full bg-muted">
                        <span
                          className={cn(
                            "block h-full",
                            BAR_COLORS[usage.state as keyof typeof BAR_COLORS],
                          )}
                          style={{ width: `${percent}%` }}
                        />
                      </span>
                    ) : null}
                    <span className="w-8 text-right tabular-nums">
                      {percent !== null ? `${percent}%` : "?"}
                    </span>
                  </TooltipTrigger>
                  <TooltipPopup side="right">
                    <div className="flex flex-col gap-0.5">
                      <span>{snapshot.auth.label ?? account.displayName}</span>
                      {limits?.windows.map((window) => {
                        const reset = resetCountdown(window, now);
                        return (
                          <span key={window.id}>
                            {window.label}: {gt`${{ percent: remainingPercent(window) }}% left`}
                            {reset?.kind === "in"
                              ? ` (${gt`resets in ${{ time: formatDuration(reset.ms) }}`})`
                              : ""}
                          </span>
                        );
                      })}
                      {broken ? (
                        <span className="max-w-64">{snapshot.unavailableReason}</span>
                      ) : null}
                      {limits?.unavailable?.message ? (
                        <span>{limits.unavailable.message}</span>
                      ) : null}
                    </div>
                  </TooltipPopup>
                </Tooltip>
                {fix ? (
                  <button
                    type="button"
                    onClick={() => void navigate({ to: fix.to })}
                    className="shrink-0 text-muted-foreground underline hover:text-foreground"
                  >
                    {fix.label}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
});
