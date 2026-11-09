import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  collapseSidebarRow,
  restoreSidebarRow,
} from "@/components/sidebar/use-sidebar-row-exit-animation";
import { WorkspaceRenameModal } from "@/components/workspace-rename-modal";
import { useToast } from "@/contexts/toast-context";
import { toWorktreeArchiveRisk } from "@/git/worktree-archive-warning";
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
import { useWorkspaceSnooze } from "@/workspace/use-workspace-snooze";

export interface SidebarWorkspaceMenuActions {
  onCopyPath: () => void;
  onCopyBranchName?: () => void;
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
  onSnooze?: (until: Date) => void;
}

interface UseSidebarWorkspaceMenuActionsInput {
  workspace: SidebarWorkspaceEntry;
  /** The workspace is the one on screen, so archiving it has to navigate away. */
  selected: boolean;
  canCopyBranchName: boolean;
  /** Absent → the host can't pin, and the menu leaves the row out. */
  onToggleWorkspacePin?: ToggleSidebarWorkspacePin;
}

/**
 * Every workspace action the sidebar kebab, the sidebar context menu and the workspace header ⋯
 * offer, built once so the three menus can't drift. The rename dialog outlives the menu that opened
 * it, so the caller renders `renameModal` outside the menu. Archiving, deleting and snoozing
 * collapse the workspace's sidebar row first, whichever menu they come from.
 */
export function useSidebarWorkspaceMenuActions({
  workspace,
  selected,
  canCopyBranchName,
  onToggleWorkspacePin,
}: UseSidebarWorkspaceMenuActionsInput): {
  actions: SidebarWorkspaceMenuActions;
  isArchiving: boolean;
  renameModal: ReactNode;
} {
  const { t } = useTranslation();
  const toast = useToast();
  const [isHidingWorkspace, setIsHidingWorkspace] = useState(false);
  const [isRenameOpen, setIsRenameOpen] = useState(false);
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
    name: workspace.name,
    ...toWorktreeArchiveRisk(workspace),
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
  const handleCopyPath = useCallback(() => {
    clipboard.copyPath(workspace);
  }, [clipboard, workspace]);

  const handleCopyBranchName = useCallback(() => {
    clipboard.copyBranchName(workspace);
  }, [clipboard, workspace]);

  const handleOpenRename = useCallback(() => setIsRenameOpen(true), []);
  const handleCloseRename = useCallback(() => setIsRenameOpen(false), []);

  const handleTogglePin = useCallback(() => {
    onToggleWorkspacePin?.(workspace);
  }, [onToggleWorkspacePin, workspace]);

  const supportsSnooze = useHostFeature(workspace.serverId, "workspaceSnooze");
  const snooze = useWorkspaceSnooze();
  const canSnooze =
    supportsSnooze && workspace.statusBucket === "done" && workspace.pinnedAt == null;
  const handleSnooze = useCallback(
    (until: Date) => {
      const { serverId, workspaceId, workspaceKey } = workspace;
      void collapseSidebarRow(workspaceKey, "scheduled").then(() =>
        snooze({ serverId, workspaceId }, until, () => restoreSidebarRow(workspaceKey)),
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
      onCopyPath: handleCopyPath,
      onCopyBranchName: canCopyBranchName ? handleCopyBranchName : undefined,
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
    }),
    [
      archiveShortcutKeys,
      canSnooze,
      handleSnooze,
      canCopyBranchName,
      canMarkUnread,
      handleArchive,
      handleCopyBranchName,
      handleCopyPath,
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

  const renameModal = (
    <WorkspaceRenameModal
      visible={isRenameOpen}
      workspace={workspace}
      onClose={handleCloseRename}
      testID={`sidebar-workspace-rename-modal-${workspace.workspaceKey}`}
    />
  );

  return { actions, isArchiving, renameModal };
}
