import { createContext, useContext, type ReactNode } from "react";

const WorkspaceArchiveSettlingContext = createContext(false);

/**
 * Holds agent panels steady while a live workspace finishes archiving and its recovery check
 * resolves, so the composer swaps directly into the recovery callout without intermediate flashes.
 */
export function WorkspaceArchiveSettlingProvider({
  settling,
  children,
}: {
  settling: boolean;
  children: ReactNode;
}) {
  return (
    <WorkspaceArchiveSettlingContext.Provider value={settling}>
      {children}
    </WorkspaceArchiveSettlingContext.Provider>
  );
}

export function useIsWorkspaceArchiveSettling(): boolean {
  return useContext(WorkspaceArchiveSettlingContext);
}
