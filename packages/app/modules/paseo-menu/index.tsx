import type { View } from "react-native";
import type { PaseoMenuNode, PaseoMenuTrigger } from "./contract";

export * from "./contract";

/** Native menus exist only on iOS; see `index.ios.tsx`. Elsewhere this never renders. */
export const HAS_PASEO_MENU = false;

export interface PaseoMenuViewProps {
  menu: readonly PaseoMenuNode[];
  trigger: PaseoMenuTrigger;
  enabled?: boolean;
  onSelectItem: (id: string) => void;
  onMenuOpen?: () => void;
  onMenuClose?: () => void;
  accessibilityLabel?: string;
  testID?: string;
}

export function PaseoMenuView(_props: PaseoMenuViewProps): null {
  return null;
}

export function presentMenu(
  _menu: readonly PaseoMenuNode[],
  _anchor: View | null,
): Promise<string | null> {
  return Promise.resolve(null);
}
