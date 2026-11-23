// The rows and pages are built together inside one memo, once per change of the input, so their
// handlers are made there rather than memoized one by one.
/* oxlint-disable react-perf/jsx-no-new-function-as-prop */
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { AgentProfilePicker } from "@/agent-profiles";
import {
  resolveRecentModelRows,
  shouldShowProviderRecentModels,
} from "@/components/model-browser-view";
import { providerMenuImage } from "@/components/provider-icons";
import {
  MenuHint,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSubTrigger,
  type MenuPageDefinition,
} from "@/components/ui/menu";
import type { RecentModelPreference } from "@/create-agent-preferences/preferences";
import {
  getProviderModelRows,
  type ProviderSelectorProvider,
} from "@/provider-selection/provider-selection";

const EMPTY_RECENT_MODELS: readonly RecentModelPreference[] = [];

export interface ModelMenuInput {
  providers: ProviderSelectorProvider[];
  selectedProvider: string;
  selectedModel: string;
  /** Whether other providers' models can be picked, or only the selected provider's. */
  canSwitchProvider: boolean;
  onSelectModel: (providerId: string, modelId: string) => void;
  onRetryProvider?: (providerId: string) => void;
  recentModels?: readonly RecentModelPreference[];
  profiles: {
    picker: AgentProfilePicker;
    onApply: (profileId: string) => void;
    onEdit?: () => void;
  } | null;
}

export interface ModelMenu {
  /** The selected provider's models, then each other provider leading to its own. */
  rows: ReactElement;
  /** The row leading to saved profiles, or null without any. Place it where the menu wants it. */
  profilesRow: ReactElement | null;
  /** The pages `rows` and `profilesRow` open. Pass them to the menu's surface. */
  pages: MenuPageDefinition[];
}

const PROFILES_PAGE = "model-profiles";
const providerPage = (providerId: string) => `model-provider:${providerId}`;

/**
 * Picking a model as menu rows: the composer's controls menu holds them as its Model page, and
 * `CombinedModelSelector` opens them directly where menus are native. Both read the same providers
 * the model browser does.
 */
export function useModelMenu(input: ModelMenuInput): ModelMenu {
  const { t } = useTranslation();
  return useMemo(() => {
    const current = input.providers.find((provider) => provider.id === input.selectedProvider);
    const others = input.canSwitchProvider
      ? input.providers.filter((provider) => provider.id !== input.selectedProvider)
      : [];
    const recentRows = resolveRecentModelRows({
      providers: input.providers,
      recentModels: input.recentModels ?? EMPTY_RECENT_MODELS,
      providerId: input.canSwitchProvider ? undefined : input.selectedProvider,
    });
    const showRecent =
      recentRows.length > 0 &&
      (others.length > 0 ||
        shouldShowProviderRecentModels({
          providerModelCount: current ? getProviderModelRows(current).length : 0,
          recentCount: recentRows.length,
        }));
    const pages: MenuPageDefinition[] = others.map((provider) => ({
      id: providerPage(provider.id),
      title: provider.label,
      content: <ProviderModelRows provider={provider} input={input} />,
    }));
    const rows = (
      <>
        {showRecent ? (
          <>
            <MenuLabel>{t("modelSelector.recent")}</MenuLabel>
            {recentRows.map((row) => (
              <MenuItem
                key={`recent:${row.favoriteKey}`}
                nativeImage={providerMenuImage(row.provider)}
                description={others.length > 0 ? row.providerLabel : undefined}
                selected={
                  row.provider === input.selectedProvider && row.modelId === input.selectedModel
                }
                onSelect={() => input.onSelectModel(row.provider, row.modelId)}
              >
                {row.modelLabel}
              </MenuItem>
            ))}
            <MenuSeparator />
          </>
        ) : null}
        {current ? (
          <>
            {showRecent ? <MenuLabel>{current.label}</MenuLabel> : null}
            <ProviderModelRows provider={current} input={input} />
          </>
        ) : null}
        {current && others.length > 0 ? <MenuSeparator /> : null}
        {others.map((provider) => (
          <MenuSubTrigger
            key={provider.id}
            id={providerPage(provider.id)}
            nativeImage={providerMenuImage(provider.id)}
          >
            {provider.label}
          </MenuSubTrigger>
        ))}
      </>
    );
    const { profiles } = input;
    if (!profiles || (profiles.picker.rows.length === 0 && !profiles.onEdit)) {
      return { rows, profilesRow: null, pages };
    }
    pages.push({
      id: PROFILES_PAGE,
      title: t("modelSelector.profiles"),
      content: (
        <>
          {profiles.picker.rows.map((row) => (
            <MenuItem
              key={row.id}
              nativeImage={providerMenuImage(row.provider)}
              description={row.summary}
              onSelect={() => profiles.onApply(row.id)}
            >
              {row.name}
            </MenuItem>
          ))}
          {profiles.onEdit ? (
            <>
              {profiles.picker.rows.length > 0 ? <MenuSeparator /> : null}
              <MenuItem systemImage="pencil" onSelect={profiles.onEdit}>
                {t("modelSelector.editProfilesLabel")}
              </MenuItem>
            </>
          ) : null}
        </>
      ),
    });
    const profilesRow = (
      <MenuSubTrigger id={PROFILES_PAGE} systemImage="person.crop.square">
        {t("modelSelector.profiles")}
      </MenuSubTrigger>
    );
    return { rows, profilesRow, pages };
  }, [input, t]);
}

/** One provider's models with the selected one checked, or why there are none. */
function ProviderModelRows({
  provider,
  input,
}: {
  provider: ProviderSelectorProvider;
  input: ModelMenuInput;
}): ReactElement {
  const { t } = useTranslation();
  const selection = provider.modelSelection;
  if (selection.kind === "loading") return <MenuHint>{t("modelSelector.loading")}</MenuHint>;
  if (selection.kind === "error") {
    return (
      <>
        <MenuHint>{selection.message}</MenuHint>
        {input.onRetryProvider ? (
          <MenuItem
            systemImage="arrow.clockwise"
            onSelect={() => input.onRetryProvider?.(provider.id)}
          >
            {t("modelSelector.retry")}
          </MenuItem>
        ) : null}
      </>
    );
  }
  return (
    <>
      {selection.rows.map((row) => (
        <MenuItem
          key={row.favoriteKey}
          nativeImage={providerMenuImage(provider.id)}
          selected={provider.id === input.selectedProvider && row.modelId === input.selectedModel}
          onSelect={() => input.onSelectModel(provider.id, row.modelId)}
        >
          {row.modelLabel}
        </MenuItem>
      ))}
    </>
  );
}
