import { useEffect, useRef } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";

/**
 * Reports whether the end of the archived stack is on screen, so older History loads as you
 * scroll toward it. The marker covers the stack's last 600px, which starts loading a page before
 * the last row comes into view.
 */
export function SidebarArchivedEnd({
  onVisibleChange,
}: {
  onVisibleChange: (visible: boolean) => void;
}) {
  const ref = useRef<View>(null);

  useEffect(() => {
    const node = ref.current as unknown as HTMLElement | null;
    if (!node) return;
    // The stack's scroll view clips the marker, so the viewport root still sees only the part
    // scrolled into view.
    const observer = new IntersectionObserver(([entry]) => {
      onVisibleChange(entry?.isIntersecting ?? false);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      onVisibleChange(false);
    };
  }, [onVisibleChange]);

  return <View ref={ref} pointerEvents="none" style={styles.marker} />;
}

const styles = StyleSheet.create({
  marker: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 600,
  },
});
