export const HEAD = "head";
export const UNKNOWN = "?";

export interface StagePillInput {
  // The branch this bundle was built from, null for origin/lg.
  frontend: string | null;
  // This app's own daemon, which only the desktop app has. `label` is undefined while it hasn't
  // connected, `pending`, and when it doesn't report one, which daemons built before the fork's
  // `stage` command don't.
  backend?: { label: string | null | undefined; pending?: boolean };
}

// The pill's sections, frontend first, or null when everything runs origin/lg. Both sides on the
// same branch show it once. A head bundle waits for the daemon before showing anything.
export function resolveStagePillSections({ frontend, backend }: StagePillInput): string[] | null {
  if (!backend) return frontend ? [frontend] : null;
  if (frontend === null && (backend.label === null || backend.pending)) return null;
  const front = frontend ?? HEAD;
  const back = backend.label === undefined ? UNKNOWN : (backend.label ?? HEAD);
  return front === back ? [front] : [front, back];
}

interface BranchWorkspace {
  name: string;
  gitRuntime?: { currentBranch?: string | null } | null;
}

// The name of a workspace checked out on `branch`, for the hover card. Null when none is open.
export function findWorkspaceNameOnBranch(
  workspaces: Iterable<BranchWorkspace>,
  branch: string,
): string | null {
  for (const workspace of workspaces) {
    if (workspace.gitRuntime?.currentBranch === branch) return workspace.name;
  }
  return null;
}
