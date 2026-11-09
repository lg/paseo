import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { withUnistyles } from "react-native-unistyles";
import { Search } from "lucide-react-native";
import { mutedIconColorMapping } from "@/components/ui/icon-button-chrome";
import { paneContentToolbarIconSize, ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { ICON_SIZE } from "@/styles/theme";
import { useShortcutKeys } from "@/hooks/use-shortcut-keys";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";

const ThemedSearch = withUnistyles(Search);

/**
 * The search icon beside the `+` at the top of the sidebar. It opens the command center. `compact`
 * is the phone sidebar's larger touch size.
 */
export function SidebarSearchButton({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const shortcut = useShortcutKeys("toggle-command-center");
  const setCommandCenterOpen = useKeyboardShortcutsStore((state) => state.setCommandCenterOpen);
  const handlePress = useCallback(() => setCommandCenterOpen(true), [setCommandCenterOpen]);

  return (
    <ToolbarButton
      label={t("common.actions.search")}
      shortcut={shortcut ?? undefined}
      onPress={handlePress}
      testID="sidebar-search"
      compact={compact}
    >
      <ThemedSearch
        size={compact ? ICON_SIZE.lg : paneContentToolbarIconSize(false)}
        uniProps={mutedIconColorMapping}
      />
    </ToolbarButton>
  );
}
