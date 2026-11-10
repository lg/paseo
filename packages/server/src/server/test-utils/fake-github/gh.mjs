#!/usr/bin/env node
// A local stand-in for the gh CLI, so tests exercise Paseo's GitHub flows without GitHub.
// Repositories are bare git repos under PASEO_FAKE_GITHUB_DIR/repos/<owner>/<name>.git, and
// pull requests are records in a JSON file beside each one. installFakeGitHub() puts this on
// PATH and points git's github.com URLs at the same directory.
//
// It answers only the commands the tests that use it send, directly or through the daemon.
// Anything else fails loudly, so a new call site shows up as a test failure, never as a request
// to the real GitHub. Add a command here when a test first needs it.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const ROOT = process.env.PASEO_FAKE_GITHUB_DIR;
const LOGIN = "paseo-fake";
const HOST = "github.com";
const TOKEN = "fake-token";
const argv = process.argv.slice(2);

class GhError extends Error {}

function fail(message) {
  throw new GhError(message);
}

function unsupported() {
  fail(`fake gh: unsupported command: gh ${argv.join(" ")}`);
}

function print(value) {
  process.stdout.write(typeof value === "string" ? `${value}\n` : JSON.stringify(value));
}

function git(dir, args, options = {}) {
  return execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: LOGIN,
      GIT_AUTHOR_EMAIL: `${LOGIN}@users.noreply.github.com`,
      GIT_COMMITTER_NAME: "GitHub",
      GIT_COMMITTER_EMAIL: "noreply@github.com",
    },
    ...options,
  }).trim();
}

function tryGit(dir, args) {
  try {
    return git(dir, args);
  } catch {
    return null;
  }
}

// ---- arguments -------------------------------------------------------------------------

const VALUE_FLAGS = new Set([
  "-R",
  "--repo",
  "--json",
  "--jq",
  "-q",
  "-X",
  "--method",
  "--hostname",
  "--state",
  "--head",
  "--base",
  "--limit",
  "--title",
  "--body",
  "-H",
]);
const FIELD_FLAGS = new Set(["-f", "-F", "--raw-field", "--field"]);

function parseArgs(args) {
  const parsed = { positional: [], flags: {}, fields: {} };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (FIELD_FLAGS.has(arg)) {
      const field = args[(index += 1)] ?? "";
      const separator = field.indexOf("=");
      parsed.fields[field.slice(0, separator)] = field.slice(separator + 1);
    } else if (VALUE_FLAGS.has(arg)) {
      parsed.flags[arg] = args[(index += 1)];
    } else if (arg.startsWith("-")) {
      parsed.flags[arg] = true;
    } else {
      parsed.positional.push(arg);
    }
  }
  return parsed;
}

// ---- repositories ----------------------------------------------------------------------

function parseSlug(value) {
  const match = /(?:github\.com[:/])?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(value ?? "");
  return match ? { owner: match[1], name: match[2] } : null;
}

function repoDir(repo) {
  return path.join(ROOT, "repos", repo.owner, `${repo.name}.git`);
}

function repoFromCwd() {
  const origin = tryGit(process.cwd(), ["config", "--get", "remote.origin.url"]);
  return origin?.includes(HOST) ? parseSlug(origin) : null;
}

function requireRepo(args) {
  const repo = parseSlug(args.flags["-R"] ?? args.flags["--repo"]) ?? repoFromCwd();
  if (!repo || !existsSync(repoDir(repo))) {
    const slug = repo ? `${repo.owner}/${repo.name}` : "the current directory";
    fail(`GraphQL: Could not resolve to a Repository with the name '${slug}'. (repository)`);
  }
  return repo;
}

function recordsPath(repo) {
  return path.join(ROOT, "repos", repo.owner, `${repo.name}.json`);
}

function readPullRequests(repo) {
  const file = recordsPath(repo);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
}

function writePullRequests(repo, pullRequests) {
  const file = recordsPath(repo);
  writeFileSync(`${file}.${process.pid}`, JSON.stringify(pullRequests, null, 2));
  renameSync(`${file}.${process.pid}`, file);
}

function repositoryFacts(repo) {
  return {
    owner: { login: repo.owner },
    name: repo.name,
    isFork: false,
    parent: null,
    autoMergeAllowed: false,
    mergeCommitAllowed: true,
    squashMergeAllowed: true,
    rebaseMergeAllowed: true,
    viewerDefaultMergeMethod: "MERGE",
  };
}

// ---- pull requests ---------------------------------------------------------------------

function branchOid(repo, branch) {
  return tryGit(repoDir(repo), ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
}

// The merged tree of base and head, or null when they conflict.
function mergedTree(repo, record) {
  const base = branchOid(repo, record.baseRefName);
  const head = branchOid(repo, record.headRefName);
  if (!base || !head) return null;
  return tryGit(repoDir(repo), ["merge-tree", "--write-tree", base, head])?.split("\n")[0] ?? null;
}

function pullRequestUrl(repo, number) {
  return `https://${HOST}/${repo.owner}/${repo.name}/pull/${number}`;
}

// Every field Paseo reads, in gh's `--json` spelling. GraphQL responses use the same names.
function describePullRequest(repo, record) {
  const open = record.state === "OPEN";
  const merges = open && mergedTree(repo, record) !== null;
  const mergeable = (open && (merges ? "MERGEABLE" : "CONFLICTING")) || "UNKNOWN";
  const mergeStateStatus = { MERGEABLE: "CLEAN", CONFLICTING: "DIRTY", UNKNOWN: "UNKNOWN" };
  return {
    number: record.number,
    url: pullRequestUrl(repo, record.number),
    title: record.title,
    body: record.body,
    state: record.state,
    isDraft: false,
    baseRefName: record.baseRefName,
    headRefName: record.headRefName,
    headRefOid: (open && branchOid(repo, record.headRefName)) || record.headRefOid,
    createdAt: record.createdAt,
    updatedAt: record.mergedAt ?? record.createdAt,
    mergedAt: record.mergedAt,
    mergeCommit: record.mergeCommit ? { oid: record.mergeCommit } : null,
    reviewDecision: "",
    mergeable,
    labels: [],
    headRepositoryOwner: { login: repo.owner },
    statusCheckRollup: [],
    mergeStateStatus: mergeStateStatus[mergeable],
    autoMergeRequest: null,
    viewerCanEnableAutoMerge: false,
    viewerCanDisableAutoMerge: false,
    viewerCanMergeAsAdmin: false,
    viewerCanUpdateBranch: false,
    isMergeQueueEnabled: false,
    isInMergeQueue: false,
  };
}

function pick(value, fieldList) {
  if (typeof fieldList !== "string") return value;
  return Object.fromEntries(fieldList.split(",").map((field) => [field, value[field] ?? null]));
}

function createPullRequest(repo, input) {
  const headRefOid = branchOid(repo, input.head);
  if (!headRefOid) fail(`fake gh: head branch "${input.head}" has not been pushed`);
  if (!branchOid(repo, input.base)) fail(`fake gh: base branch "${input.base}" does not exist`);
  const pullRequests = readPullRequests(repo);
  const record = {
    number: pullRequests.length + 1,
    title: input.title ?? input.head,
    body: input.body ?? "",
    state: "OPEN",
    baseRefName: input.base,
    headRefName: input.head,
    headRefOid,
    createdAt: new Date().toISOString(),
    mergedAt: null,
    mergeCommit: null,
  };
  writePullRequests(repo, [...pullRequests, record]);
  return record;
}

function currentBranch() {
  return tryGit(process.cwd(), ["rev-parse", "--abbrev-ref", "HEAD"]);
}

// `gh pr view` and `gh pr merge` take a number, a URL, a branch, or nothing for the current branch.
function findPullRequest(repo, target) {
  const pullRequests = readPullRequests(repo);
  const number = /^\d+$/.test(target ?? "") ? Number(target) : /\/pull\/(\d+)/.exec(target ?? "");
  if (number) {
    const wanted = typeof number === "number" ? number : Number(number[1]);
    const found = pullRequests.find((record) => record.number === wanted);
    if (found) return found;
    fail(
      `GraphQL: Could not resolve to a PullRequest with the number of ${wanted}. (repository.pullRequest)`,
    );
  }
  const branch = target ?? currentBranch();
  const found = pullRequests.findLast((record) => record.headRefName === branch);
  if (found) return found;
  return fail(`no pull requests found for branch "${branch}"`);
}

function mergePullRequest(repo, record, method) {
  const dir = repoDir(repo);
  const base = branchOid(repo, record.baseRefName);
  const head = branchOid(repo, record.headRefName);
  const tree = mergedTree(repo, record);
  if (record.state !== "OPEN") fail(`Pull request #${record.number} is not open`);
  if (!base || !head || !tree) fail(`Pull request #${record.number} is not mergeable`);
  const message = `${record.title} (#${record.number})`;
  const parents = { squash: [base], merge: [base, head] }[method];
  if (!parents) fail(`fake gh: ${method} merges are not supported`);
  const commit = git(dir, [
    "commit-tree",
    tree,
    ...parents.flatMap((parent) => ["-p", parent]),
    "-m",
    message,
  ]);
  git(dir, ["update-ref", `refs/heads/${record.baseRefName}`, commit, base]);
  return { ...record, state: "MERGED", headRefOid: head, mergeCommit: commit };
}

// ---- commands --------------------------------------------------------------------------

function auth(args) {
  if (args[0] === "token") return print(TOKEN);
  if (args[0] !== "status") return unsupported();
  return print(
    [
      HOST,
      `  ✓ Logged in to ${HOST} account ${LOGIN} (fake)`,
      "  - Active account: true",
      "  - Git operations protocol: https",
      "  - Token scopes: 'delete_repo', 'repo', 'workflow'",
    ].join("\n"),
  );
}

function repoCommand(args) {
  const [action, target] = args.positional;
  if (action === "delete") {
    const repo = parseSlug(target);
    if (!repo) return unsupported();
    rmSync(repoDir(repo), { recursive: true, force: true });
    rmSync(recordsPath(repo), { force: true });
    return undefined;
  }
  if (action === "view") {
    return print(pick(repositoryFacts(requireRepo(args)), args.flags["--json"]));
  }
  return unsupported();
}

function prCommand(args) {
  const [action, target] = args.positional;
  const repo = requireRepo(args);
  if (action === "view") {
    return print(
      pick(describePullRequest(repo, findPullRequest(repo, target)), args.flags["--json"]),
    );
  }
  if (action === "list") {
    const state = String(args.flags["--state"] ?? "open").toUpperCase();
    const matches = readPullRequests(repo)
      .filter((record) => state === "ALL" || record.state === state)
      .filter((record) => !args.flags["--head"] || record.headRefName === args.flags["--head"])
      .toReversed()
      .slice(0, Number(args.flags["--limit"] ?? 30));
    return print(
      matches.map((record) => pick(describePullRequest(repo, record), args.flags["--json"])),
    );
  }
  if (action === "create") {
    const record = createPullRequest(repo, {
      title: args.flags["--title"],
      body: args.flags["--body"],
      head: args.flags["--head"] ?? currentBranch(),
      base: args.flags["--base"] ?? "main",
    });
    return print(pullRequestUrl(repo, record.number));
  }
  if (action === "merge") {
    if (args.flags["--auto"] || args.flags["--disable-auto"]) return unsupported();
    const method = ["squash", "merge", "rebase"].find((name) => args.flags[`--${name}`]);
    const record = findPullRequest(repo, target);
    const merged = {
      ...mergePullRequest(repo, record, method),
      mergedAt: new Date().toISOString(),
    };
    writePullRequests(
      repo,
      readPullRequests(repo).map((other) => (other.number === merged.number ? merged : other)),
    );
    if (args.flags["--delete-branch"]) {
      git(repoDir(repo), ["update-ref", "-d", `refs/heads/${record.headRefName}`]);
    }
    return undefined;
  }
  return unsupported();
}

function restApi(args) {
  const method = String(args.flags["-X"] ?? args.flags["--method"] ?? "GET").toUpperCase();
  const route = args.positional[0] ?? "";
  const repoRoute = /^repos\/([\w.-]+)\/([\w.-]+)(\/pulls)?$/.exec(route);
  const repo = repoRoute ? { owner: repoRoute[1], name: repoRoute[2] } : null;

  if (method === "GET" && route === "user") {
    const user = { login: LOGIN };
    const jq = args.flags["--jq"] ?? args.flags["-q"];
    return jq ? print(String(user[String(jq).replace(/^\./, "")])) : print(user);
  }
  if (method === "POST" && route === "user/repos") {
    const created = { owner: LOGIN, name: args.fields.name };
    mkdirSync(path.dirname(repoDir(created)), { recursive: true });
    git(ROOT, ["init", "--quiet", "--bare", "--initial-branch", "main", repoDir(created)]);
    return print({ name: created.name, full_name: `${LOGIN}/${created.name}`, private: true });
  }
  if (method === "DELETE" && repo && !repoRoute[3]) {
    return repoCommand({ positional: ["delete", `${repo.owner}/${repo.name}`] });
  }
  if (method === "POST" && repo && repoRoute[3] && existsSync(repoDir(repo))) {
    const record = createPullRequest(repo, args.fields);
    return print({
      number: record.number,
      url: `https://api.${HOST}/repos/${repo.owner}/${repo.name}/pulls/${record.number}`,
      html_url: pullRequestUrl(repo, record.number),
    });
  }
  return unsupported();
}

function graphqlApi(args) {
  if (!/query PullRequestStatusFacts\b/.test(args.fields.query ?? "")) return unsupported();
  const repo = { owner: args.fields.owner, name: args.fields.name };
  if (!existsSync(repoDir(repo))) {
    fail(
      `GraphQL: Could not resolve to a Repository with the name '${repo.owner}/${repo.name}'. (repository)`,
    );
  }
  const record = readPullRequests(repo).find(
    (candidate) => candidate.number === Number(args.fields.number),
  );
  return print({
    data: {
      repository: {
        ...repositoryFacts(repo),
        pullRequest: record ? describePullRequest(repo, record) : null,
      },
    },
  });
}

function main() {
  if (!ROOT) fail("fake gh: PASEO_FAKE_GITHUB_DIR is not set");
  appendFileSync(path.join(ROOT, "calls.log"), `${JSON.stringify(argv)}\n`);
  const [command, ...rest] = argv;
  if (command === "--version" || command === "version") return print("gh version 2.0.0 (fake)");
  // `gh auth status -h github.com` uses -h for the host, unlike every other command.
  if (command === "auth") return auth(rest);
  const args = parseArgs(rest);
  if (command === "repo") return repoCommand(args);
  if (command === "pr") return prCommand(args);
  if (command === "api" && args.positional[0] === "graphql") return graphqlApi(args);
  if (command === "api") return restApi(args);
  return unsupported();
}

try {
  main();
} catch (error) {
  if (!(error instanceof GhError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
