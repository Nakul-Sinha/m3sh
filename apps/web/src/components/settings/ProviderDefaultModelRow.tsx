import type {
  EnvironmentId,
  ModelSelection,
  ProviderInstanceId,
  ServerProvider,
} from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { useGT } from "gt-react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { SettingResetButton, SettingsRow } from "./settingsLayout";

/** The model and effort a thread gets when this account is chosen without one. */
export function ProviderDefaultModelRow({
  environmentId,
  instanceId,
  provider,
  readOnly,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly provider: ServerProvider;
  readonly readOnly: boolean;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const [entry] = deriveProviderInstanceEntries([provider]);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const saved = settings.accountDefaultModelSelections[instanceId];
  const fallback = provider.models.find((model) => model.isDefault) ?? provider.models[0];
  const selection = saved ?? (fallback ? { instanceId, model: fallback.slug } : null);
  if (!entry || !selection) return null;

  const save = (next: ModelSelection | null) => {
    void updateSettings({ accountDefaultModelSelections: { [instanceId]: next } });
  };

  return (
    <SettingsRow
      title={gt`Default model`}
      description={gt`Used for new threads on this account when no other default applies.`}
      resetAction={
        saved && !readOnly ? (
          <SettingResetButton
            ariaLabel={gt`Reset default model to default`}
            onClick={() => save(null)}
          />
        ) : null
      }
      control={
        <div inert={readOnly} className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          <ProviderModelPicker
            environmentId={environmentId}
            activeInstanceId={instanceId}
            model={selection.model}
            lockedProvider={null}
            instanceEntries={[entry]}
            modelOptionsByInstance={getCustomModelOptionsByInstance(
              settings,
              [provider],
              instanceId,
              selection.model,
            )}
            onInstanceModelChange={(nextInstanceId, model) =>
              save(pickModelSelection(selection, nextInstanceId, model))
            }
          />
          <TraitsPicker
            provider={entry.driverKind}
            models={entry.models}
            model={selection.model}
            modelOptions={selection.options ?? []}
            allowPromptInjectedEffort={false}
            onModelOptionsChange={(options) =>
              save(createModelSelection(instanceId, selection.model, options))
            }
          />
        </div>
      }
    />
  );
}
