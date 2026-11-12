import { env, waitUntil } from "cloudflare:workers";
import type { WebsiteCacheContext } from "./github-cache";

export function getWebsiteCacheContext(): WebsiteCacheContext {
  const { WEBSITE_CACHE, GITHUB_API_URL } = env as {
    WEBSITE_CACHE?: KVNamespace;
    GITHUB_API_URL?: string;
  };
  return { cache: WEBSITE_CACHE ?? null, waitUntil, githubApiUrl: GITHUB_API_URL };
}
