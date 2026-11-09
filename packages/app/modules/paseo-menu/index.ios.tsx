import { requireNativeModule, requireNativeView } from "expo";
import { useCallback, useMemo } from "react";
import { findNodeHandle, StyleSheet, type View } from "react-native";
import type { PaseoMenuNode, PaseoMenuTrigger } from "./contract";

export * from "./contract";

export const HAS_PASEO_MENU = true;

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

interface NativePaseoMenuViewProps extends Omit<
  PaseoMenuViewProps,
  "menu" | "onSelectItem" | "accessibilityLabel"
> {
  menu: string;
  buttonLabel?: string;
  onSelectItem: (event: { nativeEvent: { id: string } }) => void;
  pointerEvents: "auto" | "none";
  style: typeof StyleSheet.absoluteFill;
  collapsable: false;
}

const NativePaseoMenuView = requireNativeView<NativePaseoMenuViewProps>("PaseoMenu");

/**
 * A UIKit menu over the trigger it's rendered in, as a layer covering the trigger. A press menu
 * takes the trigger's taps; a long-press menu takes none and adds a context menu to the trigger.
 * The trigger must not be flattened away, so give it `collapsable={false}`.
 */
export function PaseoMenuView({
  menu,
  onSelectItem,
  enabled = true,
  accessibilityLabel,
  ...props
}: PaseoMenuViewProps) {
  const json = useMemo(() => JSON.stringify(menu), [menu]);
  const handleSelect = useCallback(
    (event: { nativeEvent: { id: string } }) => onSelectItem(event.nativeEvent.id),
    [onSelectItem],
  );
  return (
    <NativePaseoMenuView
      {...props}
      collapsable={false}
      style={StyleSheet.absoluteFill}
      pointerEvents={props.trigger === "press" ? "auto" : "none"}
      menu={json}
      buttonLabel={accessibilityLabel}
      enabled={enabled}
      onSelectItem={handleSelect}
    />
  );
}

const PaseoMenuModule = requireNativeModule<{
  presentMenu: (viewTag: number, json: string) => Promise<string | null>;
}>("PaseoMenu");

/**
 * Opens a menu over a view, for a picker whose trigger is its own view. Resolves with the chosen
 * node's id, or null when it closes without a choice.
 */
export function presentMenu(
  menu: readonly PaseoMenuNode[],
  anchor: View | null,
): Promise<string | null> {
  const tag = anchor ? findNodeHandle(anchor) : null;
  if (tag === null) return Promise.resolve(null);
  return PaseoMenuModule.presentMenu(tag, JSON.stringify(menu));
}
