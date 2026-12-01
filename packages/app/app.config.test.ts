import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// Load the copies the Expo CLI uses for prebuild, not older hoisted ones.
const requireFromExpo = createRequire(require.resolve("expo/package.json"));
const requireFromExpoCli = createRequire(requireFromExpo.resolve("@expo/cli/package.json"));
const { getPrebuildConfigAsync } = requireFromExpoCli("@expo/prebuild-config");
const { compileModsAsync } = requireFromExpoCli(
  "@expo/config-plugins/build/plugins/mod-compiler.js",
);

interface ManifestEntry {
  $: Record<string, string>;
}

const originalFdroidFlag = process.env.PASEO_FDROID_BUILD;

async function resolveAndroidManifest() {
  const { exp } = await getPrebuildConfigAsync(__dirname, { platforms: ["android"] });
  await compileModsAsync(exp, {
    projectRoot: __dirname,
    introspect: true,
    platforms: ["android"],
    assertMissingModProviders: false,
  });
  return exp._internal.modResults.android.manifest.manifest;
}

interface StyleItem {
  $: { name: string };
  _: string;
}

interface StyleGroup {
  $: { name: string };
  item?: StyleItem[];
}

async function resolveAndroidAppThemeItems(): Promise<Record<string, string>> {
  const { exp } = await getPrebuildConfigAsync(__dirname, { platforms: ["android"] });
  await compileModsAsync(exp, {
    projectRoot: __dirname,
    introspect: true,
    platforms: ["android"],
    assertMissingModProviders: false,
  });
  const styles: StyleGroup[] = exp._internal.modResults.android.styles.resources.style;
  const appTheme = styles.find((style) => style.$.name === "AppTheme");
  return Object.fromEntries((appTheme?.item ?? []).map((item) => [item.$.name, item._]));
}

describe("Android app config", () => {
  afterEach(() => {
    if (originalFdroidFlag === undefined) {
      delete process.env.PASEO_FDROID_BUILD;
    } else {
      process.env.PASEO_FDROID_BUILD = originalFdroidFlag;
    }
  });

  it.each([
    ["Google Play", "0"],
    ["F-Droid", "1"],
  ])(
    "%s build installs on devices without a camera",
    async (_build, fdroidFlag) => {
      process.env.PASEO_FDROID_BUILD = fdroidFlag;
      const manifest = await resolveAndroidManifest();
      const permissions = (manifest["uses-permission"] ?? []).map(
        (entry: ManifestEntry) => entry.$["android:name"],
      );
      const features = (manifest["uses-feature"] ?? []).map((entry: ManifestEntry) => entry.$);

      expect(permissions).toContain("android.permission.CAMERA");
      expect(features).toEqual(
        expect.arrayContaining([
          { "android:name": "android.hardware.camera", "android:required": "false" },
          { "android:name": "android.hardware.camera.autofocus", "android:required": "false" },
        ]),
      );
    },
    30_000,
  );

  // Without it, a dark device paints AppCompat's #303030 between the splash and the first screen.
  it("paints the app window in the splash colour", async () => {
    const appTheme = await resolveAndroidAppThemeItems();
    expect(appTheme["android:windowBackground"]).toBe("@color/splashscreen_background");
  }, 30_000);
});

it("follows system rotation on Android", async () => {
  const manifest = await resolveAndroidManifest();
  const activity = manifest.application[0].activity.find(
    (entry: ManifestEntry) => entry.$["android:name"] === ".MainActivity",
  );
  expect(activity.$["android:screenOrientation"]).toBe("unspecified");
}, 30_000);

it("allows all orientations on iPhone and iPad", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const root = await mkdtemp(join(tmpdir(), "paseo-ios-config-"));
  try {
    const { exp } = await getPrebuildConfigAsync(__dirname, { platforms: ["ios"] });
    await compileModsAsync(exp, {
      projectRoot: root,
      introspect: true,
      platforms: ["ios"],
      assertMissingModProviders: false,
    });
    const plist = exp._internal.modResults.ios.infoPlist;
    const orientations = [
      "UIInterfaceOrientationPortrait",
      "UIInterfaceOrientationPortraitUpsideDown",
      "UIInterfaceOrientationLandscapeLeft",
      "UIInterfaceOrientationLandscapeRight",
    ];
    expect(plist.UISupportedInterfaceOrientations).toEqual(orientations);
    expect(plist["UISupportedInterfaceOrientations~ipad"]).toEqual(orientations);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);

// Scene startup is the integration boundary for the iOS keyboard window.
describe("hardware keyboard scene integration", () => {
  it("installs observation after Expo creates the scene window and is idempotent", () => {
    const {
      configureHardwareKeyboardAppDelegate,
    } = require("./modules/paseo-hardware-keyboard/app.plugin.js");
    const source =
      "import Expo\nclass Scene {\n  super.scene(scene, willConnectTo: session, options: connectionOptions)\n}\n";
    const configured = configureHardwareKeyboardAppDelegate(source);
    expect(configured).toContain("import PaseoHardwareKeyboard");
    expect(configured).toContain("PaseoHardwareKeyboardWindow.observing(window)");
    expect(configured.indexOf("super.scene")).toBeLessThan(
      configured.indexOf(".observing(window)"),
    );
    expect(configureHardwareKeyboardAppDelegate(configured)).toBe(configured);
  });
});

// Android Bold text bolds unstyled text at draw time after React Native measured it
// unbolded, which clips trailing words (#4057, #10152, #10850). The activity must opt out
// with a sparse Configuration() so other configuration fields still update live.
describe("Android Bold text opt-out", () => {
  const {
    configureIgnoreBoldTextMainActivity,
  } = require("./plugins/with-android-ignore-bold-text.js");
  const {
    configureDisplayMetricsActivity,
  } = require("./modules/paseo-display-metrics/app.plugin.js");
  const mainActivity = [
    "package sh.paseo",
    "import expo.modules.splashscreen.SplashScreenManager",
    "",
    "import android.os.Build",
    "import android.os.Bundle",
    "",
    "import com.facebook.react.ReactActivity",
    "",
    "class MainActivity : ReactActivity() {",
    "  override fun onCreate(savedInstanceState: Bundle?) {",
    "    super.onCreate(null)",
    "  }",
    "}",
    "",
  ].join("\n");

  it("zeroes fontWeightAdjustment on a sparse Configuration before attaching and is idempotent", () => {
    const configured = configureIgnoreBoldTextMainActivity(mainActivity);
    expect(configured).toMatch(/^import android\.content\.Context$/m);
    expect(configured).toMatch(/^import android\.content\.res\.Configuration$/m);
    expect(configured).toContain("override fun attachBaseContext(newBase: Context)");
    expect(configured).toContain("val override = Configuration()");
    expect(configured).not.toContain("Configuration(configuration)");
    expect(configured).toContain("override.fontWeightAdjustment = 0");
    expect(configured).toContain(
      "super.attachBaseContext(newBase.createConfigurationContext(override))",
    );
    expect(configured.indexOf("attachBaseContext")).toBeLessThan(configured.indexOf("onCreate"));
    expect(configureIgnoreBoldTextMainActivity(configured)).toBe(configured);
  });

  it("composes cleanly with withAndroidDisplayMetrics in both plugin orders", () => {
    const displayFirst = configureIgnoreBoldTextMainActivity(
      configureDisplayMetricsActivity(mainActivity),
    );
    const boldFirst = configureDisplayMetricsActivity(
      configureIgnoreBoldTextMainActivity(mainActivity),
    );

    for (const configured of [displayFirst, boldFirst]) {
      expect(configured).toContain("override fun attachBaseContext(newBase: Context)");
      expect(configured).toContain("val override = Configuration()");
      expect(configured).toContain("override.fontWeightAdjustment = 0");
      expect(configured).toContain("override fun onContentChanged()");
      expect(configured).toContain(
        "override fun onConfigurationChanged(newConfig: android.content.res.Configuration)",
      );
      expect(configured).toContain(
        "sh.paseo.displaymetrics.PaseoDisplayMetrics.syncWithWindow(this)",
      );
      expect(configureIgnoreBoldTextMainActivity(configured)).toBe(configured);
      expect(configureDisplayMetricsActivity(configured)).toBe(configured);
    }
  });

  it("fails the prebuild when the MainActivity template changes shape", () => {
    expect(() => configureIgnoreBoldTextMainActivity("package sh.paseo\n")).toThrow(
      /MainActivity class declaration/,
    );
  });

  it("fails the prebuild rather than duplicate an existing attachBaseContext override", () => {
    const withExistingOverride = mainActivity.replace(
      "override fun onCreate",
      "override fun attachBaseContext(newBase: Context) { super.attachBaseContext(newBase) }\n\n  override fun onCreate",
    );
    expect(() => configureIgnoreBoldTextMainActivity(withExistingOverride)).toThrow(
      /existing attachBaseContext override/,
    );
  });

  it("is registered in the app config", async () => {
    const { exp } = await getPrebuildConfigAsync(__dirname, { platforms: ["android"] });
    // Expo records function plugins by name.
    expect(exp.plugins).toContain("withAndroidIgnoreBoldText");
  }, 30_000);
});

// Expo caches app.config.js per process, so each variant resolves in its own.
function resolveVariantConfig(variant: string) {
  const getConfig = JSON.stringify(requireFromExpoCli.resolve("@expo/config"));
  const script = `const { getConfig } = require(${getConfig}); process.stdout.write(JSON.stringify(getConfig(${JSON.stringify(__dirname)}, { skipSDKVersionRequirement: true }).exp));`;
  return JSON.parse(
    execFileSync("node", ["-e", script], {
      env: { ...process.env, APP_VARIANT: variant },
    }).toString(),
  );
}

it("points only the lg variant at the fork's update channel", () => {
  const lg = resolveVariantConfig("lg");
  expect(lg.ios.bundleIdentifier).toBe("sh.paseo.lg");
  expect(lg.runtimeVersion).toEqual({ policy: "fingerprint" });
  expect(lg.updates.url).toBe(`https://u.expo.dev/${lg.extra.eas.projectId}`);
  expect(lg.updates.requestHeaders).toEqual({ "expo-channel-name": "lg" });
  expect(lg.owner).not.toBe("getpaseo");

  const production = resolveVariantConfig("production");
  expect(production.ios.bundleIdentifier).toBe("sh.paseo");
  expect(production.updates?.url).toBeUndefined();
  expect(production.owner).toBe("getpaseo");
}, 30_000);

describe("fingerprint.config.js", () => {
  const { createFingerprintConfig, stripNonIosExpoConfig } = require("./fingerprint.config.js");
  const requireFromExpoUpdates = createRequire(require.resolve("expo-updates/package.json"));
  const { isIgnoredPath } = requireFromExpoUpdates("@expo/fingerprint/build/utils/Path") as {
    isIgnoredPath: (filePath: string, ignorePaths: string[]) => boolean;
  };

  it("skips non-native config versions, package scripts, gitignore, and generated vendor files", () => {
    const config = createFingerprintConfig("lg");
    expect(config.sourceSkips).toEqual([
      "ExpoConfigVersions",
      "PackageJsonScriptsAll",
      "GitIgnore",
    ]);
    expect(config.ignorePaths).toEqual(
      expect.arrayContaining([
        "eas.json",
        "**/react-native-enriched-markdown/cpp/highlight/vendor/**/*",
        "**/react-native-enriched-markdown/ios/vendor/**/*",
        "**/node_modules/**/.applied-patches/**/*",
        "**/android/**/*",
        "plugins/with-android-*.js",
        "plugins/with-fdroid-autolinking.js",
      ]),
    );
  });

  it("ignores generated enriched-markdown assets and android subtrees across workspace and node_modules layouts", () => {
    const { ignorePaths } = createFingerprintConfig("lg");
    for (const ignored of [
      "../react-native-enriched-markdown/cpp/highlight/vendor/grammars/json/parser.c",
      "../react-native-enriched-markdown/cpp/highlight/vendor/tree-sitter/src/lib.c",
      "../react-native-enriched-markdown/cpp/highlight/vendor/generated-paseo/generated_registry.cpp",
      "../../node_modules/react-native-enriched-markdown/cpp/highlight/vendor/grammars/json/parser.c",
      "../react-native-enriched-markdown/ios/vendor/RaTeX.xcframework/Info.plist",
      "../react-native-enriched-markdown/android/src/main/java/Foo.kt",
      "../../node_modules/react-native-reanimated/android/build.gradle",
    ]) {
      expect(isIgnoredPath(ignored, ignorePaths), ignored).toBe(true);
    }

    for (const tracked of [
      "../react-native-enriched-markdown/ios/EnrichedMarkdown.mm",
      "../react-native-enriched-markdown/cpp/highlight/grammar-versions.json",
      "../react-native-enriched-markdown/ratex-version.json",
    ]) {
      expect(isIgnoredPath(tracked, ignorePaths), tracked).toBe(false);
    }
  });

  it("does not ignore Android native paths outside the iOS-only lg variant", () => {
    const config = createFingerprintConfig("production");
    expect(config.ignorePaths).not.toContain("**/android/**/*");
    expect(
      isIgnoredPath(
        "../react-native-enriched-markdown/android/src/main/java/Foo.kt",
        config.ignorePaths,
      ),
    ).toBe(false);
    expect(config.fileHookTransform).toBeUndefined();
  });

  it("strips android and web config from expoConfig while preserving iOS settings", () => {
    const input = JSON.stringify({
      android: { package: "sh.paseo.lg", permissions: ["CAMERA"] },
      ios: {
        appleTeamId: "FZ4YW5FZP9",
        bundleIdentifier: "sh.paseo.lg",
        infoPlist: { NSMicrophoneUsageDescription: "Mic" },
      },
      plugins: [
        "./modules/paseo-hardware-keyboard/app.plugin",
        "expo-router",
        "withAndroidOptionalCamera",
        ["expo-gradle-jvmargs", { xmx: "4096m" }],
        [
          "expo-build-properties",
          { android: { minSdkVersion: 29 }, ios: { enableSceneSupport: true } },
        ],
        ["withAndroidAsyncStorageSize", 64],
      ],
      web: { output: "single" },
    });

    const transformed = JSON.parse(
      stripNonIosExpoConfig({ type: "contents", id: "expoConfig" }, input, true),
    );
    expect(transformed).toEqual({
      ios: {
        appleTeamId: "FZ4YW5FZP9",
        bundleIdentifier: "sh.paseo.lg",
        infoPlist: { NSMicrophoneUsageDescription: "Mic" },
      },
      plugins: [
        "./modules/paseo-hardware-keyboard/app.plugin",
        "expo-router",
        ["expo-build-properties", { ios: { enableSceneSupport: true } }],
      ],
    });
  });

  it("leaves non-expoConfig sources untouched", () => {
    const chunk = Buffer.from("hello");
    expect(
      stripNonIosExpoConfig(
        { type: "file", filePath: "modules/paseo-menu/ios/A.swift" },
        chunk,
        true,
      ),
    ).toBe(chunk);
    expect(
      stripNonIosExpoConfig({ type: "contents", id: "expoAutolinkingConfig:ios" }, "{}", true),
    ).toBe("{}");
  });

  it("pins expo-updates to an exact version so unlocked installs do not float", () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies["expo-updates"]).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
