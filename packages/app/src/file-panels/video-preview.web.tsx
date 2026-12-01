import { useEffect, useRef } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";

const videoStyle = {
  maxWidth: "100%",
  maxHeight: "100%",
  minWidth: 0,
  minHeight: 0,
  display: "block",
  outline: "none",
} as const;

export function FileVideoPreview({
  url,
  title,
  active = true,
  onError,
  testID,
}: {
  url: string;
  title?: string;
  active?: boolean;
  onError?: () => void;
  testID?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!active) {
      videoRef.current?.pause();
    }
  }, [active]);

  return (
    <View style={styles.container}>
      <video
        key={url}
        ref={videoRef}
        src={url}
        controls
        playsInline
        preload="metadata"
        aria-label={title}
        data-testid={testID}
        onError={onError}
        style={videoStyle}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing[4],
    backgroundColor: theme.colors.surface0,
  },
}));
