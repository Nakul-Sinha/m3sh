import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useParams } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import * as Schema from "effect/Schema";
import { useEffect } from "react";

import { getClientSettings } from "../hooks/useSettings";
import { getLocalStorageItem, setLocalStorageItem } from "../hooks/useLocalStorage";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import { handoverDialogThreadAtom } from "../state/handoverDialog";
import { primaryServerProvidersAtom } from "../state/server";
import { hasDesktopNotifications } from "../threadNotifications";
import { resolveThreadRouteRef } from "../threadRoutes";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { dueUsageWarnings } from "./usageWarnings.logic";

const SEEN_KEY = "m3sh:usage-warnings";
const SeenKeys = Schema.Array(Schema.String);

/** Warns when a primary environment account falls to 20% or 10% left. */
export function UsageWarningCoordinator() {
  const m = useMessages();
  const gt = useGT();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const threadRef = useParams({ strict: false, select: resolveThreadRouteRef });
  const environmentId = threadRef?.environmentId;
  const threadId = threadRef?.threadId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- imperative toasts and OS notifications for each new usage reading
  useEffect(() => {
    const { warnings, seen } = dueUsageWarnings(
      providers,
      getLocalStorageItem(SEEN_KEY, SeenKeys) ?? [],
      Date.now(),
    );
    if (warnings.length === 0) return;
    setLocalStorageItem(SEEN_KEY, seen, SeenKeys);
    const current = environmentId && threadId ? { environmentId, threadId } : null;
    const shell = current ? readThreadShell(current) : null;
    for (const warning of warnings) {
      const title = m(msg("Usage running low"));
      const description = gt`${{ account: warning.name }} has ${{ percent: warning.percent }}% left.`;
      const offerHandover =
        current !== null && shell?.modelSelection.instanceId === warning.instanceId;
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title,
          description,
          // Stays until dismissed: it is easy to miss and costly to.
          timeout: 0,
          ...(offerHandover
            ? {
                actionProps: {
                  children: m(msg("Hand over now")),
                  onClick: () =>
                    appAtomRegistry.set(handoverDialogThreadAtom, scopedThreadKey(current)),
                },
              }
            : {}),
        }),
      );
      if (
        hasDesktopNotifications(getClientSettings().notificationMode) &&
        !document.hasFocus() &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        const notification = new Notification(title, {
          body: description,
          tag: `usage-${warning.instanceId}`,
        });
        notification.onclick = () => window.focus();
      }
    }
  }, [providers, environmentId, threadId, m, gt]);

  return null;
}
