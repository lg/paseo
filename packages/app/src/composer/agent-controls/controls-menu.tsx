// The menu's rows and pages are built once per change of its input, so their handlers and icons
// are made in place rather than memoized one by one.
/* oxlint-disable react-perf/jsx-no-new-function-as-prop, react-perf/jsx-no-jsx-as-prop */
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { getAgentModeOptionIcon, type AgentControlIcon } from "@/agent-controls/icons";
import { formatAgentModeLabel } from "@/agent-controls/labels";
import { providerMenuImage } from "@/components/provider-icons";
import { useModelMenu, type ModelMenuInput } from "@/components/model-menu";
import {
  MenuItem,
  MenuSeparator,
  MenuSubTrigger,
  type MenuPageDefinition,
} from "@/components/ui/menu";
import type { ComposerControlItem } from "./composer-control";
import type { AgentModeControlValue } from "./mode-control";
import type { AgentSheetControls } from "./sheet-home";

export interface ComposerControlsMenuInput extends ModelMenuInput {
  /** Shared control items (thinking, feature toggles/selects/actions, mode) used by the sheet. */
  controls: AgentSheetControls;
}

const MODEL_PAGE = "model";
const MODE_PAGE = "mode";
const controlPage = (id: string) => `control:${id}`;

export interface ComposerControlsMenu {
  rows: ReactElement;
  pages: MenuPageDefinition[];
  /** The current thinking level's and mode's icons, for the trigger to show beside the model. */
  thinkingIcon: AgentControlIcon | null;
  modeIcon: AgentControlIcon | null;
}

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

/**
 * The composer's model, thinking, mode, feature and profile controls as one menu: a row per
 * control naming its value, each opening a page of its options. Reads the same `AgentSheetControls`
 * items the sheet renders so desktop, compact sheet, and native iOS menus stay in sync.
 */
export function useComposerControlsMenu(input: ComposerControlsMenuInput): ComposerControlsMenu {
  const { t } = useTranslation();
  const modelMenu = useModelMenu(input);
  return useMemo(() => {
    const { thinkingItems, featureItems, modeControl } = input.controls;
    const current = input.providers.find((provider) => provider.id === input.selectedProvider);
    const currentRow =
      current?.modelSelection.kind === "models"
        ? current.modelSelection.rows.find((row) => row.modelId === input.selectedModel)
        : undefined;
    const { selectedMode, SelectedModeIcon } = resolveSelectedMode(modeControl);
    const allControlItems = [...thinkingItems, ...featureItems];

    const pages: MenuPageDefinition[] = [
      { id: MODEL_PAGE, title: t("modelSelector.model"), content: modelMenu.rows },
      ...modelMenu.pages,
      ...controlItemPages(allControlItems),
    ];
    if (modeControl) {
      pages.push({
        id: MODE_PAGE,
        title: t("agentControls.mode.title"),
        content: <ModeRows mode={modeControl} />,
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
        <ControlItemRows items={thinkingItems} />
        {modeControl && selectedMode ? (
          <MenuSubTrigger
            id={MODE_PAGE}
            value={formatAgentModeLabel(selectedMode)}
            leading={SelectedModeIcon ? <SelectedModeIcon size={16} color="#000" /> : null}
            systemImage={SelectedModeIcon ? undefined : "shield"}
          >
            {t("agentControls.mode.title")}
          </MenuSubTrigger>
        ) : null}
        <ControlItemRows items={featureItems} />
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
      thinkingIcon: thinkingItems[0]?.icon ?? null,
      modeIcon: SelectedModeIcon ?? null,
    };
  }, [input, modelMenu, t]);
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

/** A page of choices for each select `ComposerControlItem`. */
function controlItemPages(items: readonly ComposerControlItem[]): MenuPageDefinition[] {
  return items.flatMap((item) => {
    if (item.type !== "select") return [];
    return [
      {
        id: controlPage(item.id),
        title: item.title,
        content: (
          <>
            {item.choices.map((choice) => (
              <MenuItem
                key={choice.value}
                systemImage={choice.systemImage}
                description={choice.description}
                selected={choice.value === item.value}
                onSelect={() => void item.onChange(choice.value)}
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

/** Renders `ComposerControlItem`s as menu rows: toggle -> checked row, select -> submenu, action -> row. */
function ControlItemRows({ items }: { items: readonly ComposerControlItem[] }): ReactElement {
  return (
    <>
      {items.map((item) => {
        const Icon = item.icon;
        if (item.type === "toggle") {
          return (
            <MenuItem
              key={item.id}
              leading={<Icon size={16} color="#000" />}
              selected={item.value}
              closeOnSelect={false}
              onSelect={() => void item.onChange(!item.value)}
            >
              {item.title}
            </MenuItem>
          );
        }
        if (item.type === "action") {
          return (
            <MenuItem
              key={item.id}
              leading={<Icon size={16} color="#000" />}
              onSelect={() => void item.onPress()}
            >
              {item.title}
            </MenuItem>
          );
        }
        const selectedChoice = item.choices.find((choice) => choice.value === item.value);
        return (
          <MenuSubTrigger
            key={item.id}
            id={controlPage(item.id)}
            value={selectedChoice?.label ?? item.valueLabel}
            systemImage={selectedChoice?.systemImage}
            leading={selectedChoice?.systemImage ? undefined : <Icon size={16} color="#000" />}
          >
            {item.title}
          </MenuSubTrigger>
        );
      })}
    </>
  );
}
