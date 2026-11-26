import { useLayoutEffect } from "react";
import { Redirect } from "expo-router";
import { useHostRouteServerId } from "@/navigation/host-route-context";
import {
  resolveHostIndexRoute,
  resolveWorkspaceSelectionStatus,
} from "@/navigation/host-runtime-bootstrap";
import {
  clearPendingStartupWorkspaceRestore,
  markPendingStartupWorkspaceRestore,
} from "@/navigation/startup-workspace-restore";
import { StartupSplashScreen } from "@/screens/startup-splash-screen";
import {
  useHasHydratedWorkspaces,
  useHasWorkspaceDirectory,
  useWorkspaceExists,
} from "@/stores/session-store-hooks";
import {
  clearLastWorkspaceSelection,
  useIsLastWorkspaceSelectionHydrated,
  useLastWorkspaceSelection,
} from "@/stores/navigation-active-workspace-store";
import { buildOpenProjectRoute } from "@/utils/host-routes";

export default function HostIndexRoute() {
  const serverId = useHostRouteServerId();
  const workspaceSelection = useLastWorkspaceSelection();
  const isWorkspaceSelectionLoaded = useIsLastWorkspaceSelectionHydrated();
  const workspaceSelectionWorkspaceId =
    workspaceSelection?.serverId === serverId ? workspaceSelection.workspaceId : null;
  const hasWorkspaceDirectory = useHasWorkspaceDirectory(serverId);
  const hasHydratedWorkspaces = useHasHydratedWorkspaces(serverId);
  const workspaceSelectionExists = useWorkspaceExists(serverId, workspaceSelectionWorkspaceId);
  const workspaceSelectionStatus = resolveWorkspaceSelectionStatus({
    hasWorkspaceDirectory,
    workspaceExists: workspaceSelectionExists,
  });

  const href =
    serverId && isWorkspaceSelectionLoaded
      ? resolveHostIndexRoute({
          serverId,
          workspaceSelection,
          workspaceSelectionStatus,
        })
      : null;

  const isRestoringUnverifiedWorkspace =
    Boolean(href && serverId && workspaceSelectionWorkspaceId) &&
    href !== buildOpenProjectRoute() &&
    !hasHydratedWorkspaces;

  useLayoutEffect(() => {
    if (!href) {
      return;
    }
    if (isRestoringUnverifiedWorkspace && serverId && workspaceSelectionWorkspaceId) {
      markPendingStartupWorkspaceRestore({
        serverId,
        workspaceId: workspaceSelectionWorkspaceId,
      });
      return;
    }
    clearPendingStartupWorkspaceRestore();
    if (
      hasHydratedWorkspaces &&
      workspaceSelectionStatus === "missing" &&
      serverId &&
      workspaceSelectionWorkspaceId
    ) {
      clearLastWorkspaceSelection({
        serverId,
        workspaceId: workspaceSelectionWorkspaceId,
      });
    }
  }, [
    hasHydratedWorkspaces,
    href,
    isRestoringUnverifiedWorkspace,
    serverId,
    workspaceSelectionStatus,
    workspaceSelectionWorkspaceId,
  ]);

  const splash = <StartupSplashScreen />;
  if (!href) {
    return splash;
  }

  // The loading screen stays up until the target route paints; a redirect alone renders nothing.
  return (
    <>
      {splash}
      <Redirect href={href} />
    </>
  );
}
