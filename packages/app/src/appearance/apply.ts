import { UnistylesRuntime } from "react-native-unistyles";
import { resolveSyntaxColors, type SyntaxThemeId } from "@getpaseo/highlight/themes";
import {
  DEFAULT_UI_FONT_STACK,
  DEFAULT_MONO_FONT_STACK,
  FONT_SIZE,
  REGISTERED_THEMES,
  themeContentMaxWidth,
  type DarkTheme,
  type LightTheme,
  type Theme,
} from "@/styles/theme";
import { applyRootUiFont } from "./apply-root-font";

type RegisteredThemeKey = keyof typeof REGISTERED_THEMES;
const ALL_THEME_KEYS = Object.keys(REGISTERED_THEMES) as RegisteredThemeKey[];

export interface AppearanceInput {
  uiFontFamily: string; // "" -> default stack
  monoFontFamily: string; // "" -> default stack
  uiBaseFontSize: number; // already clamped
  contentFontSize: number; // already clamped
  codeFontSize: number; // already clamped
  contentMaxWidth: number | undefined; // undefined fills the available width
  syntaxTheme: SyntaxThemeId;
  activeTheme?: RegisteredThemeKey;
  lightTheme?: LightTheme;
  darkTheme?: DarkTheme;
}

/**
 * Build the font-size ramp from the canonical `FONT_SIZE` ramp, scaled
 * proportionally from the requested base size so the type hierarchy is preserved
 * sizes. Deriving from the authored ramp — NOT the live (possibly already-scaled)
 * theme — makes `applyAppearance` idempotent: repeated applies never compound, and a
 * code-size change (base size unchanged) leaves the UI ramp at its authored values.
 * `code` is set absolutely to `codeSize`, never scaled by the UI factor — a separate
 * control on a separate semantic axis (mono/diff text).
 */
function scaleFontSize(
  uiBaseSize: number,
  contentSize: number,
  codeSize: number,
): Theme["fontSize"] {
  const r = uiBaseSize / FONT_SIZE.base;
  return {
    sm: Math.round(FONT_SIZE.sm * r),
    base: Math.round(FONT_SIZE.base * r),
    lg: Math.round(FONT_SIZE.lg * r),
    xl: Math.round(FONT_SIZE.xl * r),
    "2xl": Math.round(FONT_SIZE["2xl"] * r),
    "3xl": Math.round(FONT_SIZE["3xl"] * r),
    "4xl": Math.round(FONT_SIZE["4xl"] * r),
    content: contentSize, // absolute, NOT scaled
    code: codeSize, // absolute, NOT scaled
  };
}

function selectBaseTheme(key: RegisteredThemeKey, current: Theme, input: AppearanceInput): Theme {
  if (key === "light" && input.lightTheme) return input.lightTheme;
  if (key === "dark" && input.darkTheme) return input.darkTheme;
  return current;
}

/**
 * Patch every registered Unistyles theme with the user's appearance choices.
 * Both `light` and `dark` slots are patched so adaptive mode flips cleanly
 * between the selected light and dark themes with current fonts and syntax colors.
 */
export function applyAppearance(input: AppearanceInput): void {
  const ui = input.uiFontFamily.trim() || DEFAULT_UI_FONT_STACK;
  const mono = input.monoFontFamily.trim() || DEFAULT_MONO_FONT_STACK;
  const diffLineHeight = Math.round(input.codeFontSize * 1.5); // couple to code size
  const contentMaxWidth = themeContentMaxWidth(input.contentMaxWidth);
  const activeTheme = input.activeTheme ?? UnistylesRuntime.themeName;
  // Unistyles web emits after each registry patch. Updating the mounted theme
  // first ensures subscribers receive its new numeric tokens in this render;
  // updating it last makes the active theme appear one committed value behind.
  const themeKeys = activeTheme
    ? [activeTheme, ...ALL_THEME_KEYS.filter((key) => key !== activeTheme)]
    : ALL_THEME_KEYS;

  for (const key of themeKeys) {
    UnistylesRuntime.updateTheme(key, (t) => {
      const base = selectBaseTheme(key, t, input);
      const fontFamily = { ui, mono };
      const fontSize = scaleFontSize(
        input.uiBaseFontSize,
        input.contentFontSize,
        input.codeFontSize,
      );
      const lineHeight = { ...base.lineHeight, diff: diffLineHeight };
      if (base.colorScheme === "light") {
        return {
          ...base,
          fontFamily,
          fontSize,
          lineHeight,
          contentMaxWidth,
          colors: {
            ...base.colors,
            syntax: resolveSyntaxColors(input.syntaxTheme, base.colorScheme),
          },
        };
      }
      return {
        ...base,
        fontFamily,
        fontSize,
        lineHeight,
        contentMaxWidth,
        colors: {
          ...base.colors,
          syntax: resolveSyntaxColors(input.syntaxTheme, base.colorScheme),
        },
      };
    });
  }

  // Web: apply the UI font app-wide (RN-web stamps a default font on every text
  // element, so it can't be done through the theme alone). No-op on native.
  applyRootUiFont(ui);
}
