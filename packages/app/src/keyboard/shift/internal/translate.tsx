import type { ReactNode } from "react";
import { View, type ViewProps } from "react-native";

interface KeyboardTranslateViewProps extends ViewProps {
  children: ReactNode;
  enabled?: boolean;
  bottomClearance?: number;
  restingBottomInset?: number;
}

export function KeyboardTranslateView({
  children,
  enabled: _enabled,
  bottomClearance: _bottomClearance,
  restingBottomInset: _restingBottomInset,
  ...props
}: KeyboardTranslateViewProps) {
  return <View {...props}>{children}</View>;
}
