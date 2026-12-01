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
