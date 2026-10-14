import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { ProviderSnapshotEntry } from "@getpaseo/protocol/agent-types";
import type { AgentProviderDefinition } from "@getpaseo/protocol/provider-manifest";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { AgentModeControl } from "@/composer/agent-controls/mode-control";
import { useFormPreferences } from "@/hooks/use-form-preferences";
import { useLocalDaemonServerId } from "@/hooks/use-is-local-daemon";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useAppSettings } from "@/hooks/use-settings";
import { useHosts } from "@/runtime/host-runtime";
import { useLastWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { resolveActiveHostServerId } from "@/types/host-connection";
import { buildProviderDefinitions } from "@/utils/provider-definitions";

interface DefaultModeRowProps {
  entry: ProviderSnapshotEntry;
  providerDefinitions: AgentProviderDefinition[];
  selectedModeId: string | undefined;
  onChange: (provider: string, mode: string) => void;
}

function DefaultModeRow({
  entry,
  providerDefinitions,
  selectedModeId,
  onChange,
}: DefaultModeRowProps) {
  const handleSelectMode = useCallback(
    (mode: string) => onChange(entry.provider, mode),
    [entry.provider, onChange],
  );
  return (
    <SettingsRow label={entry.label ?? entry.provider}>
      <AgentModeControl
        provider={entry.provider}
        providerDefinitions={providerDefinitions}
        modeOptions={entry.modes ?? []}
        selectedModeId={selectedModeId}
        onSelectMode={handleSelectMode}
      />
    </SettingsRow>
  );
}

/**
 * Picks the mode new agents start in, per provider. Stored on this device and
 * shared by all hosts; the mode lists come from the host used last.
 */
export function DefaultModesSection() {
  const { t } = useTranslation();
  const hosts = useHosts();
  const localServerId = useLocalDaemonServerId();
  const lastServerId = useLastWorkspaceSelection()?.serverId ?? null;
  const serverId = resolveActiveHostServerId({
    selectedServerId: lastServerId,
    localServerId,
    hosts,
    orderedHosts: hosts,
  });
  const { entries } = useProvidersSnapshot(serverId);
  const { settings, updateSettings } = useAppSettings();
  const { preferences } = useFormPreferences();

  const providers = useMemo(
    () => (entries ?? []).filter((entry) => entry.enabled && (entry.modes?.length ?? 0) > 0),
    [entries],
  );
  const providerDefinitions = useMemo(() => buildProviderDefinitions(entries), [entries]);

  const handleChange = useCallback(
    (provider: string, mode: string) =>
      void updateSettings((current) => ({
        defaultModes: { ...current.defaultModes, [provider]: mode },
      })),
    [updateSettings],
  );

  if (providers.length === 0) return null;

  return (
    <SettingsSection
      title={t("settings.general.defaultModes.title")}
      info={t("settings.general.defaultModes.description")}
    >
      <SettingsCard>
        {providers.map((entry) => (
          <DefaultModeRow
            key={entry.provider}
            entry={entry}
            providerDefinitions={providerDefinitions}
            selectedModeId={
              settings.defaultModes[entry.provider] ??
              preferences.providerPreferences?.[entry.provider]?.mode ??
              entry.defaultModeId ??
              undefined
            }
            onChange={handleChange}
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
