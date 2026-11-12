import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { externalServicesEnabled } from "./external-services.js";

// Load package-local .env.test first for integration/E2E credentials, then repo-root .env fallback.
const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
dotenv.config({ path: path.resolve(serverRoot, ".env.test"), override: true });
dotenv.config({ path: path.resolve(serverRoot, "../.env") });

process.env.PASEO_SUPERVISED = "0";
process.env.GIT_TERMINAL_PROMPT = "0";
process.env.GIT_SSH_COMMAND = "ssh -oBatchMode=yes";
process.env.SSH_ASKPASS = "/usr/bin/false";
process.env.SSH_ASKPASS_REQUIRE = "force";
process.env.DISPLAY = process.env.DISPLAY ?? "1";

// Tests stay off GitHub unless PASEO_TEST_EXTERNAL_SERVICES=1. gh reads its logins from
// GH_CONFIG_DIR, so a directory that does not exist makes `gh auth status` fail without a network
// call. The GitHub-backed tests and the daemon's forge probe all check that first.
if (!externalServicesEnabled()) {
  process.env.GH_CONFIG_DIR = path.join(tmpdir(), "paseo-test-no-gh-login");
  delete process.env.GH_TOKEN;
  delete process.env.GITHUB_TOKEN;
  // The speech e2e tests use OpenAI for speech when they find a key. Without one they use the
  // local models, or skip.
  delete process.env.OPENAI_API_KEY;
}
