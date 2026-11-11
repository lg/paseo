import path from "node:path";

// Daemon config that runs Codex as the scripted app-server in e2e/fixtures/catalog-codex.mjs,
// so a spec can create Codex agents without the real CLI or its service.
export const FAKE_CODEX_DAEMON_CONFIG = {
  version: 1,
  agents: {
    providers: {
      codex: {
        enabled: true,
        command: [process.execPath, path.resolve("e2e/fixtures/catalog-codex.mjs")],
      },
    },
  },
};

export const FAKE_CODEX_MODEL = "gpt-6.1-sol";
export const FAKE_CODEX_THINKING = "medium";
