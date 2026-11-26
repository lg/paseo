import { router } from "expo-router";
import { clearLastWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import {
  redirectIfArchivingActiveWorkspace as redirectIfArchivingActiveWorkspacePure,
  type RedirectIfArchivingActiveWorkspaceInput,
} from "@/utils/workspace-archive-redirect";

export function redirectIfArchivingActiveWorkspace(
  input: RedirectIfArchivingActiveWorkspaceInput,
): boolean {
  const redirected = redirectIfArchivingActiveWorkspacePure(input, {
    navigateToRoute: (route) => router.replace(route),
    revealSidebar: () => {
      if (useWorkspaceLayoutStore.getState().layoutMode === "compact") {
        usePanelStore.getState().showMobileAgentList();
      }
    },
  });
  if (redirected) {
    clearLastWorkspaceSelection({
      serverId: input.serverId,
      workspaceId: input.workspaceId,
    });
  }
  return redirected;
}
