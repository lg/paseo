// The menu's rows and pages are built once per change of its input, so their handlers and icons
// are made in place rather than memoized one by one.
/* oxlint-disable react-perf/jsx-no-new-function-as-prop, react-perf/jsx-no-jsx-as-prop */
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import {
  getAgentFeatureIcon,
  getAgentModeOptionIcon,
  type AgentControlIcon,
} from "@/agent-controls/icons";
import { formatAgentModeLabel } from "@/agent-controls/labels";
import {
  readSelectOption,
  readToggleOption,
  type ComposerOptionControls,
} from "@/agent-controls/option-controls";
import { thinkingLevelIcon, thinkingLevelSymbol } from "@/agent-controls/thinking-level";
import { providerMenuImage } from "@/components/provider-icons";
import { useModelMenu, type ModelMenuInput } from "@/components/model-menu";
import {
  MenuItem,
  MenuSeparator,
  MenuSubTrigger,
  type MenuPageDefinition,
} from "@/components/ui/menu";
import type { ThinkingControl } from "./control-items";
import type { AgentModeControlValue } from "./mode-control";

export interface ComposerControlsMenuInput extends ModelMenuInput {
  thinking: ThinkingControl | null;
  mode: AgentModeControlValue | null;
  /** The provider's option controls, absent until the daemon has described them. */
  optionControls: ComposerOptionControls | undefined;
}

const MODEL_PAGE = "model";
const THINKING_PAGE = "thinking";
const MODE_PAGE = "mode";
const optionPage = (key: string) => `option:${key}`;

export interface ComposerControlsMenu {
  rows: ReactElement;
  pages: MenuPageDefinition[];
  /** The current thinking level's and mode's icons, for the trigger to show beside the model. */
  thinkingIcon: AgentControlIcon | null;
  modeIcon: AgentControlIcon | null;
}

/**
 * The composer's model, thinking, mode, option and profile controls as one menu: a row per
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
    const thinkingIds = input.thinking?.options.map((option) => option.id) ?? [];

    const pages: MenuPageDefinition[] = [
      { id: MODEL_PAGE, title: t("modelSelector.model"), content: modelMenu.rows },
      ...modelMenu.pages,
    ];
    if (input.thinking) {
      pages.push({
        id: THINKING_PAGE,
        title: t("agentControls.thinking.title"),
        content: <ThinkingRows thinking={input.thinking} />,
      });
    }
    if (input.mode) {
      pages.push({
        id: MODE_PAGE,
        title: t("agentControls.mode.title"),
        content: <ModeRows mode={input.mode} />,
      });
    }
    pages.push(...optionPages(input.optionControls));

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
            value={input.thinking.displayLabel}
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
        {input.optionControls ? <OptionRows optionControls={input.optionControls} /> : null}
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

/** Each thinking level with its gauge. */
function ThinkingRows({ thinking }: { thinking: ThinkingControl }): ReactElement {
  const ids = thinking.options.map((option) => option.id);
  return (
    <>
      {thinking.options.map((option) => (
        <MenuItem
          key={option.id}
          systemImage={thinkingLevelSymbol(ids, option.id)}
          selected={option.id === thinking.selectedId}
          onSelect={() => thinking.onSelect(option.id)}
        >
          {option.label}
        </MenuItem>
      ))}
    </>
  );
}

function ModeRows({ mode }: { mode: AgentModeControlValue }): ReactElement {
  return (
    <>
      {mode.modeOptions.map((option) => {
        const Icon = getAgentModeOptionIcon(mode.provider, option.id, mode.providerDefinitions);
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
  );
}

/** A page of choices for each of the provider's select controls. */
function optionPages(optionControls: ComposerOptionControls | undefined): MenuPageDefinition[] {
  if (!optionControls) return [];
  const { controls, options, onSetOption } = optionControls;
  return controls.flatMap((control) => {
    if (control.type !== "select") return [];
    const selected = readSelectOption(control, options);
    return [
      {
        id: optionPage(control.key),
        title: control.label,
        content: (
          <>
            {control.choices.map((choice) => (
              <MenuItem
                key={choice.value}
                description={choice.description}
                selected={choice.value === selected}
                onSelect={() => void onSetOption(control.key, choice.value)}
              >
                {choice.label}
              </MenuItem>
            ))}
          </>
        ),
      },
    ];
  });
}

/** The provider's option controls: a toggle is a checked row, a select leads to its page. */
function OptionRows({ optionControls }: { optionControls: ComposerOptionControls }): ReactElement {
  const { controls, options, onSetOption } = optionControls;
  return (
    <>
      {controls.map((control) => {
        const Icon = getAgentFeatureIcon(control.icon);
        if (control.type === "toggle") {
          const on = readToggleOption(control, options);
          return (
            <MenuItem
              key={control.key}
              leading={<Icon size={16} color="#000" />}
              selected={on}
              closeOnSelect={false}
              onSelect={() => void onSetOption(control.key, !on)}
            >
              {control.label}
            </MenuItem>
          );
        }
        const selected = readSelectOption(control, options);
        const choice = control.choices.find((candidate) => candidate.value === selected);
        return (
          <MenuSubTrigger
            key={control.key}
            id={optionPage(control.key)}
            value={choice?.label}
            leading={<Icon size={16} color="#000" />}
          >
            {control.label}
          </MenuSubTrigger>
        );
      })}
    </>
  );
}
