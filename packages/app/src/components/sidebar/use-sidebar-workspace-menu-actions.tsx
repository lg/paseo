import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  collapseSidebarRow,
  restoreSidebarRow,
} from "@/components/sidebar/use-sidebar-row-exit-animation";
import { useToast } from "@/contexts/toast-context";
import { useShortcutKeys } from "@/hooks/use-shortcut-keys";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { ToggleSidebarWorkspacePin } from "@/hooks/use-sidebar-workspace-pin";
import { useWorkspaceClipboardActions } from "@/hooks/use-workspace-clipboard-actions";
import { useWorkspaceReadState } from "@/hooks/use-workspace-read-state";
import { useHostFeature } from "@/runtime/host-features";
import { useWorkspaceFields } from "@/stores/session-store-hooks";
import type { ShortcutKey } from "@/utils/format-shortcut";
import { redirectIfArchivingActiveWorkspace } from "@/utils/sidebar-workspace-archive-redirect";
import { useWorkspaceArchive } from "@/workspace/use-workspace-archive";
import { useSidebarWorkspaceRename, WorkspaceRenameModal } from "@/workspace-rename";
import type { WorkspaceSnoozeChangeRequestOption, WorkspaceSnoozeChoice } from "@/workspace/snooze";
import { useWorkspaceSnooze } from "@/workspace/use-workspace-snooze";

export interface SidebarWorkspaceMenuActions {
  onCopyWorkspaceId: () => void;
  onCopyWorkspaceName?: () => void;
  onRename: () => void;
  onMarkAsRead?: () => void;
  onMarkAsUnread?: () => void;
  onArchive: () => void;
  archiveLabel: string;
  archiveStatus: "idle" | "pending";
  archivePendingLabel: string;
  archiveShortcutKeys: ShortcutKey[][] | null;
  onDelete?: () => void;
  isPinned: boolean;
  onTogglePin?: () => void;
  /** Only for a done, unpinned workspace on a host that can snooze. */
  onSnooze?: (choice: WorkspaceSnoozeChoice) => void;
  /** Open PR/MR that this workspace can snooze on until it updates. */
  snoozeChangeRequest?: WorkspaceSnoozeChangeRequestOption | null;
}

interface UseSidebarWorkspaceMenuActionsInput {
  workspace: SidebarWorkspaceEntry;
  /** The workspace is the one on screen, so archiving it has to navigate away. */
  selected: boolean;
  /** Absent → the host can't pin, and the menu leaves the row out. */
  onToggleWorkspacePin?: ToggleSidebarWorkspacePin;
  /**
   * A sidebar row renames in place where the layout allows and draws `titleEditor` over its title.
   * The header has no row to edit in, so it always renames in the dialog.
   */
  renameSurface?: "row" | "dialog";
}

/**
 * Every workspace action the sidebar kebab, the sidebar context menu and the workspace header ⋯
 * offer, built once so the three menus can't drift. The rename dialog outlives the menu that opened
 * it, so the caller renders `renameModal` outside the menu. `titleEditor` replaces a row's title
 * while it is renamed in place. Archiving, deleting and snoozing collapse the workspace's sidebar
 * row first, whichever menu they come from.
 */
export function useSidebarWorkspaceMenuActions({
  workspace,
  selected,
  onToggleWorkspacePin,
  renameSurface = "row",
}: UseSidebarWorkspaceMenuActionsInput): {
  actions: SidebarWorkspaceMenuActions;
  isArchiving: boolean;
  renameModal: ReactNode;
  titleEditor: ReactNode | null;
} {
  const { t } = useTranslation();
  const toast = useToast();
  const [isHidingWorkspace, setIsHidingWorkspace] = useState(false);
  const rowRename = useSidebarWorkspaceRename(workspace);
  const [isRenameDialogOpen, setIsRenameDialogOpen] = useState(false);
  const isArchiving = workspace.archivingAt !== null || isHidingWorkspace;

  const redirectAfterArchive = useCallback(() => {
    redirectIfArchivingActiveWorkspace({
      serverId: workspace.serverId,
      workspaceId: workspace.workspaceId,
      activeWorkspaceSelection: selected
        ? { serverId: workspace.serverId, workspaceId: workspace.workspaceId }
        : null,
    });
  }, [selected, workspace]);

  const projectId = useWorkspaceFields(
    workspace.serverId,
    workspace.workspaceId,
    (descriptor) => descriptor.projectId,
  );
  const collapseIntoArchived = useCallback(
    () => collapseSidebarRow(workspace.workspaceKey, "archived"),
    [workspace.workspaceKey],
  );
  const archiveController = useWorkspaceArchive({
    serverId: workspace.serverId,
    workspaceId: workspace.workspaceId,
    projectId,
    workspaceKind: workspace.workspaceKind,
    workspaceDirectory: workspace.workspaceDirectory,
    name: workspace.name,
    diffStat: workspace.diffStat,
    onArchiveStarted: redirectAfterArchive,
    onSetHiding: setIsHidingWorkspace,
    beforeHide: collapseIntoArchived,
  });

  const handleArchive = useCallback(() => {
    if (isArchiving) return;
    archiveController.archive();
  }, [archiveController, isArchiving]);

  const handleDelete = useCallback(() => {
    if (isArchiving) return;
    archiveController.deleteWorkspace();
  }, [archiveController, isArchiving]);

  const clipboard = useWorkspaceClipboardActions();
  const handleCopyWorkspaceId = useCallback(() => {
    clipboard.copyWorkspaceId(workspace);
  }, [clipboard, workspace]);

  const canCopyWorkspaceName = workspace.name.trim().length > 0;
  const handleCopyWorkspaceName = useCallback(() => {
    clipboard.copyWorkspaceName(workspace);
  }, [clipboard, workspace]);

  const handleOpenRenameDialog = useCallback(() => setIsRenameDialogOpen(true), []);
  const handleCloseRenameDialog = useCallback(() => setIsRenameDialogOpen(false), []);
  const handleOpenRename = renameSurface === "row" ? rowRename.begin : handleOpenRenameDialog;

  const handleTogglePin = useCallback(() => {
    onToggleWorkspacePin?.(workspace);
  }, [onToggleWorkspacePin, workspace]);

  const supportsSnooze = useHostFeature(workspace.serverId, "workspaceSnooze");
  const supportsSnoozeChangeRequest = useHostFeature(
    workspace.serverId,
    "workspaceSnoozeChangeRequest",
  );
  const snooze = useWorkspaceSnooze();
  const canSnooze =
    supportsSnooze && workspace.statusBucket === "done" && workspace.pinnedAt == null;
  const snoozeChangeRequest = useMemo<WorkspaceSnoozeChangeRequestOption | null>(() => {
    if (!canSnooze || !supportsSnoozeChangeRequest || workspace.prHint?.state !== "open") {
      return null;
    }
    return {
      url: workspace.prHint.url,
      number: workspace.prHint.number,
      forge: workspace.prHint.forge,
    };
  }, [canSnooze, supportsSnoozeChangeRequest, workspace.prHint]);
  const handleSnooze = useCallback(
    (choice: WorkspaceSnoozeChoice) => {
      const { serverId, workspaceId, workspaceKey } = workspace;
      void collapseSidebarRow(workspaceKey, "scheduled").then(() =>
        snooze({ serverId, workspaceId }, choice, () => restoreSidebarRow(workspaceKey)),
      );
    },
    [snooze, workspace],
  );

  const archiveShortcutKeys = useShortcutKeys("archive-workspace");
  const { hasClearableAttention, canMarkUnread, clearAttention, markUnread } =
    useWorkspaceReadState({
      serverId: workspace.serverId,
      workspaceId: workspace.workspaceId,
    });
  const handleMarkAsRead = useCallback(() => {
    void clearAttention().catch((error) => {
      toast.error(error instanceof Error ? error.message : "Failed to mark workspace as read");
    });
  }, [clearAttention, toast]);
  const handleMarkAsUnread = useCallback(() => {
    void markUnread().catch((error) => {
      toast.error(error instanceof Error ? error.message : "Failed to mark workspace as unread");
    });
  }, [markUnread, toast]);

  const actions = useMemo<SidebarWorkspaceMenuActions>(
    () => ({
      onCopyWorkspaceId: handleCopyWorkspaceId,
      onCopyWorkspaceName: canCopyWorkspaceName ? handleCopyWorkspaceName : undefined,
      onRename: handleOpenRename,
      onMarkAsRead: hasClearableAttention ? handleMarkAsRead : undefined,
      onMarkAsUnread: canMarkUnread ? handleMarkAsUnread : undefined,
      onArchive: handleArchive,
      archiveLabel: t("sidebar.workspace.actions.archive"),
      archiveStatus: isArchiving ? "pending" : "idle",
      archivePendingLabel: t("sidebar.workspace.actions.archiving"),
      archiveShortcutKeys: selected ? archiveShortcutKeys : null,
      onDelete: projectId ? handleDelete : undefined,
      isPinned: workspace.pinnedAt != null,
      onTogglePin: onToggleWorkspacePin ? handleTogglePin : undefined,
      onSnooze: canSnooze ? handleSnooze : undefined,
      snoozeChangeRequest,
    }),
    [
      archiveShortcutKeys,
      canSnooze,
      handleSnooze,
      snoozeChangeRequest,
      canCopyWorkspaceName,
      canMarkUnread,
      handleArchive,
      handleCopyWorkspaceId,
      handleCopyWorkspaceName,
      handleDelete,
      handleMarkAsRead,
      handleMarkAsUnread,
      handleOpenRename,
      handleTogglePin,
      hasClearableAttention,
      isArchiving,
      onToggleWorkspacePin,
      projectId,
      selected,
      t,
      workspace.pinnedAt,
    ],
  );

  const renameModal =
    renameSurface === "row" ? (
      rowRename.modal
    ) : (
      <WorkspaceRenameModal
        visible={isRenameDialogOpen}
        workspace={workspace}
        onClose={handleCloseRenameDialog}
        testID={`sidebar-workspace-rename-modal-${workspace.workspaceKey}`}
      />
    );

  return {
    actions,
    isArchiving,
    renameModal,
    titleEditor: renameSurface === "row" ? rowRename.titleEditor : null,
  };
}
