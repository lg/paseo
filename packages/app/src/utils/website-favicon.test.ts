import { describe, expect, it } from "vitest";
import {
  isPublicWebsiteHostname,
  resolveWebsiteFavicon,
  WEBSITE_FAVICON_URL_TEMPLATE,
} from "./website-favicon";

describe("isPublicWebsiteHostname", () => {
  it("accepts public domains and subdomains", () => {
    expect(isPublicWebsiteHostname("github.com")).toBe(true);
    expect(isPublicWebsiteHostname("docs.expo.dev")).toBe(true);
    expect(isPublicWebsiteHostname("PASEO.SH.")).toBe(true);
    expect(isPublicWebsiteHostname("sub.example.co.uk")).toBe(true);
  });

  it("rejects localhost, single-label hosts, IPs, and private suffixes", () => {
    expect(isPublicWebsiteHostname("localhost")).toBe(false);
    expect(isPublicWebsiteHostname("app.localhost")).toBe(false);
    expect(isPublicWebsiteHostname("intranet")).toBe(false);
    expect(isPublicWebsiteHostname("printer.local")).toBe(false);
    expect(isPublicWebsiteHostname("db.internal")).toBe(false);
    expect(isPublicWebsiteHostname("router.lan")).toBe(false);
    expect(isPublicWebsiteHostname("nas.home.arpa")).toBe(false);
    expect(isPublicWebsiteHostname("site.invalid")).toBe(false);
    expect(isPublicWebsiteHostname("site.test")).toBe(false);
    expect(isPublicWebsiteHostname("127.0.0.1")).toBe(false);
    expect(isPublicWebsiteHostname("192.168.1.10")).toBe(false);
    expect(isPublicWebsiteHostname("[::1]")).toBe(false);
    expect(isPublicWebsiteHostname("::1")).toBe(false);
  });
});

describe("resolveWebsiteFavicon", () => {
  it("resolves public http(s) and www links to the Google S2 favicon URL", () => {
    expect(resolveWebsiteFavicon("https://github.com/getpaseo/paseo")).toEqual({
      hostname: "github.com",
      faviconUrl: "https://www.google.com/s2/favicons?domain=github.com&sz=64",
    });
    expect(resolveWebsiteFavicon("http://DOCS.EXPO.DEV/guides")).toEqual({
      hostname: "docs.expo.dev",
      faviconUrl: "https://www.google.com/s2/favicons?domain=docs.expo.dev&sz=64",
    });
    expect(resolveWebsiteFavicon("www.paseo.sh/docs")).toEqual({
      hostname: "www.paseo.sh",
      faviconUrl: "https://www.google.com/s2/favicons?domain=www.paseo.sh&sz=64",
    });
  });

  it("returns a null faviconUrl for localhost and private HTTP(S) hosts", () => {
    expect(resolveWebsiteFavicon("http://localhost:3000/dashboard")).toEqual({
      hostname: "localhost",
      faviconUrl: null,
    });
    expect(resolveWebsiteFavicon("http://127.0.0.1:8080/api")).toEqual({
      hostname: "127.0.0.1",
      faviconUrl: null,
    });
    expect(resolveWebsiteFavicon("https://my-host.local/status")).toEqual({
      hostname: "my-host.local",
      faviconUrl: null,
    });
  });

  it("returns null for non-website links", () => {
    expect(resolveWebsiteFavicon("src/index.ts")).toBeNull();
    expect(resolveWebsiteFavicon("/Users/lg/file.md")).toBeNull();
    expect(resolveWebsiteFavicon("#12")).toBeNull();
    expect(resolveWebsiteFavicon("mailto:hello@paseo.sh")).toBeNull();
    expect(resolveWebsiteFavicon("file:///tmp/test.png")).toBeNull();
    expect(resolveWebsiteFavicon("paseo://pending-link")).toBeNull();
    expect(resolveWebsiteFavicon("")).toBeNull();
  });

  it("supports a custom URL template", () => {
    expect(resolveWebsiteFavicon("https://paseo.sh", "https://icons.example/{host}.png")).toEqual({
      hostname: "paseo.sh",
      faviconUrl: "https://icons.example/paseo.sh.png",
    });
    expect(WEBSITE_FAVICON_URL_TEMPLATE).toContain("{host}");
  });
});
