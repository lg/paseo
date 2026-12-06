import { useCallback, useMemo, type ReactElement, type ReactNode } from "react";
import { View } from "react-native";
import { Copy, Eye, Play, RotateCw, Square, SquareTerminal } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSubTrigger,
  type MenuPageDefinition,
} from "@/components/ui/dropdown-menu";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import type {
  WorkspaceScriptLinkKind,
  WorkspaceScriptLinkTarget,
} from "@/utils/workspace-script-links";
import { ExitCodeBadge, routeLabelKey, ScriptIcon } from "./script-marks";
import { scriptToneColorMapping, summarizeScripts, type ScriptsSummary } from "./script-status";
import {
  buildWorkspaceScriptControlModel,
  type WorkspaceScriptActionItem,
  type WorkspaceScriptActionKind,
  type WorkspaceScriptActions,
} from "./use-workspace-script-actions";

type WorkspaceScript = WorkspaceDescriptor["scripts"][number];

const ThemedPlay = withUnistyles(Play);
const ThemedEye = withUnistyles(Eye);
const ThemedSquareTerminal = withUnistyles(SquareTerminal);
const ThemedCopy = withUnistyles(Copy);
const ThemedRotateCw = withUnistyles(RotateCw);
const ThemedSquare = withUnistyles(Square);

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const playFillTransparent = { fill: "transparent" };

const ROW_ICON_SIZE = 16;
const TRAILING_ICON_SIZE = 14;

const OPEN_SERVICE_ICON = <ThemedEye size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />;
const VIEW_TERMINAL_ICON = (
  <ThemedSquareTerminal size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />
);
const COPY_URL_ICON = <ThemedCopy size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />;
const RESTART_ICON = <ThemedRotateCw size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />;
const STOP_ICON = <ThemedSquare size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />;
const RUN_ICON = (
  <ThemedPlay size={ROW_ICON_SIZE} uniProps={mutedColorMapping} {...playFillTransparent} />
);

const SCRIPTS_PAGE_ID = "workspace-scripts";

function scriptPageId(scriptName: string): string {
  return `${SCRIPTS_PAGE_ID}/${scriptName}`;
}

export interface UseWorkspaceScriptsMenuPagesInput {
  actions: WorkspaceScriptActions;
  scripts: WorkspaceDescriptor["scripts"];
  liveTerminalIds: readonly string[];
  onViewTerminal: (terminalId: string) => void;
  onOpenUrlInBrowserTab: (url: string) => void;
}

export interface WorkspaceScriptsMenuPages {
  /** The root row that leads to the scripts page. Null when the workspace has no scripts. */
  trigger: ReactElement | null;
  pages: MenuPageDefinition[];
  /** The list of scripts, for a menu that is only scripts. Each script's row opens its page. */
  list: ReactNode;
  /** A running service reports unhealthy, so the menu's own trigger should say so. */
  needsAttention: boolean;
}

/**
 * Workspace scripts as pages of a sheet menu: a Scripts row on the root, a page listing every
 * script, and one page per script.
 *
 * Every script gets a page whether or not it runs, so stopping one from its own page flips that
 * page to its stopped state instead of pulling it out from under the user.
 *
 * The workspace screen owns the actions so a restart finishes across menu and header changes.
 */
export function useWorkspaceScriptsMenuPages({
  actions,
  scripts,
  liveTerminalIds,
  onViewTerminal,
  onOpenUrlInBrowserTab,
}: UseWorkspaceScriptsMenuPagesInput): WorkspaceScriptsMenuPages {
  const { t } = useTranslation();
  const summary = useMemo(() => summarizeScripts(scripts), [scripts]);

  const trigger = useMemo(
    () => (scripts.length === 0 ? null : <ScriptsMenuTrigger summary={summary} />),
    [scripts.length, summary],
  );

  const pages = useMemo<MenuPageDefinition[]>(() => {
    if (scripts.length === 0) return [];
    const liveTerminalIdSet = new Set(liveTerminalIds);
    return [
      {
        id: SCRIPTS_PAGE_ID,
        title: t("workspace.scripts.title"),
        content: <ScriptsPage scripts={scripts} actions={actions} />,
      },
      ...scripts.map((script) => ({
        id: scriptPageId(script.scriptName),
        title: script.scriptName,
        content: (
          <ScriptPage
            script={script}
            actions={actions}
            liveTerminalIdSet={liveTerminalIdSet}
            onViewTerminal={onViewTerminal}
            onOpenUrlInBrowserTab={onOpenUrlInBrowserTab}
          />
        ),
      })),
    ];
  }, [actions, liveTerminalIds, onOpenUrlInBrowserTab, onViewTerminal, scripts, t]);

  const list = pages.find((page) => page.id === SCRIPTS_PAGE_ID)?.content ?? null;
  return { trigger, pages, list, needsAttention: summary.tone === "unhealthy" };
}

/** The root row: ▶ in the colour of the whole set, and what is running as its value. */
function ScriptsMenuTrigger({ summary }: { summary: ScriptsSummary }): ReactElement {
  const { t } = useTranslation();
  const leading = useMemo(
    () => (
      <ThemedPlay
        size={ROW_ICON_SIZE}
        uniProps={scriptToneColorMapping(summary.tone)}
        {...playFillTransparent}
      />
    ),
    [summary.tone],
  );
  const [onlyRunning] = summary.running;
  const value =
    summary.running.length > 1
      ? t("workspace.scripts.states.runningCount", { count: summary.running.length })
      : onlyRunning;
  return (
    <DropdownMenuSubTrigger
      id={SCRIPTS_PAGE_ID}
      value={value}
      leading={leading}
      testID="workspace-header-scripts"
    >
      {t("workspace.scripts.title")}
    </DropdownMenuSubTrigger>
  );
}

function ScriptsPage({
  scripts,
  actions,
}: {
  scripts: WorkspaceDescriptor["scripts"];
  actions: WorkspaceScriptActions;
}): ReactElement {
  return (
    <>
      {scripts.map((script) =>
        script.lifecycle === "running" ? (
          <RunningScriptRow key={script.scriptName} script={script} />
        ) : (
          <StoppedScriptRow key={script.scriptName} script={script} actions={actions} />
        ),
      )}
    </>
  );
}

function RunningScriptRow({ script }: { script: WorkspaceScript }): ReactElement {
  const { t } = useTranslation();
  const leading = useMemo(() => <ScriptIcon script={script} size={ROW_ICON_SIZE} />, [script]);
  return (
    <DropdownMenuSubTrigger
      id={scriptPageId(script.scriptName)}
      value={t("workspace.scripts.states.running")}
      leading={leading}
      testID={`workspace-scripts-row-${script.scriptName}`}
    >
      {script.scriptName}
    </DropdownMenuSubTrigger>
  );
}

/** Pressing a stopped script runs it. Starting opens its terminal tab, so the sheet closes. */
function StoppedScriptRow({
  script,
  actions,
}: {
  script: WorkspaceScript;
  actions: WorkspaceScriptActions;
}): ReactElement {
  const { start } = actions;
  const handleSelect = useCallback(() => start(script.scriptName), [start, script.scriptName]);
  const exitCode = script.exitCode ?? null;
  const leading = useMemo(() => <ScriptIcon script={script} size={ROW_ICON_SIZE} />, [script]);
  const trailing = useMemo(
    () => (
      <View style={styles.trailing}>
        {exitCode === null ? null : <ExitCodeBadge code={exitCode} />}
        <ThemedPlay
          size={TRAILING_ICON_SIZE}
          uniProps={mutedColorMapping}
          {...playFillTransparent}
        />
      </View>
    ),
    [exitCode],
  );
  return (
    <DropdownMenuItem
      leading={leading}
      trailing={trailing}
      disabled={actions.isStartPending}
      onSelect={handleSelect}
      testID={`workspace-scripts-row-${script.scriptName}`}
    >
      {script.scriptName}
    </DropdownMenuItem>
  );
}

const SCRIPT_ACTION_ICONS: Record<WorkspaceScriptActionKind, ReactElement> = {
  open: OPEN_SERVICE_ICON,
  view: VIEW_TERMINAL_ICON,
  copy: COPY_URL_ICON,
  restart: RESTART_ICON,
  stop: STOP_ICON,
  run: RUN_ICON,
};

const SCRIPT_ACTION_LABEL_KEYS = {
  open: "workspace.scripts.actions.openService",
  view: "workspace.scripts.actions.view",
  copy: "workspace.scripts.actions.copyUrl",
  restart: "workspace.scripts.actions.restart",
  stop: "workspace.scripts.actions.stop",
  run: "workspace.scripts.actions.run",
} as const satisfies Record<WorkspaceScriptActionKind, string>;

interface ScriptPageProps {
  script: WorkspaceScript;
  actions: WorkspaceScriptActions;
  liveTerminalIdSet: ReadonlySet<string>;
  onViewTerminal: (terminalId: string) => void;
  onOpenUrlInBrowserTab: (url: string) => void;
}

/**
 * Rows rendered from the centralized `buildWorkspaceScriptControlModel` so desktop and mobile/iOS
 * expose the same script actions. Stop and route selection keep the page open so their result shows.
 */
function ScriptPage({
  script,
  actions,
  liveTerminalIdSet,
  onViewTerminal,
  onOpenUrlInBrowserTab,
}: ScriptPageProps): ReactElement {
  const model = useMemo(
    () =>
      buildWorkspaceScriptControlModel({
        script,
        actions,
        liveTerminalIdSet,
        onViewTerminal,
        onOpenUrlInBrowserTab,
      }),
    [actions, liveTerminalIdSet, onOpenUrlInBrowserTab, onViewTerminal, script],
  );
  const stoppedExitTrailing = useMemo(
    () =>
      !model.isRunning && model.exitCode !== null ? <ExitCodeBadge code={model.exitCode} /> : null,
    [model.exitCode, model.isRunning],
  );

  return (
    <>
      {model.actions.map((item) => (
        <ScriptActionMenuRow
          key={item.kind}
          scriptName={model.scriptName}
          item={item}
          trailing={item.kind === "run" ? stoppedExitTrailing : undefined}
        />
      ))}
      {model.selectedLink && model.linkTargets.length > 1 ? (
        <>
          <DropdownMenuSeparator />
          {model.linkTargets.map((target) => (
            <ServiceRouteOption
              key={target.kind}
              scriptName={model.scriptName}
              target={target}
              selected={target.kind === model.selectedLink?.kind}
              onSelect={actions.selectRoute}
            />
          ))}
        </>
      ) : null}
    </>
  );
}

function ScriptActionMenuRow({
  scriptName,
  item,
  trailing,
}: {
  scriptName: string;
  item: WorkspaceScriptActionItem;
  trailing?: ReactElement | null;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <DropdownMenuItem
      leading={SCRIPT_ACTION_ICONS[item.kind]}
      trailing={trailing}
      description={item.description}
      disabled={item.disabled}
      closeOnSelect={item.closesMenu}
      onSelect={item.run}
      testID={`workspace-script-${scriptName}-${item.kind}`}
    >
      {t(SCRIPT_ACTION_LABEL_KEYS[item.kind])}
    </DropdownMenuItem>
  );
}

/** A pick-one URL route. Choosing one keeps the page open so the check moves under the thumb. */
function ServiceRouteOption({
  scriptName,
  target,
  selected,
  onSelect,
}: {
  scriptName: string;
  target: WorkspaceScriptLinkTarget;
  selected: boolean;
  onSelect: (kind: WorkspaceScriptLinkKind) => void;
}): ReactElement {
  const { t } = useTranslation();
  const handleSelect = useCallback(() => onSelect(target.kind), [onSelect, target.kind]);
  return (
    <DropdownMenuItem
      selected={selected}
      showSelectedCheck
      description={target.label}
      closeOnSelect={false}
      onSelect={handleSelect}
      testID={`workspace-script-${scriptName}-route-${target.kind}`}
    >
      {t(routeLabelKey(target.kind))}
    </DropdownMenuItem>
  );
}

const styles = StyleSheet.create((theme) => ({
  trailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
  },
}));
