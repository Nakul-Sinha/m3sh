import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  ContextSpaceEntry,
  ContextSpaceEntryKind,
  ContextSpaceWriteInput,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";

const KINDS: ReadonlyArray<{ kind: ContextSpaceEntryKind; label: string }> = [
  { kind: "goal", label: msg("Goal") },
  { kind: "plan", label: msg("Plan") },
  { kind: "decision", label: msg("Decision") },
  { kind: "finding", label: msg("Finding") },
  { kind: "result", label: msg("Result") },
  { kind: "brief", label: msg("Hand over brief") },
];

interface Draft {
  readonly entry: ContextSpaceEntry | null;
  readonly kind: ContextSpaceEntryKind;
  readonly title: string;
  readonly body: string;
}

/** The notes every agent on the thread's project reads, newest change first. */
export function ContextSpacePanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = threadRef;
  const projectId = useThreadShell(threadRef)?.projectId;
  const query = useEnvironmentQuery(
    projectId ? serverEnvironment.contextSpaceLive({ environmentId, input: { projectId } }) : null,
  );
  const canWrite = useAtomValue(serverEnvironment.writeContextSpace.permissionAtom(environmentId));
  const write = useAtomCommand(serverEnvironment.writeContextSpace, {
    label: "context space write",
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);

  if (!projectId) return null;

  const entries = query.data?.entries ?? [];
  const removedCount = entries.filter((entry) => entry.removed).length;
  const visible = entries.filter((entry) => showRemoved || !entry.removed).toReversed();
  const kindLabel = (kind: ContextSpaceEntryKind) =>
    m(KINDS.find((option) => option.kind === kind)!.label);

  const send = async (input: Omit<ContextSpaceWriteInput, "projectId">) => {
    setBusy(true);
    const result = await write({ environmentId, input: { projectId, ...input } });
    setBusy(false);
    if (result._tag !== "Failure") return true;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not save the note`,
          description: thrownErrorMessage(error, m) ?? String(error),
        }),
      );
    }
    return false;
  };

  const save = async (current: Draft) => {
    const text = { title: current.title.trim(), body: current.body };
    const saved = await send(
      current.entry
        ? { id: current.entry.id, expectedRevision: current.entry.revision, ...text }
        : { kind: current.kind, ...text },
    );
    if (saved) setDraft(null);
  };

  const editor = draft ? (
    <form
      className="flex flex-col gap-2 rounded-md border p-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save(draft);
      }}
    >
      {draft.entry ? null : (
        <Select
          value={draft.kind}
          onValueChange={(kind) => setDraft({ ...draft, kind: kind as ContextSpaceEntryKind })}
        >
          <SelectTrigger size="sm" aria-label={gt`Kind`}>
            <SelectValue>{kindLabel(draft.kind)}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {KINDS.map((option) => (
              <SelectItem key={option.kind} value={option.kind}>
                {m(option.label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      )}
      <Input
        aria-label={gt`Title`}
        placeholder={gt`Title`}
        maxLength={200}
        value={draft.title}
        onChange={(event) => setDraft({ ...draft, title: event.target.value })}
      />
      <Textarea
        aria-label={gt`Details`}
        placeholder={gt`Details`}
        value={draft.body}
        onChange={(event) => setDraft({ ...draft, body: event.target.value })}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" size="xs" variant="ghost" onClick={() => setDraft(null)}>
          {gt`Cancel`}
        </Button>
        <Button type="submit" size="xs" disabled={busy || draft.title.trim() === ""}>
          {gt`Save`}
        </Button>
      </div>
    </form>
  ) : null;

  return (
    <ScrollArea scrollFade className="min-h-0 flex-1">
      <div className="flex flex-col gap-3 p-3 text-sm">
        <div className="flex items-start justify-between gap-2">
          <p className="text-muted-foreground">{gt`Notes every agent on this project shares.`}</p>
          {canWrite && !draft ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => setDraft({ entry: null, kind: "decision", title: "", body: "" })}
            >
              {gt`Add note`}
            </Button>
          ) : null}
        </div>
        {draft && !draft.entry ? editor : null}
        {query.error ? <p className="text-destructive">{query.error}</p> : null}
        {query.data && visible.length === 0 ? (
          <p className="text-muted-foreground">{gt`Nothing recorded yet.`}</p>
        ) : null}
        {visible.map((entry) =>
          draft?.entry?.id === entry.id ? (
            <div key={entry.id}>{editor}</div>
          ) : (
            <article key={entry.id} className="flex flex-col gap-1 border-t pt-2">
              <span className="text-xs text-muted-foreground">
                {kindLabel(entry.kind)}
                {" · "}
                {entry.author.type === "user" ? gt`You` : entry.author.providerInstanceId}
              </span>
              <h3 className={entry.removed ? "font-medium line-through" : "font-medium"}>
                {entry.title}
              </h3>
              <p className="whitespace-pre-wrap break-words text-muted-foreground">{entry.body}</p>
              {canWrite ? (
                <div className="flex gap-1">
                  {entry.removed ? null : (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        setDraft({
                          entry,
                          kind: entry.kind,
                          title: entry.title,
                          body: entry.body,
                        })
                      }
                    >
                      {gt`Edit`}
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void send({
                        id: entry.id,
                        expectedRevision: entry.revision,
                        removed: !entry.removed,
                      })
                    }
                  >
                    {entry.removed ? gt`Restore` : gt`Remove`}
                  </Button>
                </div>
              ) : null}
            </article>
          ),
        )}
        {removedCount > 0 ? (
          <Button size="xs" variant="ghost" onClick={() => setShowRemoved(!showRemoved)}>
            {showRemoved ? gt`Hide removed` : gt`Show removed`}
          </Button>
        ) : null}
      </div>
    </ScrollArea>
  );
}
