import type { RefObject } from "react";
import type { ComposerHeightResult } from "./height.types";

interface ComposerHeightArgs {
  getText: () => string;
  textareaRef: RefObject<unknown>;
  minRows?: number;
  maxRows: number;
  onRenderedLinesChange?: (lines: number) => void;
  presentationKey?: boolean;
}

const INTRINSIC_HEIGHT_RESULT: ComposerHeightResult = {
  mode: "intrinsic",
  style: undefined,
  scrollEnabled: true,
};

export function useComposerHeight(_args: ComposerHeightArgs): ComposerHeightResult {
  return INTRINSIC_HEIGHT_RESULT;
}
