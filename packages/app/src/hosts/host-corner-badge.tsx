import { type StyleProp, Text, View, type ViewStyle } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Server } from "lucide-react-native";
import type { HostBadgeModel } from "@/hosts/appearance";
import { identityColor } from "@/styles/identity-colors";
import type { SurfaceBackdrop } from "@/styles/surface-backdrop";
import type { Theme } from "@/styles/theme";

const ThemedServer = withUnistyles(Server);

const WHITE_TEXT = { color: "#ffffff" } as const;
const backgroundColorMapping = (theme: Theme) => ({ color: theme.colors.background });
const whiteColorMapping = () => ({ color: "#ffffff" });

/**
 * A host badge small enough to sit on a project icon's corner, for icons that would otherwise
 * look the same on two hosts. Follows the host's appearance like HostBadge: the host color fills
 * the circle, "name" shows the host's initial and "icon" shows a server glyph. The caller
 * positions it.
 */
export function HostCornerBadge({
  badge,
  size,
  backdrop = "surfaceSidebar",
  style,
  testID,
}: {
  badge: HostBadgeModel;
  size: number;
  /** The surface behind the icon, so the badge's ring reads as cut out of the icon. */
  backdrop?: SurfaceBackdrop;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const fill = badge.color === "none" ? null : { backgroundColor: identityColor(badge.color) };
  return (
    <View
      style={[styles.badge(size), backdropStyle(backdrop), fill, style]}
      testID={testID}
      accessibilityLabel={badge.label}
    >
      {badge.showLabel ? (
        <Text style={[styles.initial(size), fill && WHITE_TEXT]}>
          {badge.label.charAt(0).toUpperCase()}
        </Text>
      ) : (
        <ThemedServer
          size={Math.round(size * 0.64)}
          strokeWidth={2.5}
          uniProps={fill ? whiteColorMapping : backgroundColorMapping}
        />
      )}
    </View>
  );
}

function backdropStyle(backdrop: SurfaceBackdrop) {
  switch (backdrop) {
    case "surface0":
      return styles.onSurface0;
    case "surface1":
      return styles.onSurface1;
    case "surfaceSidebar":
      return styles.onSidebar;
    case "surfaceSidebarHover":
      return styles.onSidebarHover;
    case "surfaceSidebarSelected":
      return styles.onSidebarSelected;
    case "surface2":
      return styles.onSurface2;
  }
}

const styles = StyleSheet.create((theme) => ({
  badge: (size: number) => ({
    position: "absolute",
    width: size,
    height: size,
    borderRadius: theme.borderRadius.full,
    borderWidth: 1,
    backgroundColor: theme.colors.foreground,
    alignItems: "center",
    justifyContent: "center",
  }),
  initial: (size: number) => ({
    fontSize: Math.round(size * 0.64),
    lineHeight: size - 2,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.background,
  }),
  onSidebar: { borderColor: theme.colors.surfaceSidebar },
  onSidebarHover: { borderColor: theme.colors.surfaceSidebarHover },
  onSidebarSelected: { borderColor: theme.colors.surfaceSidebarSelected },
  onSurface0: { borderColor: theme.colors.surface0 },
  onSurface1: { borderColor: theme.colors.surface1 },
  onSurface2: { borderColor: theme.colors.surface2 },
}));
