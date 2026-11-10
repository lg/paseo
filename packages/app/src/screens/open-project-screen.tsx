import { useHosts, useHostRuntimeLastError } from "@/runtime/host-runtime";
import { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, ScrollView, type LayoutChangeEvent } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { ArchiveHeatMap, archiveHeatMapDays } from "@/components/archive-heat-map";
import { PaseoLogo } from "@/components/icons/paseo-logo";
import { MenuHeader } from "@/components/headers/menu-header";
import { usePanelStore } from "@/stores/panel-store";
import { useIsCompactFormFactor } from "@/constants/layout";
import { WINDOW_CONTENT_DATASET } from "@/components/desktop/titlebar-drag-region";
import { useArchiveActivity } from "@/workspace/use-archive-activity";

/** Home: the logo over a heat map of the last months' archives, as many as the screen has room for. */
export function OpenProjectScreen() {
  const hosts = useHosts();
  const openDesktopAgentList = usePanelStore((s) => s.openDesktopAgentList);
  // Unknown until the content is laid out, so a wide screen doesn't fetch three months first.
  const [activityDays, setActivityDays] = useState<number | null>(null);
  const handleContentLayout = useCallback(
    (event: LayoutChangeEvent) =>
      setActivityDays(archiveHeatMapDays(event.nativeEvent.layout.width)),
    [],
  );
  const activity = useArchiveActivity(activityDays);

  const isCompactLayout = useIsCompactFormFactor();

  useEffect(() => {
    if (!isCompactLayout) {
      openDesktopAgentList();
    }
  }, [isCompactLayout, openDesktopAgentList]);

  // The header's height varies with the layout, and on the iPhone Duo the system's bar replaces it.
  // The same room under the content puts the middle of the content at the middle of the screen.
  const [headerHeight, setHeaderHeight] = useState(0);
  const handleHeaderLayout = useCallback(
    (event: LayoutChangeEvent) => setHeaderHeight(event.nativeEvent.layout.height),
    [],
  );
  const contentStyle = useMemo(
    () => [styles.content, { marginBottom: headerHeight }],
    [headerHeight],
  );

  return (
    <View style={styles.container}>
      <View onLayout={handleHeaderLayout}>
        <MenuHeader borderless />
      </View>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        dataSet={WINDOW_CONTENT_DATASET}
      >
        <View style={contentStyle} onLayout={handleContentLayout} testID="open-project-home">
          <PaseoLogo size={52} />
          {hosts.map((host) => (
            <HostError key={host.serverId} serverId={host.serverId} label={host.label} />
          ))}
          {activity ? <ArchiveHeatMap activity={activity} /> : null}
        </View>
      </ScrollView>
    </View>
  );
}

function HostError({ serverId, label }: { serverId: string; label: string }) {
  const error = useHostRuntimeLastError(serverId);
  return error ? (
    <Text accessibilityRole="alert" style={styles.hostError}>
      {label}: {error}
    </Text>
  ) : null;
}

const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface0,
    userSelect: "none",
  },
  scroll: {
    flex: 1,
  },
  // The padding is here so the content's width is the room the heat map has.
  scrollContent: {
    flexGrow: 1,
    padding: theme.spacing[6],
  },
  content: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: theme.spacing[12],
  },
  hostError: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.base,
    maxWidth: 452,
    textAlign: "center",
  },
}));
