import { createServer } from "node:http";
import registry from "./registry.fixture.json" with { type: "json" };

import securityPlugin from "./overview.fixture.json" with { type: "json" };

import overviewCorpus from "../../protocol/tests/fixtures/plugin-overview.json" with { type: "json" };
securityPlugin.readme +=
  "\n\n" +
  overviewCorpus
    .map(({ markdown }) => markdown + "\n\n```html\n" + markdown + "\n```")
    .join("\n\n");

// The two GitHub API reads every page makes: the star count and the release list.
const RELEASE_VERSION = "1.2.3";
const github = {
  "/repos/getpaseo/paseo": { stargazers_count: 12345 },
  "/repos/getpaseo/paseo/releases?per_page=10": [
    {
      tag_name: `v${RELEASE_VERSION}`,
      prerelease: false,
      draft: false,
      assets: [
        `Paseo-${RELEASE_VERSION}-arm64.dmg`,
        "Paseo-x86_64.AppImage",
        `Paseo-Setup-${RELEASE_VERSION}-x64.exe`,
        `Paseo-Setup-${RELEASE_VERSION}-arm64.exe`,
        `paseo-v${RELEASE_VERSION}-android.apk`,
      ].map((name) => ({ name })),
    },
  ],
};

// Serve the published registry contract so SSR and browser navigation use the same data.
createServer((request, response) => {
  response.setHeader("Content-Type", "application/json");
  if (request.url in github) {
    response.end(JSON.stringify(github[request.url]));
    return;
  }
  if (request.url === "/index.json") {
    response.end(JSON.stringify(registry));
    return;
  }
  const plugin = [securityPlugin, ...registry.plugins].find(
    (entry) => request.url === `/plugins/${entry.id}.json`,
  );
  response.statusCode = plugin ? 200 : 404;
  response.end(JSON.stringify(plugin ?? { error: "Plugin not found" }));
}).listen(8188, "127.0.0.1");
