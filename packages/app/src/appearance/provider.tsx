import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { UnistylesRuntime } from "react-native-unistyles";
import { isWeb } from "@/constants/platform";
import { resolveContentMaxWidth, useAppSettings } from "@/hooks/use-settings";
import {
  rememberPluginThemeHost,
  usePluginThemeCatalog,
  type PluginThemeOption,
} from "@/plugins/themes";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  darkTheme,
  findBuiltInDarkTheme,
  findBuiltInLightTheme,
  lightTheme,
  type DarkTheme,
  type LightTheme,
  type ThemeMode,
} from "@/styles/theme";
import { applyAppearance } from "./apply";
import { AppearanceSystemBars } from "./system-bars";

export interface ThemeSelectionContextValue {
  mode: ThemeMode;
  lightThemeId: string;
  darkThemeId: string;
  lightPluginThemes: PluginThemeOption[];
  darkPluginThemes: PluginThemeOption[];
  selectMode: (mode: ThemeMode) => void;
  selectLightTheme: (id: string, pluginOption?: PluginThemeOption) => void;
  selectDarkTheme: (id: string, pluginOption?: PluginThemeOption) => void;
}

const ThemeSelectionContext = createContext<ThemeSelectionContextValue | null>(null);

function resolveLightTheme(
  id: string,
  lightPluginThemes: readonly PluginThemeOption[],
): { id: string; theme: LightTheme } {
  const builtIn = findBuiltInLightTheme(id);
  if (builtIn) return { id, theme: builtIn };
  const plugin = lightPluginThemes.find((option) => option.id === id);
  if (plugin && plugin.theme.colorScheme === "light") {
    return { id: plugin.id, theme: plugin.theme };
  }
  return { id: DEFAULT_LIGHT_THEME_ID, theme: lightTheme };
}

function resolveDarkTheme(
  id: string,
  darkPluginThemes: readonly PluginThemeOption[],
): { id: string; theme: DarkTheme } {
  const builtIn = findBuiltInDarkTheme(id);
  if (builtIn) return { id, theme: builtIn };
  const plugin = darkPluginThemes.find((option) => option.id === id);
  if (plugin && plugin.theme.colorScheme === "dark") {
    return { id: plugin.id, theme: plugin.theme };
  }
  return { id: DEFAULT_DARK_THEME_ID, theme: darkTheme };
}

function resolveActiveThemeSlot(mode: ThemeMode): "light" | "dark" {
  if (mode !== "auto") return mode;
  return UnistylesRuntime.colorScheme === "dark" ? "dark" : "light";
}

function applyThemeMode(mode: ThemeMode): void {
  if (mode === "auto") {
    UnistylesRuntime.setAdaptiveThemes(true);
    // Unistyles web calls setTheme before flipping hasAdaptiveThemes to true,
    // leaving a `.light`/`.dark` class on `:root` that overrides media queries.
    if (isWeb && typeof document !== "undefined") {
      document.documentElement.classList.remove("light", "dark");
    }
    return;
  }

  UnistylesRuntime.setAdaptiveThemes(false);
  UnistylesRuntime.setTheme(mode);
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const { settings, updateSettings, isLoading } = useAppSettings();
  const hasAppliedInitialRef = useRef(false);
  const lastAppliedKeyRef = useRef<string | null>(null);
  const pluginThemes = usePluginThemeCatalog();

  const lightPluginThemes = useMemo(
    () => pluginThemes.filter((option) => option.theme.colorScheme === "light"),
    [pluginThemes],
  );
  const darkPluginThemes = useMemo(
    () => pluginThemes.filter((option) => option.theme.colorScheme === "dark"),
    [pluginThemes],
  );

  // COMPAT(legacyTheme): promote a pre-split `theme: "plugin"` once its plugin loads.
  const legacyPluginMatch = useMemo(() => {
    if (!settings.legacyPluginThemeId) return null;
    return pluginThemes.find((option) => option.id === settings.legacyPluginThemeId) ?? null;
  }, [pluginThemes, settings.legacyPluginThemeId]);

  useEffect(() => {
    if (isLoading || !legacyPluginMatch) return;
    if (legacyPluginMatch.theme.colorScheme === "light") {
      void updateSettings({
        themeMode: "light",
        lightTheme: legacyPluginMatch.id,
        legacyPluginThemeId: null,
      });
    } else {
      void updateSettings({
        themeMode: "dark",
        darkTheme: legacyPluginMatch.id,
        legacyPluginThemeId: null,
      });
    }
  }, [isLoading, legacyPluginMatch, updateSettings]);

  const effectiveMode: ThemeMode = legacyPluginMatch
    ? legacyPluginMatch.theme.colorScheme
    : settings.themeMode;
  const effectiveLightId =
    legacyPluginMatch?.theme.colorScheme === "light" ? legacyPluginMatch.id : settings.lightTheme;
  const effectiveDarkId =
    legacyPluginMatch?.theme.colorScheme === "dark" ? legacyPluginMatch.id : settings.darkTheme;

  const resolvedLight = useMemo(
    () => resolveLightTheme(effectiveLightId, lightPluginThemes),
    [effectiveLightId, lightPluginThemes],
  );
  const resolvedDark = useMemo(
    () => resolveDarkTheme(effectiveDarkId, darkPluginThemes),
    [effectiveDarkId, darkPluginThemes],
  );

  const contentMaxWidth = resolveContentMaxWidth(settings);
  const appearanceKey = isLoading
    ? null
    : [
        settings.uiFontFamily,
        settings.monoFontFamily,
        settings.uiBaseFontSize,
        settings.contentFontSize,
        settings.codeFontSize,
        contentMaxWidth ?? "",
        settings.syntaxTheme,
        effectiveMode,
        resolvedLight.id,
        resolvedDark.id,
      ].join("|");

  // Apply the first loaded appearance synchronously so startup mounts screens on the same commit
  // instead of returning null for an extra effect + setState round-trip.
  if (!hasAppliedInitialRef.current && !isLoading) {
    hasAppliedInitialRef.current = true;
    lastAppliedKeyRef.current = appearanceKey;
    applyAppearance({
      uiFontFamily: settings.uiFontFamily,
      monoFontFamily: settings.monoFontFamily,
      uiBaseFontSize: settings.uiBaseFontSize,
      contentFontSize: settings.contentFontSize,
      codeFontSize: settings.codeFontSize,
      contentMaxWidth,
      syntaxTheme: settings.syntaxTheme,
      activeTheme: resolveActiveThemeSlot(effectiveMode),
      lightTheme: resolvedLight.theme,
      darkTheme: resolvedDark.theme,
    });
    applyThemeMode(effectiveMode);
  }

  useEffect(() => {
    if (isLoading || appearanceKey === lastAppliedKeyRef.current) return;
    lastAppliedKeyRef.current = appearanceKey;
    applyAppearance({
      uiFontFamily: settings.uiFontFamily,
      monoFontFamily: settings.monoFontFamily,
      uiBaseFontSize: settings.uiBaseFontSize,
      contentFontSize: settings.contentFontSize,
      codeFontSize: settings.codeFontSize,
      contentMaxWidth,
      syntaxTheme: settings.syntaxTheme,
      activeTheme: resolveActiveThemeSlot(effectiveMode),
      lightTheme: resolvedLight.theme,
      darkTheme: resolvedDark.theme,
    });
    applyThemeMode(effectiveMode);
  }, [
    isLoading,
    appearanceKey,
    effectiveMode,
    resolvedLight.theme,
    resolvedDark.theme,
    settings.uiFontFamily,
    settings.monoFontFamily,
    settings.uiBaseFontSize,
    settings.contentFontSize,
    settings.codeFontSize,
    contentMaxWidth,
    settings.syntaxTheme,
  ]);

  const selectMode = useCallback(
    (mode: ThemeMode) => {
      void updateSettings({ themeMode: mode, legacyPluginThemeId: null });
    },
    [updateSettings],
  );

  const selectLightTheme = useCallback(
    (id: string, pluginOption?: PluginThemeOption) => {
      if (pluginOption) rememberPluginThemeHost(pluginOption);
      void updateSettings({ lightTheme: id, legacyPluginThemeId: null });
    },
    [updateSettings],
  );

  const selectDarkTheme = useCallback(
    (id: string, pluginOption?: PluginThemeOption) => {
      if (pluginOption) rememberPluginThemeHost(pluginOption);
      void updateSettings({ darkTheme: id, legacyPluginThemeId: null });
    },
    [updateSettings],
  );

  const value = useMemo(
    () => ({
      mode: effectiveMode,
      lightThemeId: resolvedLight.id,
      darkThemeId: resolvedDark.id,
      lightPluginThemes,
      darkPluginThemes,
      selectMode,
      selectLightTheme,
      selectDarkTheme,
    }),
    [
      effectiveMode,
      resolvedLight.id,
      resolvedDark.id,
      lightPluginThemes,
      darkPluginThemes,
      selectMode,
      selectLightTheme,
      selectDarkTheme,
    ],
  );

  // The first settings load changes appearance keys. Mount screens only after applying it
  // so startup does not destroy and recreate an already-visible workspace.
  if (!hasAppliedInitialRef.current) return null;

  return (
    <ThemeSelectionContext.Provider value={value}>
      <AppearanceSystemBars />
      {children}
    </ThemeSelectionContext.Provider>
  );
}

export function useThemeSelection(): ThemeSelectionContextValue {
  const selection = useContext(ThemeSelectionContext);
  if (selection === null) throw new Error("useThemeSelection requires AppearanceProvider");
  return selection;
}
