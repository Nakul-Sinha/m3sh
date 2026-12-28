import { useAtom, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ModelSelection, ScopedThreadRef, ServerProvider } from "@t3tools/contracts";
import { accountUsage } from "@t3tools/shared/usageLimits";
import { useGT, useMessages } from "gt-react";
import { ArrowRightLeftIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useEnvironmentProviders } from "../../state/environments";
import { useThreadShell } from "../../state/entities";
import { handoverDialogThreadAtom } from "../../state/handoverDialog";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** The composer button that moves this thread to another account, with its dialog. */
export function HandoverControl({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const [openKey, setOpenKey] = useAtom(handoverDialogThreadAtom);
  const canSend = useAtomValue(
    serverEnvironment.sendHandover.permissionAtom(threadRef.environmentId),
  );
  const key = scopedThreadKey(threadRef);
  if (!canSend) return null;
  return (
    <>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Hand over to another account`}
        title={gt`Hand over to another account`}
        onClick={() => setOpenKey(key)}
      >
        <ArrowRightLeftIcon />
      </Button>
      {openKey === key ? (
        <Dialog open onOpenChange={(open) => (open ? undefined : setOpenKey(null))}>
          <HandoverDialog threadRef={threadRef} onClose={() => setOpenKey(null)} />
        </Dialog>
      ) : null}
    </>
  );
}

function HandoverDialog({
  threadRef,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId } = threadRef;
  const thread = useThreadShell(threadRef);
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const query = useEnvironmentQuery(
    serverEnvironment.handoverBrief({ environmentId, input: { threadId } }),
  );
  const send = useAtomCommand(serverEnvironment.sendHandover, { label: "account hand over" });
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const [edited, setEdited] = useState<string | null>(null);
  const [stopCurrent, setStopCurrent] = useState(true);
  const [busy, setBusy] = useState(false);
  // Read once: the list must not reorder under the pointer while the dialog is open.
  const [now] = useState(() => Date.now());

  const targets = providers.flatMap((provider: ServerProvider) => {
    if (provider.instanceId === thread?.modelSelection.instanceId) return [];
    if (!provider.enabled || !provider.installed || provider.auth.status === "unauthenticated") {
      return [];
    }
    const saved = settings.accountDefaultModelSelections[provider.instanceId];
    const fallback = provider.models.find((model) => model.isDefault) ?? provider.models[0];
    const model = provider.models.some((option) => option.slug === saved?.model)
      ? saved
      : fallback && { instanceId: provider.instanceId, model: fallback.slug };
    if (!model) return [];
    const usage = accountUsage(provider, now);
    return [
      {
        selection: model,
        name: provider.displayName ?? provider.instanceId,
        modelName:
          provider.models.find((option) => option.slug === model.model)?.name ?? model.model,
        percent: usage.state === "unknown" ? null : usage.remainingPercent,
      },
    ];
  });
  targets.sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1));
  const selection = picked ?? targets[0]?.selection ?? null;
  const brief = edited ?? query.data?.text ?? "";

  const submit = async () => {
    if (!selection) return;
    setBusy(true);
    const result = await send({
      environmentId,
      input: {
        threadId,
        modelSelection: selection,
        brief,
        stopCurrent: stopCurrent && query.data?.running === true,
      },
    });
    setBusy(false);
    if (result._tag !== "Failure") return onClose();
    if (isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not hand over`,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  return (
    <DialogPopup>
      <DialogHeader>
        <DialogTitle>{gt`Hand over`}</DialogTitle>
        <DialogDescription>
          {gt`This thread continues on another account, starting from the brief below.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3 text-sm">
          {targets.length === 0 ? (
            <p className="text-muted-foreground">{gt`No other account is ready.`}</p>
          ) : (
            <div role="radiogroup" aria-label={gt`Account`} className="flex flex-col gap-1">
              {targets.map((target) => {
                const checked = selection?.instanceId === target.selection.instanceId;
                return (
                  <Button
                    key={target.selection.instanceId}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    variant={checked ? "secondary" : "ghost"}
                    className="justify-between"
                    onClick={() => setPicked(target.selection)}
                  >
                    <span className="truncate">{`${target.name} · ${target.modelName}`}</span>
                    <span>{target.percent === null ? "?" : `${target.percent}%`}</span>
                  </Button>
                );
              })}
            </div>
          )}
          {query.error ? <p className="text-destructive">{query.error}</p> : null}
          <Textarea
            aria-label={gt`Brief`}
            className="max-h-64"
            disabled={!query.data}
            value={brief}
            onChange={(event) => setEdited(event.target.value)}
          />
          {query.data?.running ? (
            <label className="flex items-center gap-2">
              <Switch checked={stopCurrent} onCheckedChange={setStopCurrent} />
              {gt`Stop the running turn first`}
            </label>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {gt`Cancel`}
        </Button>
        <Button
          type="button"
          disabled={busy || !selection || brief.trim() === ""}
          onClick={() => void submit()}
        >
          {gt`Hand over`}
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}
