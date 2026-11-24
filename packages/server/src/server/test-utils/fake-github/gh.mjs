#!/usr/bin/env node
// A local stand-in for the gh CLI, so tests exercise Paseo's GitHub flows without GitHub.
// Repositories are bare git repos under PASEO_FAKE_GITHUB_DIR/repos/<owner>/<name>.git, and
// their pull requests, issues and commit statuses are records in a JSON file beside each one.
// installFakeGitHub() puts this on PATH and points git's github.com URLs at the same directory.
// The app's Playwright harness does the same for its test daemons.
//
// It answers only the commands the tests that use it send, directly or through the daemon.
// Anything else fails loudly, so a new call site shows up as a test failure, never as a request
// to the real GitHub. Add a command here when a test first needs it.
//
// GraphQL is not parsed. A query is recognised by its name, and the answer carries every field
// Paseo reads for that kind of object, whichever of them the query selected.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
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

function now() {
  return new Date().toISOString();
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
  "--search",
  "--sort",
  "--order",
  "--host",
  "-H",
]);
const FIELD_FLAGS = new Set(["-f", "-F", "--raw-field", "--field"]);

function parseArgs(args) {
  const parsed = { positional: [], flags: {}, fields: {} };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const assignment = /^(--[\w-]+)=(.*)$/s.exec(arg);
    if (FIELD_FLAGS.has(arg)) {
      const field = args[(index += 1)] ?? "";
      const separator = field.indexOf("=");
      parsed.fields[field.slice(0, separator)] = field.slice(separator + 1);
    } else if (VALUE_FLAGS.has(arg)) {
      parsed.flags[arg] = args[(index += 1)];
    } else if (assignment) {
      parsed.flags[assignment[1]] = assignment[2];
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

function slug(repo) {
  return `${repo.owner}/${repo.name}`;
}

function repoDir(repo) {
  return path.join(ROOT, "repos", repo.owner, `${repo.name}.git`);
}

function repoUrl(repo) {
  return `https://${HOST}/${slug(repo)}`;
}

function repoFromCwd() {
  const origin = tryGit(process.cwd(), ["config", "--get", "remote.origin.url"]);
  return origin?.includes(HOST) ? parseSlug(origin) : null;
}

function missingRepository(repo) {
  return `Could not resolve to a Repository with the name '${slug(repo)}'.`;
}

function requireRepo(args) {
  const repo = parseSlug(args.flags["-R"] ?? args.flags["--repo"]) ?? repoFromCwd();
  if (!repo) fail("fake gh: the current directory has no github.com remote");
  if (!existsSync(repoDir(repo))) fail(`GraphQL: ${missingRepository(repo)} (repository)`);
  return repo;
}

function createRepository(name) {
  const repo = { owner: LOGIN, name };
  mkdirSync(path.dirname(repoDir(repo)), { recursive: true });
  git(ROOT, ["init", "--quiet", "--bare", "--initial-branch", "main", repoDir(repo)]);
  return repo;
}

function listRepositories() {
  const reposDir = path.join(ROOT, "repos");
  return readdirSync(reposDir).flatMap((owner) =>
    readdirSync(path.join(reposDir, owner))
      .filter((entry) => entry.endsWith(".git"))
      .map((entry) => ({ owner, name: entry.slice(0, -".git".length) })),
  );
}

// A repository as `gh repo list` and `gh search repos` describe it. The first calls the slug
// nameWithOwner, the second fullName.
function describeRepository(repo) {
  return {
    id: `R_${slug(repo)}`,
    name: repo.name,
    nameWithOwner: slug(repo),
    fullName: slug(repo),
    description: "",
    isPrivate: true,
    updatedAt: statSync(repoDir(repo)).mtime.toISOString(),
    sshUrl: `git@${HOST}:${slug(repo)}.git`,
    url: repoUrl(repo),
  };
}

function printRepositories(repositories, args) {
  print(
    repositories
      .slice(0, Number(args.flags["--limit"] ?? 30))
      .map((repo) => pick(describeRepository(repo), args.flags["--json"])),
  );
}

function recordsPath(repo) {
  return path.join(ROOT, "repos", repo.owner, `${repo.name}.json`);
}

function deleteRepository(repo) {
  rmSync(repoDir(repo), { recursive: true, force: true });
  rmSync(recordsPath(repo), { force: true });
}

// Pull requests and issues share one number sequence, as on GitHub. Statuses are keyed by
// commit, then by context.
function readRecords(repo) {
  const file = recordsPath(repo);
  const empty = { pullRequests: [], issues: [], statuses: {} };
  return existsSync(file) ? { ...empty, ...JSON.parse(readFileSync(file, "utf8")) } : empty;
}

function updateRecords(repo, change) {
  const records = readRecords(repo);
  const result = change(records);
  const file = recordsPath(repo);
  writeFileSync(`${file}.${process.pid}`, JSON.stringify(records, null, 2));
  renameSync(`${file}.${process.pid}`, file);
  return result;
}

function nextNumber(records) {
  return records.pullRequests.length + records.issues.length + 1;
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

// The text gh's --search matches: nothing, a number, or part of a title.
function matchesSearch(item, search) {
  const text = String(search ?? "")
    .trim()
    .toLowerCase();
  return text === "" || String(item.number) === text || item.title.toLowerCase().includes(text);
}

function pick(value, fieldList) {
  if (typeof fieldList !== "string") return value;
  return Object.fromEntries(fieldList.split(",").map((field) => [field, value[field] ?? null]));
}

// `gh pr list` and `gh issue list`: open records unless --state says otherwise, newest first.
function listRecords(records, args, describe) {
  const state = String(args.flags["--state"] ?? "open").toUpperCase();
  return records
    .filter((record) => state === "ALL" || record.state === state)
    .filter((record) => !args.flags["--head"] || record.headRefName === args.flags["--head"])
    .filter((record) => matchesSearch(record, args.flags["--search"]))
    .toReversed()
    .slice(0, Number(args.flags["--limit"] ?? 30))
    .map((record) => pick(describe(record), args.flags["--json"]));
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
  return `${repoUrl(repo)}/pull/${number}`;
}

function pullRef(number) {
  return `refs/pull/${number}/head`;
}

// An open pull request's head follows its branch. A merged or closed one keeps the head it had.
function headOid(repo, record) {
  return (record.state === "OPEN" && branchOid(repo, record.headRefName)) || record.headRefOid;
}

// The statuses reported for a commit, as the check rollup lists them.
function statusContexts(repo, oid) {
  return Object.entries(readRecords(repo).statuses[oid] ?? {}).map(([context, status]) => ({
    __typename: "StatusContext",
    id: `SC_${oid}_${context}`,
    context,
    state: status.state.toUpperCase(),
    targetUrl: status.targetUrl,
    createdAt: status.createdAt,
  }));
}

function statusRollupState(contexts) {
  if (contexts.some((item) => item.state === "FAILURE" || item.state === "ERROR")) return "FAILURE";
  if (contexts.some((item) => item.state === "PENDING" || item.state === "EXPECTED")) {
    return "PENDING";
  }
  return contexts.length > 0 ? "SUCCESS" : null;
}

// Every field Paseo reads, in gh's `--json` spelling. GraphQL responses use the same names.
function describePullRequest(repo, record) {
  const open = record.state === "OPEN";
  const merges = open && mergedTree(repo, record) !== null;
  const mergeable = (open && (merges ? "MERGEABLE" : "CONFLICTING")) || "UNKNOWN";
  const mergeStateStatus = { MERGEABLE: "CLEAN", CONFLICTING: "DIRTY", UNKNOWN: "UNKNOWN" };
  const headRefOid = headOid(repo, record);
  return {
    number: record.number,
    url: pullRequestUrl(repo, record.number),
    title: record.title,
    body: record.body,
    state: record.state,
    isDraft: record.isDraft,
    baseRefName: record.baseRefName,
    headRefName: record.headRefName,
    headRefOid,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    mergedAt: record.mergedAt,
    mergeCommit: record.mergeCommit ? { oid: record.mergeCommit } : null,
    reviewDecision: "",
    mergeable,
    labels: [],
    headRepositoryOwner: { login: repo.owner },
    statusCheckRollup: statusContexts(repo, headRefOid),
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

function createPullRequest(repo, input) {
  const headRefOid = branchOid(repo, input.head);
  if (!headRefOid) fail(`fake gh: head branch "${input.head}" has not been pushed`);
  if (!branchOid(repo, input.base)) fail(`fake gh: base branch "${input.base}" does not exist`);
  const record = updateRecords(repo, (records) => {
    const created = {
      number: nextNumber(records),
      title: input.title ?? input.head,
      body: input.body ?? "",
      state: "OPEN",
      isDraft: input.draft === true,
      baseRefName: input.base,
      headRefName: input.head,
      headRefOid,
      createdAt: now(),
      updatedAt: now(),
      mergedAt: null,
      mergeCommit: null,
      comments: [],
    };
    records.pullRequests.push(created);
    return created;
  });
  // GitHub serves a pull request's head at refs/pull/N/head.
  git(repoDir(repo), ["symbolic-ref", pullRef(record.number), `refs/heads/${input.head}`]);
  return record;
}

function currentBranch() {
  return tryGit(process.cwd(), ["rev-parse", "--abbrev-ref", "HEAD"]);
}

// `gh pr view` and `gh pr merge` take a number, a URL, a branch, or nothing for the current branch.
function findPullRequest(repo, target) {
  const { pullRequests } = readRecords(repo);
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

function updatePullRequest(repo, number, change) {
  updateRecords(repo, (records) => {
    const record = records.pullRequests.find((candidate) => candidate.number === number);
    Object.assign(record, change, { updatedAt: now() });
  });
}

// Merges or closes a pull request, which pins its head.
function settlePullRequest(repo, record, change) {
  const headRefOid = headOid(repo, record);
  git(repoDir(repo), ["update-ref", "--no-deref", pullRef(record.number), headRefOid]);
  updatePullRequest(repo, record.number, { ...change, headRefOid });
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
  settlePullRequest(repo, record, { state: "MERGED", mergedAt: now(), mergeCommit: commit });
}

// ---- issues ----------------------------------------------------------------------------

function issueUrl(repo, number) {
  return `${repoUrl(repo)}/issues/${number}`;
}

function describeIssue(repo, record) {
  return {
    number: record.number,
    url: issueUrl(repo, record.number),
    title: record.title,
    body: record.body,
    state: record.state,
    labels: [],
    updatedAt: record.updatedAt,
  };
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
    return repo ? deleteRepository(repo) : unsupported();
  }
  if (action === "view") {
    return print(pick(repositoryFacts(requireRepo(args)), args.flags["--json"]));
  }
  if (action === "list") {
    const own = listRepositories().filter((repo) => repo.owner === LOGIN);
    return printRepositories(own, args);
  }
  // `gh repo create <name> --source=<dir> --push` publishes a local repository.
  if (action === "create" && target && args.flags["--source"] && args.flags["--push"]) {
    const repo = createRepository(target);
    git(args.flags["--source"], ["remote", "add", "origin", `${repoUrl(repo)}.git`]);
    git(args.flags["--source"], ["push", "--quiet", "--set-upstream", "origin", "HEAD"]);
    return print(repoUrl(repo));
  }
  return unsupported();
}

// The `gh pr` commands that act on one existing pull request.
const PULL_REQUEST_ACTIONS = {
  view(repo, record, args) {
    print(pick(describePullRequest(repo, record), args.flags["--json"]));
  },
  merge(repo, record, args) {
    if (args.flags["--auto"] || args.flags["--disable-auto"]) unsupported();
    const method = ["squash", "merge", "rebase"].find((name) => args.flags[`--${name}`]);
    mergePullRequest(repo, record, method);
    if (args.flags["--delete-branch"]) {
      git(repoDir(repo), ["update-ref", "-d", `refs/heads/${record.headRefName}`]);
    }
  },
  close(repo, record) {
    settlePullRequest(repo, record, { state: "CLOSED" });
  },
  comment(repo, record, args) {
    const comment = {
      id: record.comments.length + 1,
      body: args.flags["--body"],
      createdAt: now(),
    };
    updatePullRequest(repo, record.number, { comments: [...record.comments, comment] });
    print(`${pullRequestUrl(repo, record.number)}#issuecomment-${comment.id}`);
  },
};

function prCommand(args) {
  const [action, target] = args.positional;
  const repo = requireRepo(args);
  if (action === "list") {
    return print(
      listRecords(readRecords(repo).pullRequests, args, (record) =>
        describePullRequest(repo, record),
      ),
    );
  }
  if (action === "create") {
    const record = createPullRequest(repo, {
      title: args.flags["--title"],
      body: args.flags["--body"],
      head: args.flags["--head"] ?? currentBranch(),
      base: args.flags["--base"] ?? "main",
      draft: args.flags["--draft"],
    });
    return print(pullRequestUrl(repo, record.number));
  }
  if (!Object.hasOwn(PULL_REQUEST_ACTIONS, action)) return unsupported();
  return PULL_REQUEST_ACTIONS[action](repo, findPullRequest(repo, target), args);
}

function issueCommand(args) {
  const [action, target] = args.positional;
  const repo = requireRepo(args);
  if (action === "list") {
    return print(
      listRecords(readRecords(repo).issues, args, (record) => describeIssue(repo, record)),
    );
  }
  if (action === "create" && !args.flags["--label"]) {
    const number = updateRecords(repo, (records) => {
      records.issues.push({
        number: nextNumber(records),
        title: args.flags["--title"],
        body: args.flags["--body"] ?? "",
        state: "OPEN",
        updatedAt: now(),
      });
      return records.issues.at(-1).number;
    });
    return print(issueUrl(repo, number));
  }
  if (action === "close") {
    return updateRecords(repo, (records) => {
      const record = records.issues.find((candidate) => candidate.number === Number(target));
      if (!record) fail(`GraphQL: Could not resolve to an issue with the number of ${target}.`);
      Object.assign(record, { state: "CLOSED", updatedAt: now() });
    });
  }
  return unsupported();
}

// `gh search repos <text>` matches the text against owner/name.
function searchCommand(args) {
  const [kind, text] = args.positional;
  if (kind !== "repos" || !text) return unsupported();
  const matches = listRepositories().filter((repo) =>
    slug(repo).toLowerCase().includes(text.toLowerCase()),
  );
  return printRepositories(matches, args);
}

// Paseo asks which protocol to clone with.
function configCommand(args) {
  if (args.positional.join(" ") !== "get git_protocol") return unsupported();
  return print("https");
}

// ---- REST ------------------------------------------------------------------------------

function existingRepo(owner, name) {
  const repo = { owner, name };
  if (!existsSync(repoDir(repo))) fail("gh: Not Found (HTTP 404)");
  return repo;
}

function getUser(args) {
  const user = { login: LOGIN };
  const jq = args.flags["--jq"] ?? args.flags["-q"];
  return jq ? print(String(user[String(jq).replace(/^\./, "")])) : print(user);
}

function postRepository(args) {
  const created = createRepository(args.fields.name);
  print({ name: created.name, full_name: slug(created), private: true });
}

function postPullRequest(args, owner, name) {
  const repo = existingRepo(owner, name);
  const record = createPullRequest(repo, args.fields);
  print({
    number: record.number,
    url: `https://api.${HOST}/repos/${slug(repo)}/pulls/${record.number}`,
    html_url: pullRequestUrl(repo, record.number),
  });
}

function postStatus(args, owner, name, oid) {
  const { context, state, target_url: targetUrl = null } = args.fields;
  updateRecords(existingRepo(owner, name), (records) => {
    const status = { state, targetUrl, createdAt: now() };
    records.statuses[oid] = { ...records.statuses[oid], [context]: status };
  });
  print({ context, state });
}

const REST_ROUTES = [
  [/^GET user$/, getUser],
  [/^POST user\/repos$/, postRepository],
  [
    /^DELETE repos\/([\w.-]+)\/([\w.-]+)$/,
    (_args, owner, name) => deleteRepository({ owner, name }),
  ],
  [/^POST repos\/([\w.-]+)\/([\w.-]+)\/pulls$/, postPullRequest],
  [/^POST repos\/([\w.-]+)\/([\w.-]+)\/statuses\/([0-9a-f]+)$/, postStatus],
];

function restApi(args) {
  const method = String(args.flags["-X"] ?? args.flags["--method"] ?? "GET").toUpperCase();
  const request = `${method} ${args.positional[0] ?? ""}`;
  for (const [route, handle] of REST_ROUTES) {
    const match = route.exec(request);
    if (match) return handle(args, ...match.slice(1));
  }
  return unsupported();
}

// ---- GraphQL ---------------------------------------------------------------------------

function escapeHtml(text) {
  return text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]);
}

function connection(nodes) {
  return { nodes, pageInfo: { hasNextPage: false, endCursor: null } };
}

// A pull request as GraphQL returns it: the `--json` fields plus the connections and the head
// repository, which gh's JSON output spells differently or leaves out.
function pullRequestNode(repo, record) {
  const url = pullRequestUrl(repo, record.number);
  const described = describePullRequest(repo, record);
  const contexts = described.statusCheckRollup;
  const comments = record.comments.map((comment) => {
    const authorLogin = comment.author ?? LOGIN;
    return {
      id: `IC_${record.number}_${comment.id}`,
      body: comment.body,
      bodyHTML: `<p>${escapeHtml(comment.body)}</p>`,
      url: `${url}#issuecomment-${comment.id}`,
      createdAt: comment.createdAt,
      viewerDidAuthor: authorLogin === LOGIN,
      // No avatar, so the app under test does not load one from GitHub.
      author: {
        __typename: comment.isBot ? "Bot" : "User",
        login: authorLogin,
        url: `https://${HOST}/${authorLogin}`,
        avatarUrl: null,
      },
    };
  });
  const rollup =
    contexts.length > 0
      ? { state: statusRollupState(contexts), contexts: connection(contexts) }
      : null;
  return {
    ...described,
    reviewDecision: record.reviewDecision ?? null,
    statusCheckRollup: rollup,
    isCrossRepository: false,
    headRepository: { sshUrl: `git@${HOST}:${slug(repo)}.git`, url: repoUrl(repo) },
    reviews: connection([]),
    comments: connection(comments),
    reviewThreads: connection([]),
    commits: connection([
      {
        commit: {
          statusCheckRollup: rollup,
        },
      },
    ]),
  };
}

function findPullRequestNode(repo, number) {
  const record = readRecords(repo).pullRequests.find((candidate) => candidate.number === number);
  return record ? pullRequestNode(repo, record) : null;
}

// The value of a string argument such as `owner: "paseo-fake"` in a query's text.
function stringArgument(text, name) {
  const match = new RegExp(`\\b${name}: ("(?:[^"\\\\]|\\\\.)*")`).exec(text);
  return match ? JSON.parse(match[1]) : null;
}

// One aliased repository of a batch query. Which of its fields are filled in depends on the
// arguments the selection passes.
function batchRepository(repo, selection) {
  const { pullRequests } = readRecords(repo);
  const number = /\bpullRequest\(number: (\d+)\)/.exec(selection)?.[1];
  const headRefName = stringArgument(selection, "headRefName");
  const commitOid = stringArgument(selection, "oid");
  const repository = repositoryFacts(repo);
  if (number) repository.pullRequest = findPullRequestNode(repo, Number(number));
  if (headRefName) {
    const matches = pullRequests.filter((record) => record.headRefName === headRefName);
    repository.pullRequests = connection(
      matches.toReversed().map((record) => pullRequestNode(repo, record)),
    );
  }
  if (commitOid) {
    const carrying = pullRequests.filter((record) => headOid(repo, record) === commitOid);
    repository.headCommit = {
      associatedPullRequests: connection(carrying.map((record) => ({ number: record.number }))),
    };
  }
  return repository;
}

// Paseo polls many repositories in one query, each under an alias: t0, t1 and so on. One that
// does not exist comes back as null with an error, and gh prints the response before failing.
function batchQuery(query) {
  const resetAt = new Date(Date.now() + 3_600_000).toISOString();
  const data = { rateLimit: { limit: 5000, remaining: 5000, resetAt } };
  const errors = [];
  const parts = query.split(/^\s*((?:t|request)\d+): repository\(/m);
  for (let index = 1; index < parts.length; index += 2) {
    const alias = parts[index];
    const selection = parts[index + 1];
    const repo = {
      owner: stringArgument(selection, "owner"),
      name: stringArgument(selection, "name"),
    };
    const exists = existsSync(repoDir(repo));
    data[alias] = exists ? batchRepository(repo, selection) : null;
    if (!exists)
      errors.push({ type: "NOT_FOUND", path: [alias], message: missingRepository(repo) });
  }
  if (errors.length === 0) return print({ data });
  print({ data, errors });
  return fail(`gh: ${errors[0].message}`);
}

const PULL_REQUEST_QUERY =
  /query (PullRequestStatusFacts|PullRequestCheckoutTarget|PullRequestTimeline)\b/;
const BATCH_QUERY =
  /query (?:PaseoBatchPullRequest(?:Status|Checks)|PaseoWatchedChangeRequests|PaseoMixedPullRequestPoll)\b/;

function graphqlApi(args) {
  const query = args.fields.query ?? "";
  if (BATCH_QUERY.test(query)) return batchQuery(query);
  if (!PULL_REQUEST_QUERY.test(query)) return unsupported();
  const repo = { owner: args.fields.owner, name: args.fields.name };
  if (!existsSync(repoDir(repo))) fail(`GraphQL: ${missingRepository(repo)} (repository)`);
  return print({
    data: {
      repository: {
        ...repositoryFacts(repo),
        pullRequest: findPullRequestNode(repo, Number(args.fields.number)),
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
  if (command === "issue") return issueCommand(args);
  if (command === "search") return searchCommand(args);
  if (command === "config") return configCommand(args);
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
