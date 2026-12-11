import { useMemo } from "react";
import { useInstalledPlugins } from "../registry";
import { transformTimelineItem, type TimelineItemTransform } from "./model";

export type { InstalledPluginTimelineItem, TimelineItemTransform } from "./model";
export { PluginTimelineItemView } from "./view";

export function useInstalledTimelineTransform(serverId: string): TimelineItemTransform | undefined {
  const installed = useInstalledPlugins();
  const plugins = useMemo(
    () =>
      installed.filter(
        (plugin) => plugin.serverId === serverId && plugin.timelineTransformers.length > 0,
      ),
    [installed, serverId],
  );
  return useMemo(
    () =>
      plugins.length === 0 ? undefined : (input) => transformTimelineItem({ ...input, plugins }),
    [plugins],
  );
}
