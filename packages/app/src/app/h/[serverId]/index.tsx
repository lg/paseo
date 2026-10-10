import { Redirect } from "expo-router";
import { useHostRouteServerId } from "@/navigation/host-route-context";
import {
  resolveHostIndexRoute,
  resolveWorkspaceSelectionStatus,
} from "@/navigation/host-runtime-bootstrap";
import { StartupSplashScreen } from "@/screens/startup-splash-screen";
import { useHasWorkspaceDirectory, useWorkspaceExists } from "@/stores/session-store-hooks";
import {
  useIsLastWorkspaceSelectionHydrated,
  useLastWorkspaceSelection,
} from "@/stores/navigation-active-workspace-store";

export default function HostIndexRoute() {
  const serverId = useHostRouteServerId();
  const workspaceSelection = useLastWorkspaceSelection();
  const isWorkspaceSelectionLoaded = useIsLastWorkspaceSelectionHydrated();
  const workspaceSelectionWorkspaceId =
    workspaceSelection?.serverId === serverId ? workspaceSelection.workspaceId : null;
  const hasWorkspaceDirectory = useHasWorkspaceDirectory(serverId);
  const workspaceSelectionExists = useWorkspaceExists(serverId, workspaceSelectionWorkspaceId);

  const href =
    serverId && isWorkspaceSelectionLoaded
      ? resolveHostIndexRoute({
          serverId,
          workspaceSelection,
          workspaceSelectionStatus: resolveWorkspaceSelectionStatus({
            hasWorkspaceDirectory,
            workspaceExists: workspaceSelectionExists,
          }),
        })
      : null;

  if (!href) {
    return <StartupSplashScreen />;
  }

  // The loading screen stays up until the target route paints; a redirect alone renders nothing.
  return (
    <>
      <StartupSplashScreen />
      <Redirect href={href} />
    </>
  );
}
