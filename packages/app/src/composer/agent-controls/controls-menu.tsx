// The menu's rows and pages are built together inside one memo, once per change of its input,
// so their handlers and icons are made there rather than memoized one by one.
/* oxlint-disable react-perf/jsx-no-new-function-as-prop, react-perf/jsx-no-jsx-as-prop */
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { AgentFeature } from "@getpaseo/protocol/agent-types";
import {
  getAgentFeatureIcon,
  getAgentModeOptionIcon,
  type AgentControlIcon,
} from "@/agent-controls/icons";
import { formatAgentModeLabel } from "@/agent-controls/labels";
import { thinkingLevelIcon, thinkingLevelSymbol } from "@/agent-controls/thinking-level";
import { providerMenuImage } from "@/components/provider-icons";
import { useModelMenu, type ModelMenuInput } from "@/components/model-menu";
import {
  MenuItem,
  MenuSeparator,
  MenuSubTrigger,
  type MenuPageDefinition,
} from "@/components/ui/menu";
import type { AgentModeControlValue } from "./mode-control";

export interface ComposerControlsMenuInput extends ModelMenuInput {
  thinking: {
    options: { id: string; label: string }[];
    selectedId: string | undefined;
    selectedLabel: string;
    onSelect: (optionId: string) => void;
  } | null;
  mode: AgentModeControlValue | null;
  features: AgentFeature[];
  onSetFeature?: (featureId: string, value: unknown) => void;
}

const MODEL_PAGE = "model";
const THINKING_PAGE = "thinking";
const MODE_PAGE = "mode";
const featurePage = (featureId: string) => `feature:${featureId}`;

export interface ComposerControlsMenu {
  rows: ReactElement;
  pages: MenuPageDefinition[];
  /** The current thinking level's and mode's icons, for the trigger to show beside the model. */
  thinkingIcon: AgentControlIcon | null;
  modeIcon: AgentControlIcon | null;
}

/**
 * The composer's model, thinking, mode, feature and profile controls as one menu: a row per
 * control naming its value, each opening a page of its options. Where menus are native (iOS) this
 * is the phone composer's picker; it reads the same props the sheet does.
 */
/** The selected mode, and its icon where it has one: each row's icon is its current value's. */
function resolveSelectedMode(mode: AgentModeControlValue | null) {
  const selectedMode = mode
    ? (mode.modeOptions.find((option) => option.id === mode.selectedModeId) ?? mode.modeOptions[0])
    : undefined;
  const SelectedModeIcon =
    mode && selectedMode
      ? getAgentModeOptionIcon(mode.provider, selectedMode.id, mode.providerDefinitions)
      : undefined;
  return { selectedMode, SelectedModeIcon };
}

export function useComposerControlsMenu(input: ComposerControlsMenuInput): ComposerControlsMenu {
  const { t } = useTranslation();
  const modelMenu = useModelMenu(input);
  return useMemo(() => {
    const current = input.providers.find((provider) => provider.id === input.selectedProvider);
    const currentRow =
      current?.modelSelection.kind === "models"
        ? current.modelSelection.rows.find((row) => row.modelId === input.selectedModel)
        : undefined;
    const { selectedMode, SelectedModeIcon } = resolveSelectedMode(input.mode);

    const pages: MenuPageDefinition[] = [
      { id: MODEL_PAGE, title: t("modelSelector.model"), content: modelMenu.rows },
      ...modelMenu.pages,
    ];
    const thinkingIds = input.thinking?.options.map((option) => option.id) ?? [];
    if (input.thinking) {
      const { thinking } = input;
      pages.push({
        id: THINKING_PAGE,
        title: t("agentControls.thinking.title"),
        content: (
          <>
            {thinking.options.map((option) => (
              <MenuItem
                key={option.id}
                systemImage={thinkingLevelSymbol(thinkingIds, option.id)}
                selected={option.id === thinking.selectedId}
                onSelect={() => thinking.onSelect(option.id)}
              >
                {option.label}
              </MenuItem>
            ))}
          </>
        ),
      });
    }
    if (input.mode) {
      const { mode } = input;
      pages.push({
        id: MODE_PAGE,
        title: t("agentControls.mode.title"),
        content: (
          <>
            {mode.modeOptions.map((option) => {
              const Icon = getAgentModeOptionIcon(
                mode.provider,
                option.id,
                mode.providerDefinitions,
              );
              return (
                <MenuItem
                  key={option.id}
                  leading={Icon ? <Icon size={16} color="#000" /> : null}
                  selected={option.id === mode.selectedModeId}
                  onSelect={() => mode.onSelectMode(option.id)}
                >
                  {formatAgentModeLabel(option)}
                </MenuItem>
              );
            })}
          </>
        ),
      });
    }
    for (const feature of input.features) {
      if (feature.type !== "select") continue;
      pages.push({
        id: featurePage(feature.id),
        title: feature.label,
        content: (
          <>
            {feature.options.map((option) => (
              <MenuItem
                key={option.id}
                selected={option.id === feature.value}
                onSelect={() => input.onSetFeature?.(feature.id, option.id)}
              >
                {option.label}
              </MenuItem>
            ))}
          </>
        ),
      });
    }
    const rows = (
      <>
        <MenuSubTrigger
          id={MODEL_PAGE}
          value={currentRow?.modelLabel}
          nativeImage={providerMenuImage(input.selectedProvider)}
        >
          {t("modelSelector.model")}
        </MenuSubTrigger>
        {input.thinking ? (
          <MenuSubTrigger
            id={THINKING_PAGE}
            value={input.thinking.selectedLabel}
            systemImage={thinkingLevelSymbol(thinkingIds, input.thinking.selectedId)}
          >
            {t("agentControls.thinking.title")}
          </MenuSubTrigger>
        ) : null}
        {input.mode && selectedMode ? (
          <MenuSubTrigger
            id={MODE_PAGE}
            value={formatAgentModeLabel(selectedMode)}
            leading={SelectedModeIcon ? <SelectedModeIcon size={16} color="#000" /> : null}
            systemImage={SelectedModeIcon ? undefined : "shield"}
          >
            {t("agentControls.mode.title")}
          </MenuSubTrigger>
        ) : null}
        {input.features.map((feature) => {
          const Icon = getAgentFeatureIcon(feature.icon);
          if (feature.type === "toggle") {
            return (
              <MenuItem
                key={feature.id}
                leading={<Icon size={16} color="#000" />}
                selected={feature.value}
                closeOnSelect={false}
                onSelect={() => input.onSetFeature?.(feature.id, !feature.value)}
              >
                {feature.label}
              </MenuItem>
            );
          }
          const selected = feature.options.find((option) => option.id === feature.value);
          return (
            <MenuSubTrigger
              key={feature.id}
              id={featurePage(feature.id)}
              value={selected?.label}
              leading={<Icon size={16} color="#000" />}
            >
              {feature.label}
            </MenuSubTrigger>
          );
        })}
        {modelMenu.profilesRow ? (
          <>
            <MenuSeparator />
            {modelMenu.profilesRow}
          </>
        ) : null}
      </>
    );
    return {
      rows,
      pages,
      thinkingIcon: input.thinking
        ? thinkingLevelIcon(thinkingIds, input.thinking.selectedId)
        : null,
      modeIcon: SelectedModeIcon ?? null,
    };
  }, [input, modelMenu, t]);
}
