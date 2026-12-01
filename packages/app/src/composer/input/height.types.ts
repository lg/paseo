import type { TextStyle } from "react-native";

export type ComposerHeightResult =
  | {
      mode: "intrinsic";
      style: TextStyle | undefined;
      scrollEnabled: true;
    }
  | {
      mode: "measured";
      style: TextStyle | undefined;
      scrollEnabled: boolean;
      onTextChange: (previousText: string, nextText: string) => void;
      reset: () => void;
    };
