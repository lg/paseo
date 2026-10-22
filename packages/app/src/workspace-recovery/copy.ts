import type { TFunction } from "i18next";
import type { WorkspaceRecoveryModel } from "./model";

type RecoverableWorkspace = Extract<WorkspaceRecoveryModel, { kind: "recoverable" }>["recovery"];

export function describeWorkspaceRecovery(
  recovery: RecoverableWorkspace,
  t: TFunction,
): { description: string; actionLabel: string } {
  const { workspaceName, branch } = recovery;
  if (recovery.action === "unarchive") {
    return {
      description: t("workspace.route.recovery.unarchiveDescription", { workspaceName }),
      actionLabel: t("workspace.route.recovery.unarchiveAction"),
    };
  }
  return {
    description: branch
      ? t("workspace.route.recovery.restoreDescription", { workspaceName, branch })
      : t("workspace.route.recovery.restoreWithoutBranchDescription", { workspaceName }),
    actionLabel: t("workspace.route.recovery.restoreAction"),
  };
}
