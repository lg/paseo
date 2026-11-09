import { type ReactElement, type ReactNode, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { router, Stack } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { HeaderToggleButton } from "@/components/headers/header-toggle-button";
import { SidebarMenuToggle } from "@/components/headers/sidebar-menu-toggle";
import {
  IconButtonChromeProvider,
  iconButtonChromeGlyphSize,
  mutedIconColorMapping,
} from "@/components/ui/icon-button-chrome";
import {
  HEADER_INNER_HEIGHT,
  HEADER_INNER_HEIGHT_MOBILE,
  HEADER_TOP_PADDING_MOBILE,
} from "@/constants/layout";
import type { ShortcutKey } from "@/utils/format-shortcut";
import { useTopBand } from "@/window-layout";
import { usePanelStore } from "@/stores/panel-store";
import { useHasVerticalBarRail, VerticalBarRail } from "@/vertical-bar/rail";
import { useIsSidebarOpen, useSidebarRailGroups } from "@/vertical-bar/sidebar-rail";
import { toolbarGroupBreak } from "@/vertical-bar/toolbar-menu";

const ThemedArrowLeft = withUnistyles(ArrowLeft);

const NO_SHORTCUT: ShortcutKey[] = [];

// With the vertical bar there's no status bar across the top, so the title row brings its own room
// to clear the screen's rounded corner.
const TITLE_ONLY_TOP_PADDING = 10;

interface CompactHeaderProps {
  /** The leading island: the sidebar menu, or a back button. */
  /** `none` when a vertical status bar carries the navigation, as on the iPhone Duo. */
  navigation: "menu" | "back" | "none";
  inDesktopTitlebar?: boolean;
  /** Back button action. Defaults to navigating back. */
  onBack?: () => void;
  title?: string;
  titleTestID?: string;
  /** A line under the title. */
  subtitle?: ReactNode;
  /** Show a placeholder instead of the title while it loads. */
  loading?: boolean;
  /** Icon actions inherit the island chrome through the shared button primitives. */
  actions?: ReactNode;
  /**
   * The same actions as `Stack.Toolbar` items, for screens with a vertical bar (the iPhone Duo),
   * where they go in the bar after the navigation button and `actions` is left out.
   */
  railActions?: ReactElement[];
}

/**
 * The phone header: the navigation button and the screen's actions sit in islands, with the title
 * left-aligned between them. Neither the header nor its islands draw a background, so it reads the
 * same in flow and floating over content (see `FloatingHeaderLayout`, whose fade gives the icons
 * contrast). Its height matches the old flat header, so anything
 * offset by the header height still lines up. In a window's top band it takes the top bar's
 * place, like the full header. The column hosting it reserves any window-chrome corner it owns.
 * offset by the header height still lines up.
 *
 * With `navigation="none"` the screen's buttons live in the system's vertical bar instead, so the
 * header is a slim title row and the screen keeps its content clear of the bar.
 */

export function CompactHeader({
  navigation,
  inDesktopTitlebar = false,
  onBack,
  title,
  titleTestID,
  subtitle,
  loading = false,
  actions,
  railActions,
}: CompactHeaderProps) {
  const insets = useSafeAreaInsets();
  const inTopBand = useTopBand() !== null;
  const usesTitlebarHeight = inTopBand || inDesktopTitlebar;
  // With a vertical bar, the navigation button lives in the bar and the header keeps the title.
  const hasRail = useHasVerticalBarRail();
  const titleOnly = navigation === "none" || hasRail;
  // A title-only header sits in content that already keeps clear of a vertical bar.
  const marginRight = titleOnly ? 0 : insets.right;
  const topPadding = titleOnly ? TITLE_ONLY_TOP_PADDING : HEADER_TOP_PADDING_MOBILE;
  const paddingTop = insets.top + (usesTitlebarHeight ? 0 : topPadding);
  const rootStyle = useMemo(
    () => [styles.root, { paddingTop, marginLeft: insets.left, marginRight }],
    [paddingTop, insets.left, marginRight],
  );

  return (
    <IconButtonChromeProvider value="header-island">
      {hasRail && navigation !== "none" ? (
        <CompactHeaderRail navigation={navigation} onBack={onBack} actions={railActions} />
      ) : null}
      <View style={rootStyle}>
        <View
          style={[
            resolveRowStyle(usesTitlebarHeight, titleOnly),
            inDesktopTitlebar && styles.desktopTitlebarDividerSpace,
          ]}
        >
          {titleOnly ? null : (
            <View style={styles.island}>
              {navigation === "menu" ? <SidebarMenuToggle /> : <BackButton onBack={onBack} />}
            </View>
          )}
          <View style={styles.titleGroup}>
            <CompactHeaderTitle
              loading={loading}
              title={title}
              titleTestID={titleTestID}
              subtitle={subtitle}
            />
          </View>
          {actions && !(hasRail && railActions) ? (
            <View style={styles.island}>{actions}</View>
          ) : null}
        </View>
      </View>
    </IconButtonChromeProvider>
  );
}

/**
 * The header's buttons in the vertical bar. A menu screen (home, New Workspace) keeps the sidebar's
 * buttons there whether or not the sidebar is open, so new workspace, search and settings stay one
 * tap away. A back screen shows its back button, or the sidebar's buttons while it's open.
 */
function CompactHeaderRail({
  navigation,
  onBack,
  actions = [],
}: {
  navigation: "menu" | "back";
  onBack?: () => void;
  actions?: ReactElement[];
}) {
  const { t } = useTranslation();
  const sidebarOpen = useIsSidebarOpen();
  const toggleAgentList = usePanelStore((state) => state.toggleAgentListForLayout);
  const handleToggleSidebar = useCallback(
    () => toggleAgentList({ isCompact: true }),
    [toggleAgentList],
  );
  const menuToggle = (
    <Stack.Toolbar.Button
      key="sidebar-toggle"
      icon="sidebar.leading"
      selected={sidebarOpen}
      onPress={handleToggleSidebar}
    >
      {t("shell.menu.toggleSidebar")}
    </Stack.Toolbar.Button>
  );
  const { main, footer } = useSidebarRailGroups({
    toggle: navigation === "menu" ? menuToggle : undefined,
  });
  const handleBack = useCallback(() => (onBack ? onBack() : router.back()), [onBack]);
  const footerGap = toolbarGroupBreak("footer-gap");
  if (sidebarOpen) return <VerticalBarRail>{[...main, footerGap, ...footer]}</VerticalBarRail>;
  if (navigation === "menu") {
    return <VerticalBarRail>{[...main, ...actions, footerGap, ...footer]}</VerticalBarRail>;
  }
  return (
    <VerticalBarRail>
      <Stack.Toolbar.Button icon="chevron.backward" onPress={handleBack}>
        {t("common.actions.back")}
      </Stack.Toolbar.Button>
      {actions}
    </VerticalBarRail>
  );
}

function CompactHeaderTitle({
  loading,
  title,
  titleTestID,
  subtitle,
}: Pick<CompactHeaderProps, "title" | "titleTestID" | "subtitle"> & { loading: boolean }) {
  if (loading) {
    return <View style={styles.titleSkeleton} />;
  }
  return (
    <>
      {title ? (
        <Text
          style={subtitle ? styles.title : styles.singleLineTitle}
          numberOfLines={1}
          testID={titleTestID}
        >
          {title}
        </Text>
      ) : null}
      {subtitle}
    </>
  );
}

function BackButton({ onBack }: { onBack?: () => void }) {
  const { t } = useTranslation();
  const handlePress = useCallback(() => {
    if (onBack) {
      onBack();
      return;
    }
    router.back();
  }, [onBack]);
  return (
    <HeaderToggleButton
      onPress={handlePress}
      tooltipLabel={t("common.actions.back")}
      tooltipKeys={NO_SHORTCUT}
      tooltipSide="right"
      testID="header-back-button"
      accessibilityRole="button"
      accessibilityLabel={t("common.actions.back")}
    >
      <ThemedArrowLeft
        size={iconButtonChromeGlyphSize("large")}
        strokeWidth={1.5}
        uniProps={mutedIconColorMapping}
      />
    </HeaderToggleButton>
  );
}

function resolveRowStyle(usesTitlebarHeight: boolean, titleOnly: boolean) {
  if (usesTitlebarHeight) return styles.titlebarRow;
  return titleOnly ? styles.titleOnlyRow : styles.row;
}

const styles = StyleSheet.create((theme) => ({
  root: {
    paddingHorizontal: theme.spacing[3],
  },
  row: {
    height: HEADER_INNER_HEIGHT_MOBILE,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  titlebarRow: {
    height: HEADER_INNER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  desktopTitlebarDividerSpace: {
    borderBottomWidth: theme.borderWidth[1],
    borderBottomColor: "transparent",
  },
  // No buttons to size the row, so it only needs room for the two title lines.
  // The title starts on the content's text edge rather than tucking into the screen's corner.
  titleOnlyRow: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingLeft: theme.spacing[2],
  },
  titleGroup: {
    flex: 1,
    minWidth: 0,
    // Both title lines receive the remaining width; text alignment does not size the slot.
    alignItems: "stretch",
  },
  island: {
    flexDirection: "row",
    alignItems: "center",
  },
  title: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    textAlign: "left",
  },
  // A title without a subtitle has the header to itself, so it reads one step larger.
  singleLineTitle: {
    fontSize: theme.fontSize.lg,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    textAlign: "left",
  },
  titleSkeleton: {
    width: 140,
    maxWidth: "100%",
    height: 22,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surface3,
    opacity: 0.25,
  },
}));
