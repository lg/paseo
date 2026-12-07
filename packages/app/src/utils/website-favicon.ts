export const WEBSITE_FAVICON_URL_TEMPLATE =
  "https://www.google.com/s2/favicons?domain={host}&sz=64";

const NON_PUBLIC_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".home",
  ".home.arpa",
  ".corp",
  ".invalid",
  ".test",
];

const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export interface WebsiteFaviconInfo {
  /** Normalized hostname (lowercased, without trailing dot). */
  hostname: string;
  /** Third-party favicon URL for public domains, or null for local/non-public hosts. */
  faviconUrl: string | null;
}

/**
 * Returns true when `hostname` is a public domain safe to resolve through a third-party
 * favicon service. Rejects localhost, single-label intranet hosts, IP literals, and
 * private/reserved local suffixes.
 */
export function isPublicWebsiteHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!normalized || !normalized.includes(".")) return false;
  if (normalized.includes(":") || normalized.startsWith("[") || IPV4_PATTERN.test(normalized)) {
    return false;
  }
  return !NON_PUBLIC_HOST_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/**
 * Resolves a Markdown link URL to its website favicon metadata.
 * Returns null for non-website links (workspace paths, mailto, commands, etc.).
 * Returns `{ hostname, faviconUrl: null }` for local/private HTTP(S) hosts so
 * callers render the fallback globe icon without sending private hostnames to a
 * third-party service.
 */
export function resolveWebsiteFavicon(
  url: string,
  urlTemplate: string = WEBSITE_FAVICON_URL_TEMPLATE,
): WebsiteFaviconInfo | null {
  const trimmed = url.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (/^www\./i.test(candidate)) {
    candidate = `https://${candidate}`;
  } else if (!/^https?:\/\//i.test(candidate)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!hostname) return null;

  return {
    hostname,
    faviconUrl: isPublicWebsiteHostname(hostname)
      ? urlTemplate.replace("{host}", encodeURIComponent(hostname))
      : null,
  };
}
