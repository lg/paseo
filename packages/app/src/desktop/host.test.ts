import { afterEach, describe, expect, it, vi } from "vitest";
import { getDesktopWindowChromeMode, isElectronRuntimeMac } from "./host";

const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

describe("isElectronRuntimeMac", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("respects an explicit non-Mac host platform even under a macOS user agent", () => {
    vi.stubGlobal("navigator", { userAgent: MAC_UA });
    vi.stubGlobal("window", { paseoDesktop: { platform: "win32" } });

    expect(isElectronRuntimeMac()).toBe(false);
    expect(getDesktopWindowChromeMode()).toBe("custom-windows");

    vi.stubGlobal("window", { paseoDesktop: { platform: "linux" } });
    expect(isElectronRuntimeMac()).toBe(false);
    expect(getDesktopWindowChromeMode()).toBe("custom-linux");
  });

  it("returns true for darwin host platforms", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" });
    vi.stubGlobal("window", { paseoDesktop: { platform: "darwin" } });

    expect(isElectronRuntimeMac()).toBe(true);
    expect(getDesktopWindowChromeMode()).toBe("native-mac");
  });

  it("falls back to the browser user agent when host platform is omitted", () => {
    vi.stubGlobal("navigator", { userAgent: MAC_UA });
    vi.stubGlobal("window", { paseoDesktop: {} });

    expect(isElectronRuntimeMac()).toBe(true);
  });
});
