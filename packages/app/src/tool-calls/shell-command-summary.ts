import { getParserForFile } from "@getpaseo/highlight";
import { stripCwdPrefix } from "@getpaseo/protocol/path-utils";
import type { ResolvedShellHost } from "@getpaseo/protocol/messages";

export type ShellTargetHopKind = "jump" | "ssh" | "container" | "k8s" | "vm";

export interface ShellTargetHop {
  kind: ShellTargetHopKind;
  label: string;
}

export interface ShellCommandSummary {
  /** Structured hops the command walks through when it isn't running directly on this machine. */
  hops?: ShellTargetHop[];
  /** A route uses chevrons. Independent SSH destinations use commas. */
  target?: string;
  /** The command a reader cares about, on one line. */
  command: string;
}

// The patterns below come from agent transcripts. Agents wrap most commands in the same
// boilerplate: a `cd` into the workspace, ssh flags, scratch variables, and a `| tail -N`
// to cap the output. A row has one line, so the boilerplate pushes the command out of view.

const SSH_FLAGS_WITH_VALUE = new Set("BbcDEeFIiJLlmOoPpQRSWw");
// Flags that make `ssh` exit locally or skip executing a remote command.
const SSH_NON_EXEC_FLAGS = new Set("GNOVQ");
// Inside a ProxyCommand, `-N` is valid alongside `-W %h:%p`.
const SSH_PROXY_NON_EXEC_FLAGS = new Set("GOVQ");
const SCP_FLAGS_WITH_VALUE = new Set("cFiJloPS");
const MOSH_FLAGS_WITH_VALUE = new Set(["--ssh", "--port", "-p", "--bind-server", "--family"]);
const DOCKER_EXEC_FLAGS_WITH_VALUE = new Set([
  "-e",
  "--env",
  "--env-file",
  "-u",
  "--user",
  "-w",
  "--workdir",
]);
const DOCKER_COMPOSE_GLOBAL_FLAGS_WITH_VALUE = new Set([
  "-f",
  "--file",
  "-p",
  "--project-name",
  "--project-directory",
  "--env-file",
  "--profile",
]);
const KUBECTL_FLAGS_WITH_VALUE = new Set([
  "-n",
  "--namespace",
  "-c",
  "--container",
  "--context",
  "--kubeconfig",
  "-s",
  "--server",
  "--cluster",
  "--user",
  "--request-timeout",
  "--pod-running-timeout",
]);
const INCUS_EXEC_FLAGS_WITH_VALUE = new Set([
  "--env",
  "--cwd",
  "--user",
  "--group",
  "--mode",
  "--project",
]);
const MAX_SSH_NESTING = 4;

const LEADING_NOISE = [
  /^\s+/,
  /^#[^\n]*\n/,
  /^unset\s+(?:\$\([^)]*\)|[^;&|\n])+?\s*(?:;|&&|\n)/,
  /^env\s+(?:-u\s+\S+\s+)+/,
  /^(?:export\s+)?[A-Za-z_]\w*=(?:"(?:[^"`$]|\$(?!\())*"|'[^']*'|(?!(?:\$\(|`))[^\s;&|]+)\s*(?:;|&&|\n)/,
  /^set\s+[-+][a-z]+\s*(?:;|&&|\n)/,
  /^(?:source|\.)\s+\S+(?:\s+2>\/dev\/null)?\s*(?:;|&&|\n)/,
  /^sleep\s+\d+\s*(?:;|&&|\n)/,
  /^timeout\s+\d+[smh]?\s+/,
];

const TRAILING_NOISE = [
  /\s*(?:2>&1\s*)?\|\s*(?:tail|head)(?:\s+-n)?(?:\s+-?\d+)?\s*$/,
  /\s*2>(?:&1|\/dev\/null)\s*$/,
  /\s*;\s*echo\s+["']?(?:exit[=: ]*)?\$\?["']?\s*$/,
];

// Optional directory prefix on a binary, like `/opt/homebrew/bin/` or `/usr/bin/`.
const BIN_PATH = String.raw`(?:~?\/(?:[\w.+@-]+\/)*)?`;
const SUDO_PREFIX = `(?:${BIN_PATH}sudo\\s+(?:-n\\s+)?)?`;
// Shell keywords, `timeout`, or inline `VAR=val` prefixes that can precede a command.
const INLINE_PREFIX = `(?:(?:if|then|elif|else|do|while|until|!)\\s+|${BIN_PATH}g?timeout\\s+\\d+[smh]?\\s+|[A-Za-z_]\\w*=(?:"[^"]*"|'[^']*'|[^\\s;&|()]*)\\s+)*`;
// A command word starts the text or follows an operator or a subshell.
const COMMAND_START = `(?:^|[;&|(\\n\`])\\s*${INLINE_PREFIX}`;
const NAME = /^[\w.:/@-]+$/;
const HOST_NAME = /^[\w.:-]+$/;
const INLINE_SPACE = String.raw`(?:[ \t]|\\\r?\n)`;
const REDIRECTION_OP = /^(?:\d*(?:<<-|<<|<<<|<&|<>|<|>>|>&|>\|?|&>>|&>))/;
const SSH_PREFIX = new RegExp(`^${BIN_PATH}ssh${INLINE_SPACE}`);
const MOSH_PREFIX = new RegExp(`^${BIN_PATH}mosh${INLINE_SPACE}`);
const REMOTE_TRANSFER_PREFIX = new RegExp(`^${BIN_PATH}(scp|sftp|rsync)\\s`);
const SHELL_C_PREFIX = new RegExp(`^${BIN_PATH}(?:ba|z|a|da)?sh\\s+-[a-z]*c\\s+`);
const COMPOSE_EXEC_PREFIX = new RegExp(
  `^${SUDO_PREFIX}${BIN_PATH}(?:(?:docker|podman)\\s+compose|docker-compose)\\s+`,
);
const DOCKER_LIKE_EXEC_PREFIX = new RegExp(
  `^${SUDO_PREFIX}${BIN_PATH}(?:docker|podman|nerdctl)\\s+exec\\s+`,
);
const INCUS_EXEC_PREFIX = new RegExp(`^${SUDO_PREFIX}${BIN_PATH}(?:incus|lxc)\\s+exec\\s+`);
const DISTROBOX_EXEC_PREFIX = new RegExp(`^${BIN_PATH}distrobox\\s+enter\\s+`);
const KUBECTL_EXEC_PREFIX = new RegExp(`^${BIN_PATH}kubectl\\s+`);
const VAGRANT_EXEC_PREFIX = new RegExp(`^${BIN_PATH}vagrant\\s+ssh\\s+`);
const ORB_PREFIX = new RegExp(`^${BIN_PATH}(?:orb|orbctl\\s+run)\\s+`);
const LIMA_PREFIX = new RegExp(`^${BIN_PATH}limactl\\s+shell\\s+`);
const MULTIPASS_PREFIX = new RegExp(`^${BIN_PATH}multipass\\s+exec\\s+`);
const WSL_PREFIX = new RegExp(`^${BIN_PATH}wsl(?:\\.exe)?\\s+`);
const LATER_SSH = new RegExp(`${COMMAND_START}(?=${BIN_PATH}ssh${INLINE_SPACE})`, "g");
const LATER_CONTAINER_EXEC = new RegExp(
  `${COMMAND_START}(?=${SUDO_PREFIX}${BIN_PATH}(?:(?:docker|podman|nerdctl)(?:\\s+compose|\\-compose)?\\s+exec|(?:incus|lxc)\\s+exec)\\s)`,
  "g",
);

const LEADING_CD = /^cd\s+((?:"[^"]*"|'[^']*'|[^\s;&|])+)\s*(?:;|&&|\n)/;

interface Word {
  value: string;
  end: number;
}

// Reads one shell word at `start`, removing its quotes. Stops at whitespace or an operator.
function readWord(text: string, start: number): Word {
  let value = "";
  let index = start;
  while (index < text.length && !/[\s;&|)`]/.test(text[index])) {
    const char = text[index];
    if (char === "'") {
      const close = text.indexOf("'", index + 1);
      const stop = close === -1 ? text.length : close;
      value += text.slice(index + 1, stop);
      index = stop + 1;
    } else if (char === '"') {
      index++;
      while (index < text.length && text[index] !== '"') {
        if (text[index] === "\\" && index + 1 < text.length) index++;
        value += text[index++];
      }
      index++;
    } else {
      value += char;
      index++;
    }
  }
  return { value, end: index };
}

function skipSpace(text: string, index: number): number {
  while (index < text.length && /\s/.test(text[index])) index++;
  return index;
}

// Skips horizontal whitespace and `\` line continuations, stopping at unescaped newlines.
function skipInlineSpace(text: string, index: number): number {
  let i = index;
  while (i < text.length) {
    if (text[i] === " " || text[i] === "\t" || text[i] === "\r") {
      i++;
    } else if (text[i] === "\\" && text[i + 1] === "\n") {
      i += 2;
    } else if (text[i] === "\\" && text[i + 1] === "\r" && text[i + 2] === "\n") {
      i += 3;
    } else {
      break;
    }
  }
  return i;
}

function scanParenGroup(text: string, start: number): number {
  let i = start;
  let depth = 1;
  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === "'") {
      const close = text.indexOf("'", i + 1);
      i = close === -1 ? text.length : close + 1;
    } else if (ch === '"') {
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < text.length) i += 2;
        else if (text[i] === "$" && text[i + 1] === "(") i = scanParenGroup(text, i + 2);
        else i++;
      }
      if (i < text.length) i++;
    } else if (ch === "\\" && i + 1 < text.length) {
      i += 2;
    } else if (ch === "(") {
      depth++;
      i++;
    } else if (ch === ")") {
      depth--;
      i++;
    } else {
      i++;
    }
  }
  return i;
}

function readRawWordEnd(text: string, start: number): number {
  let i = start;
  while (i < text.length && !/[ \t\r\n;|&)`<>]/.test(text[i])) {
    const ch = text[i];
    if (ch === "'") {
      const close = text.indexOf("'", i + 1);
      i = close === -1 ? text.length : close + 1;
    } else if (ch === '"') {
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < text.length) i += 2;
        else if (text[i] === "$" && text[i + 1] === "(") i = scanParenGroup(text, i + 2);
        else i++;
      }
      if (i < text.length) i++;
    } else if (ch === "\\" && i + 1 < text.length) {
      i += 2;
    } else if (ch === "$" && text[i + 1] === "(") {
      i = scanParenGroup(text, i + 2);
    } else {
      i++;
    }
  }
  return i;
}

// Reads the argument words of a single simple shell command, stopping at unquoted command
// separators (`\n`, `;`, `|`, `&`, `)`, `` ` ``, `#`) and skipping local I/O redirections.
function readSimpleCommandTokens(rest: string): string[] {
  const tokens: string[] = [];
  let index = skipInlineSpace(rest, 0);
  while (index < rest.length) {
    const ch = rest[index];
    if (ch === "\n" || ch === ";" || ch === "|" || ch === ")" || ch === "`" || ch === "#") {
      break;
    }
    const redir = REDIRECTION_OP.exec(rest.slice(index));
    if (redir) {
      index = skipInlineSpace(rest, index + redir[0].length);
      index = skipInlineSpace(rest, readRawWordEnd(rest, index));
      continue;
    }
    if (ch === "&") break;
    const end = readRawWordEnd(rest, index);
    if (end === index) break;
    tokens.push(rest.slice(index, end));
    index = skipInlineSpace(rest, end);
  }
  return tokens;
}

// A quoted remote command is one word, and what follows it (`2>&1 | tail -8` or later lines) runs locally.
function readInnerCommand(rest: string): string {
  const tokens = readSimpleCommandTokens(rest);
  if (tokens.length === 0) return "";
  if (tokens.length === 1 && (tokens[0].startsWith("'") || tokens[0].startsWith('"'))) {
    return readWord(tokens[0], 0).value;
  }
  return tokens.join(" ");
}

function stripRepeatedly(command: string, patterns: RegExp[]): string {
  let current = command;
  for (;;) {
    const next = patterns.reduce((text, pattern) => text.replace(pattern, ""), current);
    if (next === current) return current;
    current = next;
  }
}

function splitLeadingCd(command: string): { dir: string; rest: string } | null {
  const cd = LEADING_CD.exec(command);
  if (!cd) return null;
  const rest = stripRepeatedly(command.slice(cd[0].length), LEADING_NOISE);
  return { dir: readWord(cd[1], 0).value, rest };
}

// A remote command has no agent directory to compare against, so every `cd` goes.
function stripRemoteBoilerplate(command: string): string {
  let current = stripRepeatedly(command, LEADING_NOISE);
  for (let cd = splitLeadingCd(current); cd; cd = splitLeadingCd(current)) current = cd.rest;
  return current;
}

function stripHostPort(withoutUser: string): string {
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(withoutUser);
  if (bracketed) return bracketed[1];
  const colonIdx = withoutUser.lastIndexOf(":");
  if (
    colonIdx > 0 &&
    withoutUser.indexOf(":") === colonIdx &&
    /^\d+$/.test(withoutUser.slice(colonIdx + 1))
  ) {
    return withoutUser.slice(0, colonIdx);
  }
  return withoutUser;
}

function shortHost(destination: string): string {
  const withoutUser = destination.trim().replace(/^[^@]+@/, "");
  return stripHostPort(withoutUser)
    .replace(/\.+$/, "")
    .replace(/\.[\w-]+\.ts\.net$/i, "")
    .replace(/\.local$/i, "");
}

function parseJumpList(raw: string): string[] {
  if (!raw || raw.toLowerCase() === "none") return [];
  return raw
    .split(",")
    .map((entry) => shortHost(entry))
    .filter((host) => Boolean(host) && HOST_NAME.test(host));
}

// Scratch and checkout paths run long, and the last segment is the part that tells them apart.
function shortDir(dir: string): string {
  const segments = dir.split("/").filter(Boolean);
  return segments.length > 2 ? `…/${segments.at(-1)}` : dir;
}

interface ParsedSsh {
  jumpHosts: string[];
  host: string;
  inner: string;
}

function isDisabledProxyCommandOption(optionText: string): boolean {
  return /^proxycommand\s*(?:=|\s)\s*(?:\/(?:usr\/)?bin\/)?false$/i.test(optionText.trim());
}

function extractProxyCommandJumps(commandText: string, depth: number): string[] {
  if (depth >= MAX_SSH_NESTING) return [];
  const trimmed = commandText.trim().replace(/^exec\s+/, "");
  if (!trimmed || trimmed.toLowerCase() === "none") return [];
  const prefix = SSH_PREFIX.exec(trimmed);
  if (!prefix) return [];
  const parsedFlags = parseSshFlags(trimmed, prefix[0].length, depth + 1, SSH_PROXY_NON_EXEC_FLAGS);
  if (!parsedFlags) return [];
  const destination = readWord(trimmed, parsedFlags.end);
  const host = shortHost(destination.value);
  if (!HOST_NAME.test(host)) return parsedFlags.jumpHosts;
  const inner = readInnerCommand(trimmed.slice(destination.end));
  const nested = inner ? extractProxyCommandJumps(inner, depth + 1) : [];
  return [...parsedFlags.jumpHosts, host, ...nested];
}

function extractProxyOptionJumps(optionText: string, depth = 0): string[] {
  const trimmed = optionText.trim();
  const proxyJump = /^proxyjump\s*(?:=|\s)\s*(.+)$/i.exec(trimmed);
  if (proxyJump) return parseJumpList(proxyJump[1]);
  const proxyCommand = /^proxycommand\s*(?:=|\s)\s*(.+)$/i.exec(trimmed);
  if (proxyCommand) return extractProxyCommandJumps(proxyCommand[1], depth);
  return [];
}

function parseSshFlags(
  command: string,
  start: number,
  depth: number,
  nonExecFlags: ReadonlySet<string>,
): { jumpHosts: string[]; end: number } | null {
  let index = skipInlineSpace(command, start);
  const jumpHosts: string[] = [];
  // A `$VAR` or `"${ARR[@]}"` before the destination holds options, as in `ssh $KEY host`.
  while (
    command[index] === "-" ||
    command[index] === "$" ||
    (command[index] === '"' && command[index + 1] === "$")
  ) {
    const flag = readWord(command, index);
    index = skipInlineSpace(command, flag.end);
    if (flag.value === "--") break;
    if (!flag.value.startsWith("-") || flag.value.startsWith("--")) continue;
    for (let k = 1; k < flag.value.length; k++) {
      const ch = flag.value[k];
      if (nonExecFlags.has(ch)) return null;
      if (!SSH_FLAGS_WITH_VALUE.has(ch)) continue;
      let optValue: string;
      if (k + 1 < flag.value.length) {
        optValue = flag.value.slice(k + 1);
      } else {
        const valueWord = readWord(command, index);
        index = skipInlineSpace(command, valueWord.end);
        optValue = valueWord.value;
      }
      if (ch === "J") {
        jumpHosts.push(...parseJumpList(optValue));
      } else if (ch === "o") {
        if (isDisabledProxyCommandOption(optValue)) return null;
        jumpHosts.push(...extractProxyOptionJumps(optValue, depth));
      }
      break;
    }
  }
  return { jumpHosts, end: index };
}

function parseSsh(command: string): ParsedSsh | null {
  const prefix = SSH_PREFIX.exec(command);
  if (!prefix) return null;
  const parsedFlags = parseSshFlags(command, prefix[0].length, 0, SSH_NON_EXEC_FLAGS);
  if (!parsedFlags) return null;
  const destination = readWord(command, parsedFlags.end);
  const host = shortHost(destination.value);
  const inner = readInnerCommand(command.slice(destination.end));
  return HOST_NAME.test(host) && inner ? { jumpHosts: parsedFlags.jumpHosts, host, inner } : null;
}

// A transcript can quote a whole script, switching quote styles mid-word.
function unwrapScript(command: string): string {
  const script = command.trimEnd();
  if (script.startsWith("'") && script.endsWith("'") && script.includes("'\\''")) {
    return script.slice(1, -1).replaceAll("'\\''", "'");
  }
  if (script.startsWith("'") && /['"]$/.test(script)) {
    const word = readWord(script, 0);
    if (word.end === script.length) return word.value;
  }
  // Some providers strip the matching outer double quotes but keep the
  // switch to single quotes around variable expansions.
  if (script.includes("\"'$") && script.includes("'\"'")) {
    const word = readWord('"' + script + '"', 0);
    if (word.end === script.length + 2) return word.value;
  }
  return script;
}

const SCRIPT_COMMAND = new RegExp(
  COMMAND_START + "(" + BIN_PATH + "ssh|[a-zA-Z_][\\w-]*)(?=[(\\s])",
  "g",
);
const FORWARDING_FUNCTION = /^[a-zA-Z_][\w-]*\s*\(\s*\)\s*\{\s*(\S[^;\n&|]*"\$@")\s*;\s*\}/;

// Definitions only supply the SSH options. Look for the actual invocations,
// including commands on the receiving end of a pipeline.
function scriptSshCalls(script: string): ParsedSsh[] {
  const definitions = new Map<string, ParsedSsh>();
  const calls: ParsedSsh[] = [];
  const scope = withoutHeredocBodies(script);
  for (const match of maskQuotedForSearch(scope).matchAll(SCRIPT_COMMAND)) {
    const name = match[1];
    const end = match.index + match[0].length;
    const statement = scope.slice(end - name.length);
    const definition = FORWARDING_FUNCTION.exec(statement);
    if (definition) {
      const ssh = parseSsh(definition[1]);
      if (ssh?.inner === "$@") definitions.set(name, ssh);
      continue;
    }
    const helper = definitions.get(name);
    if (helper) {
      const inner = readInnerCommand(scope.slice(end));
      if (inner) calls.push({ ...helper, inner });
    } else if (name.endsWith("ssh")) {
      const ssh = parseSsh(statement);
      if (ssh) calls.push(ssh);
    }
  }
  const [call] = calls;
  if (calls.length === 1 && /^(?:ba|z|da)?sh -s$/.test(call.inner)) {
    const heredoc =
      /(?:ba|z|da)?sh -s['"]?[ \t]*<<-?[ \t]*(['"]?)(\w+)\1[ \t]*\n([\s\S]+)\n\2$/.exec(script);
    if (heredoc) call.inner = heredoc[3];
  }
  return calls;
}

// Only inspect subprocess argv lists in Python stdin scripts. In particular,
// examples in comments, quoted code and unrelated heredocs must stay local.
function pythonSshHosts(script: string): string[] {
  const heredoc = /^python3? -[ \t]*<<[ \t]*(['"]?)(\w+)\1[ \t]*\n([\s\S]+)\n\2$/.exec(script);
  if (!heredoc) return [];
  const body = heredoc[3];
  const source = body.includes('\\"ssh\\"') ? body.replace(/\\(["\\$])/g, "$1") : body;
  const tree = getParserForFile("stdin.py")?.parse(source);
  if (!tree) return [];
  type Node = typeof tree.topNode;
  const text = (node: Node) => source.slice(node.from, node.to);
  const hosts = new Set<string>();
  const helpers = new Set<string>();

  function addHost(destination: string) {
    const host = shortHost(destination);
    if (HOST_NAME.test(host)) hosts.add(host);
  }

  // Preserve the destination node so a variable can't become a literal hostname.
  function destinationOf(array: Node): Node | undefined {
    const binary = array.firstChild?.nextSibling;
    if (binary?.name !== "String" || !SSH_PREFIX.test(text(binary).slice(1, -1) + " ")) return;
    const args = new Map<number, Node>();
    let argv = "";
    for (let arg = binary.nextSibling; arg; arg = arg.nextSibling) {
      if (arg.name === ",") continue;
      if (arg.name !== "String" && arg.name !== "VariableName") break;
      args.set(argv.length, arg);
      const raw = text(arg);
      argv += (/^['"]-/.test(raw) ? raw.slice(1, -1) : raw) + " ";
    }
    const flags = parseSshFlags(argv, 0, 0, SSH_NON_EXEC_FLAGS);
    return flags ? args.get(flags.end) : undefined;
  }

  function recordSubprocess(array: Node, fn: Node | null) {
    const destination = destinationOf(array);
    if (!destination) return;
    if (!fn && destination.name === "String") {
      addHost(text(destination).slice(1, -1));
    } else if (fn && destination.name === "VariableName") {
      const param = fn.getChild("ParamList")?.firstChild?.nextSibling;
      const name = fn.getChild("VariableName");
      if (param && name && text(param) === text(destination)) helpers.add(text(name));
    }
  }

  tree.iterate({
    enter({ node }) {
      if (node.name !== "CallExpression" || !node.firstChild) return;
      const first = node.getChild("ArgList")?.firstChild?.nextSibling;
      if (!first) return;
      const callee = text(node.firstChild);
      let fn = node.parent;
      while (fn && fn.name !== "FunctionDefinition") fn = fn.parent;
      if (!fn && helpers.has(callee) && first.name === "String") {
        addHost(text(first).slice(1, -1));
      } else if (
        first.name === "ArrayExpression" &&
        /^subprocess\.(?:run|check_output|check_call|call|Popen)$/.test(callee)
      ) {
        recordSubprocess(first, fn);
      }
    },
  });
  return [...hosts];
}

function parseScriptSsh(command: string): ParsedSsh[] {
  if (!command.includes("ssh")) return [];
  const script = unwrapScript(command);
  if (script.includes("subprocess.")) {
    const python = stripRepeatedly(script, [...LEADING_NOISE, FORWARDING_FUNCTION]);
    const hosts = pythonSshHosts(python);
    if (hosts.length) {
      const inner = readInnerCommand(python);
      return hosts.map((host) => ({ host, inner, jumpHosts: [] }));
    }
  }
  return script !== command.trimEnd() || script.includes('"$@"') ? scriptSshCalls(script) : [];
}

function parseMosh(command: string): { host: string; inner: string } | null {
  const prefix = MOSH_PREFIX.exec(command);
  if (!prefix) return null;
  let index = skipInlineSpace(command, prefix[0].length);
  while (command[index] === "-") {
    const flag = readWord(command, index);
    index = skipInlineSpace(command, flag.end);
    if (flag.value === "--") break;
    if (MOSH_FLAGS_WITH_VALUE.has(flag.value)) {
      index = skipInlineSpace(command, readWord(command, index).end);
    }
  }
  const destination = readWord(command, index);
  const host = shortHost(destination.value);
  const tokens = readSimpleCommandTokens(command.slice(destination.end));
  if (tokens[0] === "--") tokens.shift();
  const inner =
    tokens.length === 1 && (tokens[0].startsWith("'") || tokens[0].startsWith('"'))
      ? readWord(tokens[0], 0).value
      : tokens.join(" ");
  return HOST_NAME.test(host) && inner ? { host, inner } : null;
}

function consumeTransferFlag(
  tool: string,
  flag: string,
  command: string,
  index: number,
  jumpHosts: string[],
): number {
  if (tool === "rsync") {
    if (flag !== "-e" && flag !== "--rsh") return index;
    const val = readWord(command, index);
    const rsh = val.value.trim();
    const sshPrefix = SSH_PREFIX.exec(rsh);
    if (sshPrefix) {
      const parsedFlags = parseSshFlags(rsh, sshPrefix[0].length, 0, SSH_NON_EXEC_FLAGS);
      if (parsedFlags) jumpHosts.push(...parsedFlags.jumpHosts);
    }
    return skipSpace(command, val.end);
  }
  if (flag === "-J") {
    const val = readWord(command, index);
    jumpHosts.push(...parseJumpList(val.value));
    return skipSpace(command, val.end);
  }
  if (flag.startsWith("-J") && flag.length > 2) {
    jumpHosts.push(...parseJumpList(flag.slice(2)));
    return index;
  }
  if (flag === "-o") {
    const val = readWord(command, index);
    jumpHosts.push(...extractProxyOptionJumps(val.value));
    return skipSpace(command, val.end);
  }
  if (flag.startsWith("-o") && flag.length > 2) {
    jumpHosts.push(...extractProxyOptionJumps(flag.slice(2)));
    return index;
  }
  if (flag.length === 2 && SCP_FLAGS_WITH_VALUE.has(flag[1])) {
    return skipSpace(command, readWord(command, index).end);
  }
  return index;
}

function parseRemoteTransfer(command: string): ShellTargetHop[] | null {
  const match = REMOTE_TRANSFER_PREFIX.exec(command);
  if (!match) return null;
  const tool = match[1];
  let index = skipSpace(command, match[0].length);
  const jumpHosts: string[] = [];
  const hosts: string[] = [];

  while (index < command.length && !/[;&|\n]/.test(command[index])) {
    const word = readWord(command, index);
    index = skipSpace(command, word.end);
    if (!word.value) break;
    if (word.value === "--") continue;
    if (word.value.startsWith("-")) {
      index = consumeTransferFlag(tool, word.value, command, index, jumpHosts);
      continue;
    }

    if (tool === "sftp") {
      const host = shortHost(word.value.split(":")[0] ?? "");
      if (HOST_NAME.test(host)) hosts.push(host);
      break;
    }
    // Match `user@host:path` or `host:path` (skip URLs like `https://` and Windows drive paths `C:\`).
    const remote = /^(?:([^@:/\s]+)@)?([\w.-]{2,}):(?!\/\/)/.exec(word.value);
    if (remote && !word.value.startsWith("/") && !word.value.startsWith(".")) {
      const host = shortHost(remote[2]);
      if (HOST_NAME.test(host)) hosts.push(host);
    }
  }

  const uniqueHost = onlyValue(hosts);
  if (!uniqueHost) return null;
  return [
    ...jumpHosts.map((label): ShellTargetHop => ({ kind: "jump", label })),
    { kind: "ssh", label: uniqueHost },
  ];
}

function unwrapShellCommand(raw: string): string {
  const tokens = readSimpleCommandTokens(raw);
  if (tokens[0] === "--") tokens.shift();
  let inner = tokens.join(" ");
  const shell = SHELL_C_PREFIX.exec(inner);
  if (shell) inner = readInnerCommand(inner.slice(shell[0].length));
  return inner;
}

function skipFlagsWithValues(
  command: string,
  start: number,
  flagsWithValue: ReadonlySet<string>,
): number {
  let index = start;
  while (command[index] === "-") {
    const flag = readWord(command, index);
    index = skipSpace(command, flag.end);
    if (flag.value === "--") break;
    if (flagsWithValue.has(flag.value)) {
      index = skipSpace(command, readWord(command, index).end);
    }
  }
  return index;
}

function parseComposeExec(command: string): { container: string; inner: string } | null {
  const prefix = COMPOSE_EXEC_PREFIX.exec(command);
  if (!prefix) return null;
  let index = skipFlagsWithValues(
    command,
    prefix[0].length,
    DOCKER_COMPOSE_GLOBAL_FLAGS_WITH_VALUE,
  );
  const sub = readWord(command, index);
  if (sub.value !== "exec") return null;
  index = skipFlagsWithValues(
    command,
    skipSpace(command, sub.end),
    new Set([...DOCKER_EXEC_FLAGS_WITH_VALUE, "--index"]),
  );
  const service = readWord(command, index);
  const inner = unwrapShellCommand(command.slice(service.end));
  return NAME.test(service.value) && inner ? { container: service.value, inner } : null;
}

function parseDockerLikeExec(command: string): { container: string; inner: string } | null {
  const prefix = DOCKER_LIKE_EXEC_PREFIX.exec(command);
  if (!prefix) return null;
  const index = skipFlagsWithValues(command, prefix[0].length, DOCKER_EXEC_FLAGS_WITH_VALUE);
  const container = readWord(command, index);
  const inner = unwrapShellCommand(command.slice(container.end));
  return NAME.test(container.value) && inner ? { container: container.value, inner } : null;
}

function parseIncusExec(command: string): { container: string; inner: string } | null {
  const prefix = INCUS_EXEC_PREFIX.exec(command);
  if (!prefix) return null;
  const index = skipFlagsWithValues(command, prefix[0].length, INCUS_EXEC_FLAGS_WITH_VALUE);
  const instance = readWord(command, index);
  const inner = unwrapShellCommand(command.slice(instance.end));
  return NAME.test(instance.value) && inner ? { container: instance.value, inner } : null;
}

function parseDistroboxExec(command: string): { container: string; inner: string } | null {
  const prefix = DISTROBOX_EXEC_PREFIX.exec(command);
  if (!prefix) return null;
  let index = prefix[0].length;
  let name = "";
  while (command[index] === "-") {
    const flag = readWord(command, index);
    index = skipSpace(command, flag.end);
    if (flag.value === "--") break;
    if (flag.value === "-n" || flag.value === "--name") {
      const val = readWord(command, index);
      name = val.value;
      index = skipSpace(command, val.end);
    }
  }
  if (!name) {
    const pos = readWord(command, index);
    name = pos.value;
    index = skipSpace(command, pos.end);
  }
  const inner = unwrapShellCommand(command.slice(index));
  return NAME.test(name) && inner ? { container: name, inner } : null;
}

function parseContainerExec(command: string): { container: string; inner: string } | null {
  return (
    parseComposeExec(command) ??
    parseDockerLikeExec(command) ??
    parseIncusExec(command) ??
    parseDistroboxExec(command)
  );
}

function parseKubectlExec(command: string): { hops: ShellTargetHop[]; inner: string } | null {
  const prefix = KUBECTL_EXEC_PREFIX.exec(command);
  if (!prefix) return null;
  let index = prefix[0].length;
  let context: string | undefined;
  let namespace: string | undefined;
  let container: string | undefined;
  let seenExec = false;

  const consumeOption = (flagValue: string): boolean => {
    if (flagValue.includes("=")) {
      const [key, val] = flagValue.split("=", 2);
      if (key === "--context") context = val;
      else if (key === "-n" || key === "--namespace") namespace = val;
      else if (key === "-c" || key === "--container") container = val;
      return true;
    }
    if (KUBECTL_FLAGS_WITH_VALUE.has(flagValue)) {
      const val = readWord(command, index);
      index = skipSpace(command, val.end);
      if (flagValue === "--context") context = val.value;
      else if (flagValue === "-n" || flagValue === "--namespace") namespace = val.value;
      else if (flagValue === "-c" || flagValue === "--container") container = val.value;
      return true;
    }
    return false;
  };

  while (index < command.length && !seenExec) {
    if (command[index] === "-") {
      const flag = readWord(command, index);
      index = skipSpace(command, flag.end);
      consumeOption(flag.value);
      continue;
    }
    const sub = readWord(command, index);
    if (sub.value !== "exec") return null;
    seenExec = true;
    index = skipSpace(command, sub.end);
  }
  if (!seenExec) return null;

  let pod = "";
  while (index < command.length && !/[;&|\n]/.test(command[index])) {
    const word = readWord(command, index);
    if (word.value === "--") {
      index = skipSpace(command, word.end);
      break;
    }
    if (word.value.startsWith("-")) {
      index = skipSpace(command, word.end);
      consumeOption(word.value);
      continue;
    }
    if (!pod) {
      pod = word.value.replace(/^pods?\//, "");
      index = skipSpace(command, word.end);
      continue;
    }
    break;
  }

  const inner = unwrapShellCommand(command.slice(index));
  if (!pod || !NAME.test(pod) || !inner) return null;

  const scope = context ?? namespace;
  const podLabel = container ? `${pod}/${container}` : pod;
  const hops: ShellTargetHop[] = scope
    ? [
        { kind: "k8s", label: scope },
        { kind: "container", label: podLabel },
      ]
    : [{ kind: "k8s", label: podLabel }];
  return { hops, inner };
}

function parseFlagTargetVm(
  command: string,
  start: number,
  targetFlags: ReadonlySet<string>,
  skipFlags: ReadonlySet<string>,
): { vm: string; inner: string } | null {
  let index = start;
  let vm = "";
  while (command[index] === "-") {
    const flag = readWord(command, index);
    index = skipSpace(command, flag.end);
    if (flag.value === "--") break;
    if (targetFlags.has(flag.value)) {
      const val = readWord(command, index);
      vm = val.value;
      index = skipSpace(command, val.end);
    } else if (skipFlags.has(flag.value)) {
      index = skipSpace(command, readWord(command, index).end);
    }
  }
  const inner = unwrapShellCommand(command.slice(index));
  return vm && NAME.test(vm) && inner ? { vm, inner } : null;
}

const ORB_TARGET_FLAGS = new Set(["-m", "--machine"]);
const ORB_SKIP_FLAGS = new Set(["-u", "--user", "-w"]);
const LIMA_SKIP_FLAGS = new Set(["--workdir", "--shell"]);
const MULTIPASS_SKIP_FLAGS = new Set(["-d", "--working-directory"]);
const WSL_TARGET_FLAGS = new Set(["-d", "--distribution"]);
const WSL_SKIP_FLAGS = new Set(["-u", "--user", "--cd"]);

function parseVagrantExec(command: string): { vm: string; inner: string } | null {
  const prefix = VAGRANT_EXEC_PREFIX.exec(command);
  if (!prefix) return null;
  let index = prefix[0].length;
  let vm = "vagrant";
  let inner = "";
  while (index < command.length && !/[;&|\n]/.test(command[index])) {
    const word = readWord(command, index);
    index = skipSpace(command, word.end);
    if (word.value === "-c" || word.value === "--command") {
      inner = readInnerCommand(command.slice(index));
      break;
    }
    if (!word.value.startsWith("-") && vm === "vagrant") vm = word.value;
  }
  return NAME.test(vm) && inner ? { vm, inner } : null;
}

function parseVmExec(command: string): { vm: string; inner: string } | null {
  const orbPrefix = ORB_PREFIX.exec(command);
  if (orbPrefix) {
    return parseFlagTargetVm(command, orbPrefix[0].length, ORB_TARGET_FLAGS, ORB_SKIP_FLAGS);
  }
  const limaPrefix = LIMA_PREFIX.exec(command);
  if (limaPrefix) {
    const index = skipFlagsWithValues(command, limaPrefix[0].length, LIMA_SKIP_FLAGS);
    const vm = readWord(command, index);
    const inner = unwrapShellCommand(command.slice(vm.end));
    return NAME.test(vm.value) && inner ? { vm: vm.value, inner } : null;
  }
  const multipassPrefix = MULTIPASS_PREFIX.exec(command);
  if (multipassPrefix) {
    const index = skipFlagsWithValues(command, multipassPrefix[0].length, MULTIPASS_SKIP_FLAGS);
    const vm = readWord(command, index);
    const inner = unwrapShellCommand(command.slice(vm.end));
    return NAME.test(vm.value) && inner ? { vm: vm.value, inner } : null;
  }
  const wslPrefix = WSL_PREFIX.exec(command);
  if (wslPrefix) {
    return parseFlagTargetVm(command, wslPrefix[0].length, WSL_TARGET_FLAGS, WSL_SKIP_FLAGS);
  }
  return parseVagrantExec(command);
}

// Masks literal characters inside quotes and `#` comments with spaces so regex searches
// only match commands at the current shell level, while keeping `$(...)` inside double quotes.
function maskQuotedForSearch(text: string): string {
  const out = text.split("");
  const maskDoubleQuoted = (start: number): number => {
    let i = start + 1;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === "\\" && i + 1 < text.length) {
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
      } else if (text[i] === "$" && text[i + 1] === "(") {
        i = scanCommand(i + 2, ")");
      } else if (text[i] === "`") {
        i = scanCommand(i + 1, "`");
      } else {
        out[i] = " ";
        i++;
      }
    }
    return i < text.length ? i + 1 : i;
  };

  const scanCommand = (start: number, stopChar?: string): number => {
    let i = start;
    let atWordStart = true;
    while (i < text.length) {
      const ch = text[i];
      if (stopChar && ch === stopChar) return i + 1;
      if (ch === "'") {
        const close = text.indexOf("'", i + 1);
        const end = close === -1 ? text.length : close;
        for (let k = i + 1; k < end; k++) out[k] = " ";
        i = close === -1 ? text.length : close + 1;
        atWordStart = false;
      } else if (ch === '"') {
        i = maskDoubleQuoted(i);
        atWordStart = false;
      } else if (ch === "\\" && i + 1 < text.length) {
        i += 2;
        atWordStart = false;
      } else if (ch === "#" && atWordStart) {
        while (i < text.length && text[i] !== "\n") {
          out[i] = " ";
          i++;
        }
        atWordStart = true;
      } else if (ch === "(") {
        i = scanCommand(i + 1, ")");
        atWordStart = true;
      } else {
        atWordStart = /[\s;&|(`]/.test(ch);
        i++;
      }
    }
    return i;
  };

  scanCommand(0);
  return out.join("");
}

function findLater<T>(command: string, pattern: RegExp, parse: (text: string) => T | null): T[] {
  const found: T[] = [];
  const searchable = maskQuotedForSearch(command);
  for (const match of searchable.matchAll(pattern)) {
    const parsed = parse(command.slice(match.index + match[0].length));
    if (parsed) found.push(parsed);
  }
  return found;
}

// A heredoc body is input to a program, not commands, so text like `ssh host` inside a script
// doesn't count.
function withoutHeredocBodies(command: string): string {
  const kept: string[] = [];
  let terminator: string | null = null;
  for (const line of command.split("\n")) {
    if (terminator !== null) {
      if (line.trim() === terminator) terminator = null;
      continue;
    }
    kept.push(line);
    terminator = /<<-?\s*(['"]?)(\w+)\1/.exec(line)?.[2] ?? null;
  }
  return kept.join("\n");
}

function onlyValue(values: string[]): string | undefined {
  return new Set(values).size === 1 ? values[0] : undefined;
}

function pushConsistentSshHop(calls: readonly ParsedSsh[], hops: ShellTargetHop[]): string | null {
  const host = onlyValue(calls.map((call) => call.host));
  if (!host) return null;
  const prev = hops.at(-1);
  if (prev && prev.kind === "ssh") prev.kind = "jump";
  const jumpKey = onlyValue(calls.map((call) => call.jumpHosts.join(",")));
  if (jumpKey) {
    for (const jump of jumpKey.split(",")) hops.push({ kind: "jump", label: jump });
  }
  hops.push({ kind: "ssh", label: host });
  return withoutHeredocBodies(calls.map((call) => stripRemoteBoilerplate(call.inner)).join("\n"));
}

function unwrapRemoteHostHops(
  command: string,
  dir: string | undefined,
  hops: ShellTargetHop[],
): { current: string; dir: string | undefined; laterScope: string } {
  let current = command;
  let nextDir = dir;
  let laterScope = withoutHeredocBodies(current);

  let ssh = parseSsh(current);
  if (!ssh) {
    const calls = parseScriptSsh(current);
    if (calls.length > 1) {
      const hosts = new Set(calls.map((call) => call.host));
      const commands = new Set(calls.map((call) => call.inner.split("\n")[0]));
      for (const label of hosts) hops.push({ kind: "ssh", label });
      return { current: [...commands].join("; "), dir: undefined, laterScope: "" };
    }
    ssh = calls[0] ?? null;
  }
  if (ssh) {
    for (let depth = 0; ssh && depth < MAX_SSH_NESTING; depth++) {
      const prev = hops.at(-1);
      if (prev && prev.kind === "ssh") prev.kind = "jump";
      for (const jump of ssh.jumpHosts) hops.push({ kind: "jump", label: jump });
      hops.push({ kind: "ssh", label: ssh.host });
      nextDir = undefined;
      current = stripRemoteBoilerplate(ssh.inner);
      laterScope = withoutHeredocBodies(current);
      ssh = parseSsh(current);
    }
    return { current, dir: nextDir, laterScope };
  }

  const mosh = parseMosh(current);
  if (mosh) {
    hops.push({ kind: "ssh", label: mosh.host });
    current = stripRemoteBoilerplate(mosh.inner);
    return { current, dir: undefined, laterScope: withoutHeredocBodies(current) };
  }

  let laterSsh = findLater(laterScope, LATER_SSH, parseSsh);
  if (laterSsh.length > 0) {
    let nestedScope = "";
    for (let depth = 0; laterSsh.length > 0 && depth < MAX_SSH_NESTING; depth++) {
      const next = pushConsistentSshHop(laterSsh, hops);
      if (next === null) break;
      nestedScope = next;
      laterSsh = findLater(nestedScope, LATER_SSH, parseSsh);
    }
    return { current, dir: nextDir, laterScope: nestedScope };
  }

  const transferHops = parseRemoteTransfer(current);
  if (transferHops) hops.push(...transferHops);
  return { current, dir: nextDir, laterScope };
}

function unwrapRuntimeHops(current: string, laterScope: string, hops: ShellTargetHop[]): string {
  const container = parseContainerExec(current);
  if (container) {
    hops.push({ kind: "container", label: container.container });
    return stripRemoteBoilerplate(container.inner);
  }
  const k8s = parseKubectlExec(current);
  if (k8s) {
    hops.push(...k8s.hops);
    return stripRemoteBoilerplate(k8s.inner);
  }
  const vm = parseVmExec(current);
  if (vm) {
    hops.push({ kind: "vm", label: vm.vm });
    return stripRemoteBoilerplate(vm.inner);
  }
  const laterExec = findLater(laterScope, LATER_CONTAINER_EXEC, parseContainerExec);
  const containerName = onlyValue(laterExec.map((call) => call.container));
  if (containerName) hops.push({ kind: "container", label: containerName });
  return current;
}

// A nested SSH connection always converts the preceding host to a jump.
// Multiple SSH destinations left at the same level are independent.
function hasPeerHosts(hops: readonly ShellTargetHop[]): boolean {
  return hops.length > 1 && hops.every((hop) => hop.kind === "ssh");
}

export function summarizeShellCommand(command: string, cwd?: string): ShellCommandSummary {
  let current = stripRepeatedly(command, LEADING_NOISE);
  const cd = splitLeadingCd(current);
  let dir = cd?.dir;
  if (cd) current = cd.rest;
  const hops: ShellTargetHop[] = [];
  // An ssh, container, k8s, or vm wrapper at the start of the command is unwrapped. A later call
  // like `scp … && ssh host '…'` still names the target when every such call goes to the same place.
  const remote = unwrapRemoteHostHops(current, dir, hops);
  dir = remote.dir;
  const peers = hasPeerHosts(hops);
  current = peers ? remote.current : unwrapRuntimeHops(remote.current, remote.laterScope, hops);

  // A row shows one line, so a heredoc body or later script lines would only be cut off.
  let line = stripRepeatedly(current.split("\n")[0], TRAILING_NOISE).replace(/\s+/g, " ").trim();
  const shownDir = dir === undefined ? "." : shortDir(stripCwdPrefix(dir, cwd));
  if (shownDir !== ".") line = `cd ${shownDir} && ${line}`;
  const summary = line || command.trim().split("\n")[0];
  return hops.length > 0
    ? { hops, target: hops.map((hop) => hop.label).join(peers ? ", " : " › "), command: summary }
    : { command: summary };
}

/** Collects host names from `jump` and `ssh` hops that benefit from host resolution. */
export function extractResolvableHosts(hops: readonly ShellTargetHop[] | undefined): string[] {
  if (!hops || hops.length === 0) return [];
  const hosts: string[] = [];
  for (const hop of hops) {
    if (hop.kind === "jump" || hop.kind === "ssh") {
      hosts.push(hop.label);
    }
  }
  return hosts;
}

/**
 * Applies daemon-resolved host metadata and Paseo host labels onto parsed shell hops,
 * expanding implicit SSH `ProxyJump` chains while avoiding duplicate consecutive jumps.
 */
export function resolveShellTargetHops(
  hops: readonly ShellTargetHop[] | undefined,
  daemonResolved: Readonly<Record<string, ResolvedShellHost>>,
  paseoHostLabels?: Readonly<Record<string, string>>,
): ShellTargetHop[] | undefined {
  if (!hops || hops.length === 0) return undefined;

  const lookupPaseoLabel = (key: string): string | undefined => {
    if (!paseoHostLabels) return undefined;
    return paseoHostLabels[key] ?? paseoHostLabels[key.toLowerCase()];
  };

  const peers = hasPeerHosts(hops);
  const result: ShellTargetHop[] = [];
  const pushJump = (label: string) => {
    const prev = result.at(-1);
    if (prev && prev.kind === "jump" && prev.label.toLowerCase() === label.toLowerCase()) return;
    result.push({ kind: "jump", label });
  };

  for (const hop of hops) {
    if (hop.kind !== "jump" && hop.kind !== "ssh") {
      result.push(hop);
      continue;
    }

    const entry = daemonResolved[hop.label];
    if (!peers && entry?.jumpHosts) {
      for (const implicitJump of entry.jumpHosts) {
        const jumpLabel = lookupPaseoLabel(implicitJump) ?? implicitJump;
        pushJump(jumpLabel);
      }
    }

    const displayName =
      lookupPaseoLabel(hop.label) ??
      (entry?.name ? (lookupPaseoLabel(entry.name) ?? entry.name) : hop.label);

    if (hop.kind === "jump") {
      pushJump(displayName);
    } else {
      result.push({ kind: "ssh", label: displayName });
    }
  }

  if (peers) {
    return [{ kind: "ssh", label: [...new Set(result.map((hop) => hop.label))].join(", ") }];
  }
  return result;
}
