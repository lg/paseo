import { stripCwdPrefix } from "@getpaseo/protocol/path-utils";

export interface ShellCommandSummary {
  /** Where the command runs when it isn't this machine: `host`, `container` or `host › container`. */
  target?: string;
  /** The command a reader cares about, on one line. */
  command: string;
}

// The patterns below come from agent transcripts. Agents wrap most commands in the same
// boilerplate: a `cd` into the workspace, ssh flags, scratch variables, and a `| tail -N`
// to cap the output. A row has one line, so the boilerplate pushes the command out of view.

const SSH_FLAGS_WITH_VALUE = new Set("BbcDEeFIiJLlmOoPpQRSWw");
const DOCKER_EXEC_FLAGS_WITH_VALUE = new Set(["-e", "--env", "-u", "--user", "-w", "--workdir"]);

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
const NAME = /^[\w.-]+$/;
const LATER_SSH = new RegExp(`${COMMAND_START}(?=ssh\\s)`, "g");
const LATER_DOCKER_EXEC = new RegExp(
  `${COMMAND_START}(?=(?:sudo\\s+(?:-n\\s+)?)?docker\\s+exec\\s)`,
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

function shortHost(destination: string): string {
  return destination
    .replace(/^[^@]+@/, "")
    .replace(/\.[\w-]+\.ts\.net$/, "")
    .replace(/\.local$/, "");
}

// Scratch and checkout paths run long, and the last segment is the part that tells them apart.
function shortDir(dir: string): string {
  const segments = dir.split("/").filter(Boolean);
  return segments.length > 2 ? `…/${segments.at(-1)}` : dir;
}

function parseSsh(command: string): { host: string; inner: string } | null {
  if (!/^ssh\s/.test(command)) return null;
  let index = skipSpace(command, 3);
  // A `$VAR` before the destination holds options, as in `ssh $KEY host`.
  while (command[index] === "-" || command[index] === "$") {
    const flag = readWord(command, index);
    index = skipSpace(command, flag.end);
    if (flag.value.length === 2 && SSH_FLAGS_WITH_VALUE.has(flag.value[1])) {
      index = skipSpace(command, readWord(command, index).end);
    }
  }
  const destination = readWord(command, index);
  const host = shortHost(destination.value);
  const inner = readInnerCommand(command.slice(destination.end));
  return NAME.test(host) && inner ? { host, inner } : null;
}

function parseDockerExec(command: string): { container: string; inner: string } | null {
  const prefix = /^(?:sudo\s+(?:-n\s+)?)?docker\s+exec\s+/.exec(command);
  if (!prefix) return null;
  let index = prefix[0].length;
  while (command[index] === "-") {
    const flag = readWord(command, index);
    index = skipSpace(command, flag.end);
    if (DOCKER_EXEC_FLAGS_WITH_VALUE.has(flag.value)) {
      index = skipSpace(command, readWord(command, index).end);
    }
  }
  const container = readWord(command, index);
  let inner = command.slice(container.end).trim();
  const shell = /^(?:ba)?sh\s+-l?c\s+/.exec(inner);
  if (shell) inner = readInnerCommand(inner.slice(shell[0].length));
  return NAME.test(container.value) && inner ? { container: container.value, inner } : null;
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

export function summarizeShellCommand(command: string, cwd?: string): ShellCommandSummary {
  let current = stripRepeatedly(command, LEADING_NOISE);
  const cd = splitLeadingCd(current);
  let dir = cd?.dir;
  if (cd) current = cd.rest;
  const targets: string[] = [];
  // An ssh or docker exec that starts the command is unwrapped. One later in the command, like
  // `scp … && ssh host '…'`, still names the target when every such call goes to the same place.
  let laterScope = withoutHeredocBodies(current);
  const ssh = parseSsh(current);
  if (ssh) {
    targets.push(ssh.host);
    dir = undefined;
    current = stripRemoteBoilerplate(ssh.inner);
    laterScope = withoutHeredocBodies(current);
  } else {
    const laterSsh = findLater(laterScope, LATER_SSH, parseSsh);
    const host = onlyValue(laterSsh.map((call) => call.host));
    if (host) targets.push(host);
    if (laterSsh.length > 0) laterScope = host ? laterSsh.map((call) => call.inner).join("\n") : "";
  }
  const docker = parseDockerExec(current);
  if (docker) {
    targets.push(docker.container);
    current = stripRemoteBoilerplate(docker.inner);
  } else {
    const laterExec = findLater(laterScope, LATER_DOCKER_EXEC, parseDockerExec);
    const container = onlyValue(laterExec.map((call) => call.container));
    if (container) targets.push(container);
  }
  // A row shows one line, so a heredoc body or later script lines would only be cut off.
  let line = stripRepeatedly(current.split("\n")[0], TRAILING_NOISE).replace(/\s+/g, " ").trim();
  const shownDir = dir === undefined ? "." : shortDir(stripCwdPrefix(dir, cwd));
  if (shownDir !== ".") line = `cd ${shownDir} && ${line}`;
  const summary = line || command.trim().split("\n")[0];
  return targets.length > 0
    ? { target: targets.join(" › "), command: summary }
    : { command: summary };
}
