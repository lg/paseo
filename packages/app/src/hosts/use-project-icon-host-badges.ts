import { useMemo } from "react";
import type { HostBadgeModel } from "@/hosts/appearance";
import { useHostBadges } from "@/hosts/use-host-badges";

export interface ProjectIconHostBadges {
  byServerId: ReadonlyMap<string, HostBadgeModel>;
  /** Lowercased names that more than one host placement shares. */
  ambiguousProjectNames: ReadonlySet<string>;
}

export function selectAmbiguousProjectNames(
  projects: readonly { projectName: string; hosts: readonly unknown[] }[],
): Set<string> {
  const placements = new Map<string, number>();
  for (const project of projects) {
    const name = project.projectName.toLowerCase();
    placements.set(name, (placements.get(name) ?? 0) + project.hosts.length);
  }
  return new Set([...placements].filter(([, count]) => count > 1).map(([name]) => name));
}

/**
 * The host badge a project icon carries, or null when its name is unique across hosts or its
 * host's badge is hidden.
 */
export function resolveProjectIconHostBadge(
  badges: ProjectIconHostBadges,
  placement: { serverId: string; projectName: string },
): HostBadgeModel | null {
  if (!badges.ambiguousProjectNames.has(placement.projectName.toLowerCase())) return null;
  return badges.byServerId.get(placement.serverId) ?? null;
}

/**
 * Host badges for project icons. These ignore the sidebar's host row item: they only appear when
 * two icons would otherwise look the same.
 */
export function useProjectIconHostBadges(
  projects: readonly { projectName: string; hosts: readonly unknown[] }[],
): ProjectIconHostBadges {
  const byServerId = useHostBadges({ enabled: true });
  const ambiguousProjectNames = useMemo(() => selectAmbiguousProjectNames(projects), [projects]);
  return useMemo(
    () => ({ byServerId, ambiguousProjectNames }),
    [byServerId, ambiguousProjectNames],
  );
}
