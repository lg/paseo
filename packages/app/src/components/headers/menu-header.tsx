import type { ReactElement, ReactNode } from "react";
import { StyleSheet } from "react-native-unistyles";
import { ScreenHeader } from "./screen-header";
import { ScreenTitle } from "./screen-title";
import { CompactHeader } from "./compact-header";
import { SidebarMenuToggle } from "./sidebar-menu-toggle";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useHasWideVerticalBarRail } from "@/vertical-bar/has-rail";
import { MenuScreenRail } from "@/vertical-bar/menu-screen-rail";

interface MenuHeaderProps {
  title?: string;
  rightContent?: ReactNode;
  /** `rightContent` as vertical bar items, for the iPhone Duo. See `CompactHeader`. */
  railActions?: ReactElement[];
  borderless?: boolean;
}

export function MenuHeader({ title, rightContent, railActions, borderless }: MenuHeaderProps) {
  const isCompact = useIsCompactFormFactor();
  // A wide screen with a system bar (the iPhone Duo's inner screen) puts the toggle and actions there.
  const hasWideRail = useHasWideVerticalBarRail(false);
  if (isCompact) {
    return (
      <CompactHeader
        navigation="menu"
        title={title}
        actions={rightContent}
        railActions={railActions}
      />
    );
  }
  return (
    <>
      {hasWideRail ? <MenuScreenRail wide actions={railActions} /> : null}
      <ScreenHeader
        left={
          <>
            {hasWideRail ? null : <SidebarMenuToggle />}
            {title && <ScreenTitle>{title}</ScreenTitle>}
          </>
        }
        right={hasWideRail ? null : rightContent}
        leftStyle={styles.left}
        borderless={borderless}
      />
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  left: {
    gap: theme.spacing[2],
  },
}));
