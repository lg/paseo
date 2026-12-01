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
  /** Joined hop labels (`a › b`) when `hops` is non-empty. */
  target?: string;
  /** The command a reader cares about, on one line. */
  command: string;
}

// The patterns below come from agent transcripts. Agents wrap most commands in the same
// boilerplate: a `cd` into the workspace, ssh flags, scratch variables, and a `| tail -N`
// to cap the output. A row has one line, so the boilerplate pushes the command out of view.

const SSH_FLAGS_WITH_VALUE = new Set("BbcDEeFIiJLlmOoPpQRSWw");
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
  /^(?:export\s+)?[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:;|&&|\n)/,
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

// A command word starts the text or follows an operator or a subshell.
const COMMAND_START = String.raw`(?:^|[;&|(\n])\s*`;
const NAME = /^[\w.:/@-]+$/;
const HOST_NAME = /^[\w.:-]+$/;
const LATER_SSH = new RegExp(`${COMMAND_START}(?=ssh\\s)`, "g");
const LATER_CONTAINER_EXEC = new RegExp(
  `${COMMAND_START}(?=(?:sudo\\s+(?:-n\\s+)?)?(?:(?:docker|podman|nerdctl)(?:\\s+compose|\\-compose)?\\s+exec|(?:incus|lxc)\\s+exec)\\s)`,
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
  while (index < text.length && !/[\s;&|]/.test(text[index])) {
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

// A quoted remote command is one word, and what follows it (`2>&1 | tail -8`) runs locally.
function readInnerCommand(rest: string): string {
  const trimmed = rest.trim();
  return trimmed.startsWith("'") || trimmed.startsWith('"') ? readWord(trimmed, 0).value : trimmed;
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

function extractProxyJumpOption(optionText: string): string[] {
  const match = /^proxyjump\s*(?:=|\s)\s*(.+)$/i.exec(optionText.trim());
  return match ? parseJumpList(match[1]) : [];
}

function parseSsh(command: string): ParsedSsh | null {
  if (!/^ssh\s/.test(command)) return null;
  let index = skipSpace(command, 3);
  const jumpHosts: string[] = [];
  // A `$VAR` before the destination holds options, as in `ssh $KEY host`.
  while (command[index] === "-" || command[index] === "$") {
    const flag = readWord(command, index);
    index = skipSpace(command, flag.end);
    if (flag.value === "--") break;
    if (flag.value.startsWith("-J") && flag.value.length > 2) {
      jumpHosts.push(...parseJumpList(flag.value.slice(2)));
      continue;
    }
    if (flag.value.startsWith("-o") && flag.value.length > 2) {
      jumpHosts.push(...extractProxyJumpOption(flag.value.slice(2)));
      continue;
    }
    if (flag.value.length === 2 && SSH_FLAGS_WITH_VALUE.has(flag.value[1])) {
      const valueWord = readWord(command, index);
      index = skipSpace(command, valueWord.end);
      if (flag.value === "-J") {
        jumpHosts.push(...parseJumpList(valueWord.value));
      } else if (flag.value === "-o") {
        jumpHosts.push(...extractProxyJumpOption(valueWord.value));
      }
    }
  }
  const destination = readWord(command, index);
  const host = shortHost(destination.value);
  const inner = readInnerCommand(command.slice(destination.end));
  return HOST_NAME.test(host) && inner ? { jumpHosts, host, inner } : null;
}

function parseMosh(command: string): { host: string; inner: string } | null {
  if (!/^mosh\s/.test(command)) return null;
  let index = skipSpace(command, 4);
  while (command[index] === "-") {
    const flag = readWord(command, index);
    index = skipSpace(command, flag.end);
    if (flag.value === "--") break;
    if (MOSH_FLAGS_WITH_VALUE.has(flag.value)) {
      index = skipSpace(command, readWord(command, index).end);
    }
  }
  const destination = readWord(command, index);
  const host = shortHost(destination.value);
  let rest = command.slice(destination.end).trim();
  if (rest.startsWith("--")) rest = rest.slice(2).trim();
  const inner = readInnerCommand(rest);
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
    const jumpMatch = /-J\s+(\S+)/.exec(val.value);
    if (jumpMatch) jumpHosts.push(...parseJumpList(jumpMatch[1]));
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
    jumpHosts.push(...extractProxyJumpOption(val.value));
    return skipSpace(command, val.end);
  }
  if (flag.length === 2 && SCP_FLAGS_WITH_VALUE.has(flag[1])) {
    return skipSpace(command, readWord(command, index).end);
  }
  return index;
}

function parseRemoteTransfer(command: string): ShellTargetHop[] | null {
  const match = /^(scp|sftp|rsync)\s/.exec(command);
  if (!match) return null;
  const tool = match[1];
  let index = skipSpace(command, tool.length);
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
  let inner = raw.trim();
  if (inner.startsWith("--")) inner = inner.slice(2).trim();
  const shell = /^(?:(?:\/usr\/bin\/|\/bin\/)?(?:ba|z|a|da)?sh)\s+-[a-z]*c\s+/.exec(inner);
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
  const prefix = /^(?:sudo\s+(?:-n\s+)?)?(?:(?:docker|podman)\s+compose|docker-compose)\s+/.exec(
    command,
  );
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
  const prefix = /^(?:sudo\s+(?:-n\s+)?)?(?:docker|podman|nerdctl)\s+exec\s+/.exec(command);
  if (!prefix) return null;
  const index = skipFlagsWithValues(command, prefix[0].length, DOCKER_EXEC_FLAGS_WITH_VALUE);
  const container = readWord(command, index);
  const inner = unwrapShellCommand(command.slice(container.end));
  return NAME.test(container.value) && inner ? { container: container.value, inner } : null;
}

function parseIncusExec(command: string): { container: string; inner: string } | null {
  const prefix = /^(?:sudo\s+(?:-n\s+)?)?(?:incus|lxc)\s+exec\s+/.exec(command);
  if (!prefix) return null;
  const index = skipFlagsWithValues(command, prefix[0].length, INCUS_EXEC_FLAGS_WITH_VALUE);
  const instance = readWord(command, index);
  const inner = unwrapShellCommand(command.slice(instance.end));
  return NAME.test(instance.value) && inner ? { container: instance.value, inner } : null;
}

function parseDistroboxExec(command: string): { container: string; inner: string } | null {
  const prefix = /^distrobox\s+enter\s+/.exec(command);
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
  const prefix = /^kubectl\s+/.exec(command);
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
  const prefix = /^vagrant\s+ssh\s+/.exec(command);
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
  const orbPrefix = /^(?:orb|orbctl\s+run)\s+/.exec(command);
  if (orbPrefix) {
    return parseFlagTargetVm(command, orbPrefix[0].length, ORB_TARGET_FLAGS, ORB_SKIP_FLAGS);
  }
  const limaPrefix = /^limactl\s+shell\s+/.exec(command);
  if (limaPrefix) {
    const index = skipFlagsWithValues(command, limaPrefix[0].length, LIMA_SKIP_FLAGS);
    const vm = readWord(command, index);
    const inner = unwrapShellCommand(command.slice(vm.end));
    return NAME.test(vm.value) && inner ? { vm: vm.value, inner } : null;
  }
  const multipassPrefix = /^multipass\s+exec\s+/.exec(command);
  if (multipassPrefix) {
    const index = skipFlagsWithValues(command, multipassPrefix[0].length, MULTIPASS_SKIP_FLAGS);
    const vm = readWord(command, index);
    const inner = unwrapShellCommand(command.slice(vm.end));
    return NAME.test(vm.value) && inner ? { vm: vm.value, inner } : null;
  }
  const wslPrefix = /^wsl(?:\.exe)?\s+/.exec(command);
  if (wslPrefix) {
    return parseFlagTargetVm(command, wslPrefix[0].length, WSL_TARGET_FLAGS, WSL_SKIP_FLAGS);
  }
  return parseVagrantExec(command);
}

function findLater<T>(command: string, pattern: RegExp, parse: (text: string) => T | null): T[] {
  const found: T[] = [];
  for (const match of command.matchAll(pattern)) {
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

function unwrapRemoteHostHops(
  command: string,
  dir: string | undefined,
  hops: ShellTargetHop[],
): { current: string; dir: string | undefined; laterScope: string } {
  let current = command;
  let nextDir = dir;
  let laterScope = withoutHeredocBodies(current);

  let ssh = parseSsh(current);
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

  const laterSsh = findLater(laterScope, LATER_SSH, parseSsh);
  if (laterSsh.length > 0) {
    const host = onlyValue(laterSsh.map((call) => call.host));
    if (host) {
      const jumpKey = onlyValue(laterSsh.map((call) => call.jumpHosts.join(",")));
      if (jumpKey) {
        for (const jump of jumpKey.split(",")) hops.push({ kind: "jump", label: jump });
      }
      hops.push({ kind: "ssh", label: host });
    }
    return {
      current,
      dir: nextDir,
      laterScope: host ? laterSsh.map((call) => call.inner).join("\n") : "",
    };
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
  current = unwrapRuntimeHops(remote.current, remote.laterScope, hops);

  // A row shows one line, so a heredoc body or later script lines would only be cut off.
  let line = stripRepeatedly(current.split("\n")[0], TRAILING_NOISE).replace(/\s+/g, " ").trim();
  const shownDir = dir === undefined ? "." : shortDir(stripCwdPrefix(dir, cwd));
  if (shownDir !== ".") line = `cd ${shownDir} && ${line}`;
  const summary = line || command.trim().split("\n")[0];
  return hops.length > 0
    ? { hops, target: hops.map((hop) => hop.label).join(" › "), command: summary }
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
    if (entry?.jumpHosts) {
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

  return result;
}
