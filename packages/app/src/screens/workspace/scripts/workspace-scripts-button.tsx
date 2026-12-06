import { useCallback, useMemo, type ReactElement } from "react";
import type { GestureResponderEvent } from "react-native";
import { Pressable, Text, View } from "react-native";
import {
  ChevronDown,
  Copy,
  Eye,
  Play,
  RotateCw,
  Square,
  SquareTerminal,
} from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useDropdownMenuClose,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { MENU_ITEM_HEIGHT } from "@/components/ui/menu/menu-geometry";
import type {
  WorkspaceScriptLinkKind,
  WorkspaceScriptLinkTarget,
} from "@/utils/workspace-script-links";
import type { Theme } from "@/styles/theme";
import { HEADER_CONTROL_HEIGHT } from "@/components/ui/control-geometry";
import { extraMutedIconColorMapping } from "@/components/ui/icon-color";
import { ExitCodeBadge, routeLabelKey, ScriptIcon } from "./script-marks";
import { useWorkspaceScriptsMenuPages } from "./workspace-scripts-menu-pages";
import { NATIVE_MENUS } from "@/components/ui/menu";
import { scriptToneColorMapping } from "./script-status";
import {
  buildWorkspaceScriptControlModel,
  type WorkspaceScriptActionKind,
  type WorkspaceScriptActions,
} from "./use-workspace-script-actions";

type RowActionIcon = "copy" | "open" | "restart" | "start" | "stop" | "terminal";

interface WorkspaceScriptsButtonProps {
  actions: WorkspaceScriptActions;
  scripts: WorkspaceDescriptor["scripts"];
  liveTerminalIds?: readonly string[];
  onViewTerminal?: (terminalId: string) => void;
  onOpenUrlInBrowserTab?: (url: string) => void;
  hideLabels?: boolean;
}

const ThemedPlay = withUnistyles(Play);
const ThemedSquareTerminal = withUnistyles(SquareTerminal);
const ThemedChevronDown = withUnistyles(ChevronDown);
const ThemedEye = withUnistyles(Eye);
const ThemedCopy = withUnistyles(Copy);
const ThemedRotateCw = withUnistyles(RotateCw);
const ThemedSquare = withUnistyles(Square);

const foregroundColorMapping = (theme: Theme) => ({
  color: theme.colors.foreground,
});
const mutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});
const playFillTransparent = { fill: "transparent" };

interface ScriptRowActionButtonProps {
  accessibilityLabel: string;
  disabled?: boolean;
  icon: RowActionIcon;
  onPress: () => void;
  testID: string;
  tooltipLabel: string;
}

function RowActionIconElement({
  hovered,
  icon,
}: {
  hovered?: boolean;
  icon: RowActionIcon;
}): ReactElement {
  const colorMapping = hovered ? foregroundColorMapping : mutedColorMapping;
  switch (icon) {
    case "copy":
      return <ThemedCopy size={11} uniProps={colorMapping} />;
    case "open":
      return <ThemedEye size={12} uniProps={colorMapping} />;
    case "restart":
      return <ThemedRotateCw size={11} uniProps={colorMapping} />;
    case "start":
      return <ThemedPlay size={11} uniProps={colorMapping} {...playFillTransparent} />;
    case "stop":
      return <ThemedSquare size={11} uniProps={colorMapping} />;
    case "terminal":
      return <ThemedSquareTerminal size={12} uniProps={colorMapping} />;
  }
}

function ScriptRowActionButton({
  accessibilityLabel,
  disabled,
  icon,
  onPress,
  testID,
  tooltipLabel,
}: ScriptRowActionButtonProps): ReactElement {
  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      onPress();
    },
    [onPress],
  );

  const renderChildren = useCallback(
    ({ hovered }: { hovered?: boolean }) => <RowActionIconElement hovered={hovered} icon={icon} />,
    [icon],
  );

  return (
    <Tooltip delayDuration={250} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger asChild triggerRefProp="ref">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          testID={testID}
          hitSlop={6}
          disabled={disabled}
          onPress={handlePress}
          style={styles.iconActionButton}
        >
          {renderChildren}
        </Pressable>
      </TooltipTrigger>
      <TooltipContent testID={`${testID}-tooltip`} side="top" align="center" offset={8}>
        <Text style={styles.tooltipText}>{tooltipLabel}</Text>
      </TooltipContent>
    </Tooltip>
  );
}

interface ServiceLinkRowProps {
  selectedTarget: WorkspaceScriptLinkTarget;
  targets: WorkspaceScriptLinkTarget[];
  scriptName: string;
  onSelectKind: (kind: WorkspaceScriptLinkKind) => void;
  onCopy: () => void;
}

function ServiceRouteOption({
  scriptName,
  selectedKind,
  target,
  onSelect,
}: {
  scriptName: string;
  selectedKind: WorkspaceScriptLinkKind;
  target: WorkspaceScriptLinkTarget;
  onSelect: (kind: WorkspaceScriptLinkKind) => void;
}): ReactElement {
  const { t } = useTranslation();
  const handleSelect = useCallback(() => onSelect(target.kind), [onSelect, target.kind]);
  return (
    <DropdownMenuItem
      testID={`workspace-scripts-route-${scriptName}-${target.kind}`}
      selected={target.kind === selectedKind}
      showSelectedCheck
      description={target.label}
      onSelect={handleSelect}
    >
      {t(routeLabelKey(target.kind))}
    </DropdownMenuItem>
  );
}

function ServiceRouteTriggerContent({
  hovered,
  label,
}: {
  hovered: boolean;
  label: string;
}): ReactElement {
  return (
    <>
      <View style={styles.routeSelectorButton}>
        <ThemedChevronDown
          size={14}
          uniProps={hovered ? foregroundColorMapping : mutedColorMapping}
        />
      </View>
      <Text
        style={hovered ? [styles.hostLabel, styles.hostLabelActive] : styles.hostLabel}
        numberOfLines={1}
      >
        {label}
      </Text>
    </>
  );
}

function ServiceRouteSelector({
  scriptName,
  selectedTarget,
  targets,
  onSelect,
}: {
  scriptName: string;
  selectedTarget: WorkspaceScriptLinkTarget;
  targets: WorkspaceScriptLinkTarget[];
  onSelect: (kind: WorkspaceScriptLinkKind) => void;
}): ReactElement {
  const { t } = useTranslation();
  const accessibilityLabel = t("workspace.scripts.accessibility.chooseUrl", { scriptName });

  return (
    <DropdownMenu>
      <Tooltip delayDuration={250} enabledOnDesktop enabledOnMobile={false}>
        <TooltipTrigger asChild triggerRefProp="ref">
          <View collapsable={false} style={styles.routeSelectorFrame}>
            <DropdownMenuTrigger
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
              testID={`workspace-scripts-route-${scriptName}`}
              hitSlop={6}
              style={styles.routeSelectorTrigger}
            >
              {({ hovered }) => (
                <ServiceRouteTriggerContent hovered={hovered} label={selectedTarget.label} />
              )}
            </DropdownMenuTrigger>
          </View>
        </TooltipTrigger>
        <TooltipContent
          testID={`workspace-scripts-route-${scriptName}-tooltip`}
          side="top"
          align="center"
          offset={8}
        >
          <Text style={styles.tooltipText}>{t("workspace.scripts.actions.chooseUrl")}</Text>
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="bottom" align="end" minWidth={220} maxWidth={280}>
        {targets.map((target) => (
          <ServiceRouteOption
            key={target.kind}
            scriptName={scriptName}
            selectedKind={selectedTarget.kind}
            target={target}
            onSelect={onSelect}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ServiceLinkRow({
  selectedTarget,
  targets,
  scriptName,
  onSelectKind,
  onCopy,
}: ServiceLinkRowProps): ReactElement {
  const { t } = useTranslation();
  const { label } = selectedTarget;

  return (
    <View style={styles.hostRow}>
      {targets.length > 1 ? (
        <ServiceRouteSelector
          scriptName={scriptName}
          selectedTarget={selectedTarget}
          targets={targets}
          onSelect={onSelectKind}
        />
      ) : (
        <View style={styles.routeDisplay}>
          <View style={styles.routeSelectorButton} />
          <Text style={styles.hostLabel} numberOfLines={1}>
            {label}
          </Text>
        </View>
      )}
      <ScriptRowActionButton
        accessibilityLabel={t("workspace.scripts.accessibility.copyUrl", { scriptName })}
        testID={`workspace-scripts-copy-${scriptName}`}
        icon="copy"
        onPress={onCopy}
        tooltipLabel={t("workspace.scripts.actions.copyUrl")}
      />
    </View>
  );
}

const ROW_ACTION_PRESENTATION: Record<
  Exclude<WorkspaceScriptActionKind, "copy">,
  {
    icon: RowActionIcon;
    testIDSegment: string;
    accessibilityKey: string;
    tooltipKey: string;
  }
> = {
  open: {
    icon: "open",
    testIDSegment: "open",
    accessibilityKey: "workspace.scripts.accessibility.openService",
    tooltipKey: "workspace.scripts.actions.openService",
  },
  view: {
    icon: "terminal",
    testIDSegment: "view",
    accessibilityKey: "workspace.scripts.accessibility.viewTerminal",
    tooltipKey: "workspace.scripts.actions.view",
  },
  restart: {
    icon: "restart",
    testIDSegment: "restart",
    accessibilityKey: "workspace.scripts.accessibility.restartScript",
    tooltipKey: "workspace.scripts.actions.restart",
  },
  stop: {
    icon: "stop",
    testIDSegment: "stop",
    accessibilityKey: "workspace.scripts.accessibility.stopScript",
    tooltipKey: "workspace.scripts.actions.stop",
  },
  run: {
    icon: "start",
    testIDSegment: "start",
    accessibilityKey: "workspace.scripts.accessibility.runScript",
    tooltipKey: "workspace.scripts.actions.run",
  },
};

interface ScriptRowProps {
  script: WorkspaceDescriptor["scripts"][number];
  liveTerminalIdSet: Set<string>;
  actions: WorkspaceScriptActions;
  onViewTerminal?: (terminalId: string) => void;
  onOpenUrlInBrowserTab?: (url: string) => void;
}

function ScriptRow({
  script,
  liveTerminalIdSet,
  actions,
  onViewTerminal,
  onOpenUrlInBrowserTab,
}: ScriptRowProps): ReactElement {
  const { t } = useTranslation();
  const closeMenu = useDropdownMenuClose();
  const model = useMemo(
    () =>
      buildWorkspaceScriptControlModel({
        script,
        actions,
        liveTerminalIdSet,
        onViewTerminal,
        onOpenUrlInBrowserTab,
        onCloseMenu: closeMenu,
      }),
    [actions, closeMenu, liveTerminalIdSet, onOpenUrlInBrowserTab, onViewTerminal, script],
  );
  const showExitBadge = !model.isRunning && model.exitCode !== null;
  const copyAction = model.actions.find((item) => item.kind === "copy") ?? null;
  const headerActions = model.actions.filter(
    (item): item is typeof item & { kind: Exclude<WorkspaceScriptActionKind, "copy"> } =>
      item.kind !== "copy",
  );

  const scriptNameStyle = useMemo(
    () => (model.isRunning ? [styles.scriptName, styles.scriptNameActive] : styles.scriptName),
    [model.isRunning],
  );

  return (
    <View
      testID={`workspace-scripts-item-${model.scriptName}`}
      accessibilityLabel={t("workspace.scripts.accessibility.script", {
        scriptName: model.scriptName,
      })}
    >
      <View style={styles.scriptHeader}>
        <ScriptIcon script={script} size={14} />
        <Text style={scriptNameStyle} numberOfLines={1}>
          {model.scriptName}
        </Text>
        {showExitBadge && model.exitCode !== null ? <ExitCodeBadge code={model.exitCode} /> : null}
        <View style={styles.spacer} />
        {headerActions.map((item) => {
          const presentation = ROW_ACTION_PRESENTATION[item.kind];
          return (
            <ScriptRowActionButton
              key={item.kind}
              accessibilityLabel={t(presentation.accessibilityKey, {
                scriptName: model.scriptName,
              })}
              testID={`workspace-scripts-${presentation.testIDSegment}-${model.scriptName}`}
              disabled={item.disabled}
              icon={presentation.icon}
              onPress={item.run}
              tooltipLabel={t(presentation.tooltipKey)}
            />
          );
        })}
      </View>
      {model.selectedLink && copyAction ? (
        <View style={styles.hostList}>
          <ServiceLinkRow
            selectedTarget={model.selectedLink}
            targets={model.linkTargets}
            scriptName={model.scriptName}
            onSelectKind={actions.selectRoute}
            onCopy={copyAction.run}
          />
        </View>
      ) : null}
    </View>
  );
}

/**
 * The header's Scripts button. Its popover lists each script with its controls in the row; where
 * menus are native (iOS) the same actions open as the compact menu's script pages instead, since
 * a native menu can't hold those rows.
 */
export function WorkspaceScriptsButton(props: WorkspaceScriptsButtonProps): ReactElement | null {
  return NATIVE_MENUS ? <NativeScriptsButton {...props} /> : <ScriptsPopoverButton {...props} />;
}

function NativeScriptsButton({
  actions,
  scripts,
  liveTerminalIds = NO_TERMINALS,
  onViewTerminal,
  onOpenUrlInBrowserTab,
  hideLabels,
}: WorkspaceScriptsButtonProps): ReactElement | null {
  const { t } = useTranslation();
  const menu = useWorkspaceScriptsMenuPages({
    actions,
    scripts,
    liveTerminalIds,
    onViewTerminal: onViewTerminal ?? noop,
    onOpenUrlInBrowserTab: onOpenUrlInBrowserTab ?? noop,
  });
  if (scripts.length === 0) return null;
  return (
    <View style={styles.row}>
      <View style={styles.splitButton}>
        <DropdownMenu>
          <DropdownMenuTrigger
            testID="workspace-scripts-button"
            style={styles.splitButtonPrimary}
            accessibilityRole="button"
            accessibilityLabel={t("workspace.scripts.accessibility.trigger")}
          >
            <ScriptsTriggerContent scripts={scripts} hideLabels={hideLabels} />
          </DropdownMenuTrigger>
          <DropdownMenuContent pages={menu.pages}>{menu.list}</DropdownMenuContent>
        </DropdownMenu>
      </View>
    </View>
  );
}

const NO_TERMINALS: string[] = [];

function noop() {}

function ScriptsTriggerContent({
  scripts,
  hideLabels,
}: {
  scripts: WorkspaceDescriptor["scripts"];
  hideLabels?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  // The trigger only says whether anything runs; health is for the rows inside.
  const hasAnyRunning = scripts.some((s) => s.lifecycle === "running");
  const triggerPlayMapping = scriptToneColorMapping(hasAnyRunning ? "running" : "idle");
  return (
    <View style={styles.splitButtonContent}>
      <ThemedPlay size={14} uniProps={triggerPlayMapping} {...playFillTransparent} />
      {!hideLabels && <Text style={styles.splitButtonText}>{t("workspace.scripts.title")}</Text>}
      <ThemedChevronDown size={16} uniProps={extraMutedIconColorMapping} />
    </View>
  );
}

function ScriptsPopoverButton({
  actions,
  scripts,
  liveTerminalIds = [],
  onViewTerminal,
  onOpenUrlInBrowserTab,
  hideLabels,
}: WorkspaceScriptsButtonProps): ReactElement | null {
  const { t } = useTranslation();
  const liveTerminalIdSet = useMemo(() => new Set(liveTerminalIds), [liveTerminalIds]);

  const triggerStyle = useCallback(
    ({ hovered, pressed, open }: { hovered: boolean; pressed: boolean; open: boolean }) => [
      styles.splitButtonPrimary,
      (hovered || pressed || open) && styles.splitButtonPrimaryHovered,
    ],
    [],
  );

  if (scripts.length === 0) {
    return null;
  }

  return (
    <View style={styles.row}>
      <View style={styles.splitButton}>
        <DropdownMenu>
          <DropdownMenuTrigger
            testID="workspace-scripts-button"
            style={triggerStyle}
            accessibilityRole="button"
            accessibilityLabel={t("workspace.scripts.accessibility.trigger")}
          >
            <ScriptsTriggerContent scripts={scripts} hideLabels={hideLabels} />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            minWidth={200}
            maxWidth={280}
            testID="workspace-scripts-menu"
          >
            {scripts.map((script) => (
              <ScriptRow
                key={script.scriptName}
                script={script}
                liveTerminalIdSet={liveTerminalIdSet}
                actions={actions}
                onViewTerminal={onViewTerminal}
                onOpenUrlInBrowserTab={onOpenUrlInBrowserTab}
              />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    flexShrink: 0,
  },
  splitButton: {
    height: HEADER_CONTROL_HEIGHT,
    flexDirection: "row",
    alignItems: "stretch",
    borderRadius: theme.borderRadius.md,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.borderAccent,
    overflow: "hidden",
  },
  splitButtonPrimary: {
    paddingHorizontal: {
      xs: theme.spacing[3],
      md: theme.spacing[2],
    },
    justifyContent: "center",
  },
  splitButtonPrimaryHovered: {
    backgroundColor: theme.colors.surface2,
  },
  splitButtonText: {
    fontSize: theme.fontSize.base,
    lineHeight: theme.fontSize.base * 1.5,
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.normal,
  },
  splitButtonContent: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: {
      xs: theme.spacing[1.5],
      md: theme.spacing[1],
    },
    minHeight: theme.fontSize.base * 1.5,
  },
  scriptHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    minHeight: MENU_ITEM_HEIGHT,
  },
  scriptName: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
    lineHeight: 18,
    flexShrink: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
  },
  scriptNameActive: {
    color: theme.colors.foreground,
  },
  spacer: {
    flex: 1,
    minWidth: 0,
  },
  hostList: {
    marginTop: 2,
    paddingHorizontal: theme.spacing[3],
  },
  hostRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingVertical: 2,
    minHeight: 18,
  },
  routeDisplay: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  hostLabel: {
    flexShrink: 1,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    color: theme.colors.foregroundMuted,
  },
  hostLabelActive: {
    color: theme.colors.foreground,
  },
  iconActionButton: {
    padding: 2,
  },
  routeSelectorButton: {
    width: 14,
    height: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  routeSelectorFrame: {
    flex: 1,
    minWidth: 0,
  },
  routeSelectorTrigger: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    minWidth: 0,
  },
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
}));
