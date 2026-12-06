import { Fragment, useMemo, type ReactElement } from "react";
import type { TFunction } from "i18next";
import { withUnistyles } from "react-native-unistyles";
import {
  AppWindow,
  ArrowRightToLine,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  FilePlus,
  FileText,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  FolderTree,
  MessageSquarePlus,
  Pencil,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";
import type { WorkspaceFileActionId, WorkspaceFileCommands } from "@/workspace/file-actions";

const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const destructiveColorMapping = (theme: Theme) => ({ color: theme.colors.destructive });
type FileActionGroup = "create" | "open" | "reference" | "manage" | "destructive";

const FILE_ACTION_GROUP_ORDER: readonly FileActionGroup[] = [
  "create",
  "open",
  "reference",
  "manage",
  "destructive",
];

interface FileAction {
  key: string;
  group: FileActionGroup;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  destructive?: boolean;
  separatorBefore?: boolean;
  testID?: string;
}

interface WorkspaceFileActionMeta {
  key: string;
  group: FileActionGroup;
  order: number;
  icon: LucideIcon;
  requiresExistingFile?: boolean;
  requiresRevealInFiles?: boolean;
  label: (t: TFunction, revealTargetName: string | null) => string;
}

const WORKSPACE_FILE_ACTION_META: Record<WorkspaceFileActionId, WorkspaceFileActionMeta> = {
  "open-in-default-app": {
    key: "open-in-default-app",
    group: "open",
    order: 0,
    icon: AppWindow,
    requiresExistingFile: true,
    label: (t) => t("workspace.fileActions.openInDefaultApp"),
  },
  "reveal-in-files": {
    key: "reveal-in-files",
    group: "open",
    order: 1,
    icon: FolderTree,
    requiresExistingFile: true,
    requiresRevealInFiles: true,
    label: (t) => t("workspace.fileActions.revealInFiles"),
  },
  "copy-path": {
    key: "copy-path",
    group: "reference",
    order: 0,
    icon: Copy,
    label: (t) => t("workspace.fileActions.copyPath"),
  },
  "copy-relative-path": {
    key: "copy-relative-path",
    group: "reference",
    order: 1,
    icon: Copy,
    label: (t) => t("workspace.fileActions.copyRelativePath"),
  },
  "reveal-in-file-manager": {
    key: "reveal",
    group: "reference",
    order: 2,
    icon: FolderOpen,
    label: (t, revealTargetName) =>
      t("workspace.fileActions.revealIn", { target: revealTargetName ?? "" }),
  },
  download: {
    key: "download",
    group: "reference",
    order: 3,
    icon: Download,
    requiresExistingFile: true,
    label: (t) => t("workspace.fileActions.download"),
  },
};

function optionalFileAction(
  available: boolean,
  onSelect: (() => void) | undefined,
  action: Omit<FileAction, "onSelect">,
): FileAction | null {
  return available && onSelect ? { ...action, onSelect } : null;
}

function buildWorkspaceFileActions(input: {
  fileActions: WorkspaceFileCommands | undefined;
  filePath: string | undefined;
  fileKind: "file" | "directory";
  fileExists: boolean;
  includeRevealInFiles: boolean;
  t: TFunction;
}): FileAction[] {
  const { fileActions, filePath, fileKind, fileExists, includeRevealInFiles, t } = input;
  if (!fileActions || !filePath) {
    return [];
  }
  const collected: Array<{ action: FileAction; order: number }> = [];
  for (const entry of fileActions.actionsFor(filePath, fileKind)) {
    const meta = WORKSPACE_FILE_ACTION_META[entry.id];
    if (meta.requiresExistingFile && !fileExists) {
      continue;
    }
    if (meta.requiresRevealInFiles && !includeRevealInFiles) {
      continue;
    }
    collected.push({
      order: meta.order,
      action: {
        key: meta.key,
        group: meta.group,
        label: meta.label(t, fileActions.revealTargetName),
        icon: meta.icon,
        onSelect: entry.run,
      },
    });
  }
  collected.sort((left, right) => left.order - right.order);
  return collected.map((item) => item.action);
}

interface FileActionsContextMenuContentProps {
  fileKind: "file" | "directory";
  fileExists?: boolean;
  fileActions?: WorkspaceFileCommands;
  filePath?: string;
  /** Only for a row listed outside the Files tree, such as a filter match or diff row. */
  includeRevealInFiles?: boolean;
  onOpenFile?: () => void;
  onOpenInEditor?: () => void;
  editorTargetName?: string;
  onOpenToSide?: () => void;
  onAddToChat?: () => void;
  onNewFile?: () => void;
  onNewFolder?: () => void;
  onCollapseFolder?: () => void;
  onRename?: () => void;
  onDuplicate?: () => void;
  onRevert?: () => void;
  onDelete?: () => void;
  testIDPrefix?: string;
}

/**
 * Shared context-menu content for per-file actions. The file explorer tree and git diff pane
 * own their row triggers while sharing action availability, ordering, and chrome here.
 */
export function FileActionsContextMenuContent({
  fileKind,
  fileExists = true,
  fileActions,
  filePath,
  includeRevealInFiles = false,
  onOpenFile,
  onOpenInEditor,
  editorTargetName,
  onOpenToSide,
  onAddToChat,
  onNewFile,
  onNewFolder,
  onCollapseFolder,
  onRename,
  onDuplicate,
  onRevert,
  onDelete,
  testIDPrefix,
}: FileActionsContextMenuContentProps): ReactElement | null {
  const { t } = useTranslation();
  const actions = useMemo<FileAction[]>(() => {
    const availableFile = fileKind === "file" && fileExists;
    const workspaceActions = buildWorkspaceFileActions({
      fileActions,
      filePath,
      fileKind,
      fileExists,
      includeRevealInFiles,
      t,
    });
    const surfaceSpecs: Array<FileAction | null> = [
      optionalFileAction(true, onNewFile, {
        key: "new-file",
        group: "create",
        label: t("workspace.fileActions.newFile"),
        icon: FilePlus,
      }),
      optionalFileAction(true, onNewFolder, {
        key: "new-folder",
        group: "create",
        label: t("workspace.fileActions.newFolder"),
        icon: FolderPlus,
      }),
      optionalFileAction(true, onCollapseFolder, {
        key: "collapse-folder",
        group: "open",
        label: t("workspace.fileActions.collapseFolder"),
        icon: FolderMinus,
      }),
      optionalFileAction(availableFile, onOpenFile, {
        key: "open-file",
        group: "open",
        label: t("workspace.fileActions.openFile"),
        icon: FileText,
      }),
      optionalFileAction(fileKind === "directory" && Boolean(editorTargetName), onOpenInEditor, {
        key: "open-in-editor",
        group: "open",
        label: t("workspace.fileActions.openIn", { target: editorTargetName ?? "" }),
        icon: ExternalLink,
      }),
      optionalFileAction(availableFile, onOpenToSide, {
        key: "open-to-side",
        group: "open",
        label: t("workspace.fileActions.openToSide"),
        icon: ArrowRightToLine,
      }),
      optionalFileAction(availableFile, onAddToChat, {
        key: "add-to-chat",
        group: "reference",
        label: t("workspace.fileActions.addToChat"),
        icon: MessageSquarePlus,
      }),
      optionalFileAction(true, onRename, {
        key: "rename",
        group: "manage",
        label: t("workspace.fileActions.rename"),
        icon: Pencil,
      }),
      optionalFileAction(true, onDuplicate, {
        key: "duplicate",
        group: "manage",
        label: t("workspace.fileActions.duplicate"),
        icon: CopyPlus,
      }),
      optionalFileAction(true, onRevert, {
        key: "revert",
        group: "destructive",
        label: t("workspace.fileActions.revert"),
        icon: Undo2,
        destructive: true,
      }),
      optionalFileAction(true, onDelete, {
        key: "delete",
        group: "destructive",
        label: t("workspace.fileActions.delete"),
        icon: Trash2,
        destructive: true,
      }),
    ];
    const surfaceActions = surfaceSpecs.filter((action): action is FileAction => action !== null);
    const ordered: FileAction[] = [];
    for (const group of FILE_ACTION_GROUP_ORDER) {
      const groupSurface = surfaceActions.filter((action) => action.group === group);
      const groupWorkspace = workspaceActions.filter((action) => action.group === group);
      if (group === "reference") {
        ordered.push(...groupWorkspace, ...groupSurface);
      } else {
        ordered.push(...groupSurface, ...groupWorkspace);
      }
    }
    return ordered.map((action, index) =>
      Object.assign(action, {
        separatorBefore: index > 0 && action.group !== ordered[index - 1]?.group,
        testID: testIDPrefix ? `${testIDPrefix}-${action.key}` : undefined,
      }),
    );
  }, [
    editorTargetName,
    fileActions,
    fileExists,
    fileKind,
    filePath,
    includeRevealInFiles,
    onAddToChat,
    onCollapseFolder,
    onDelete,
    onDuplicate,
    onNewFile,
    onNewFolder,
    onOpenFile,
    onOpenInEditor,
    onOpenToSide,
    onRename,
    onRevert,
    t,
    testIDPrefix,
  ]);

  if (actions.length === 0) {
    return null;
  }
  return (
    <ContextMenuContent
      align="start"
      width={220}
      testID={testIDPrefix ? `${testIDPrefix}-context-menu` : undefined}
    >
      {actions.map((action) => (
        <Fragment key={action.key}>
          {action.separatorBefore ? <ContextMenuSeparator /> : null}
          <FileActionMenuItem action={action} />
        </Fragment>
      ))}
    </ContextMenuContent>
  );
}

function FileActionMenuItem({ action }: { action: FileAction }): ReactElement {
  const leading = useMemo(() => {
    const ThemedIcon = withUnistyles(action.icon);
    return (
      <ThemedIcon
        size={ICON_SIZE.sm}
        uniProps={action.destructive ? destructiveColorMapping : foregroundMutedColorMapping}
      />
    );
  }, [action.destructive, action.icon]);
  return (
    <ContextMenuItem
      leading={leading}
      onSelect={action.onSelect}
      destructive={action.destructive}
      testID={action.testID}
    >
      {action.label}
    </ContextMenuItem>
  );
}
