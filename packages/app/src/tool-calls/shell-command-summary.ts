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
  /^set\s+-[a-z]+\s*(?:;|&&|\n)/,
  /^sleep\s+\d+\s*(?:;|&&|\n)/,
  /^timeout\s+\d+[smh]?\s+/,
];

const TRAILING_NOISE = [
  /\s*(?:2>&1\s*)?\|\s*(?:tail|head)(?:\s+-n)?(?:\s+-?\d+)?\s*$/,
  /\s*2>(?:&1|\/dev\/null)\s*$/,
  /\s*;\s*echo\s+["']?(?:exit[=: ]*)?\$\?["']?\s*$/,
];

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
  while (command[index] === "-") {
    const flag = readWord(command, index);
    index = skipSpace(command, flag.end);
    if (flag.value.length === 2 && SSH_FLAGS_WITH_VALUE.has(flag.value[1])) {
      index = skipSpace(command, readWord(command, index).end);
    }
  }
  const destination = readWord(command, index);
  const inner = readInnerCommand(command.slice(destination.end));
  return destination.value && inner ? { host: shortHost(destination.value), inner } : null;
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
  return container.value && inner ? { container: container.value, inner } : null;
}

export function summarizeShellCommand(command: string, cwd?: string): ShellCommandSummary {
  let current = stripRepeatedly(command, LEADING_NOISE);
  const cd = splitLeadingCd(current);
  let dir = cd?.dir;
  if (cd) current = cd.rest;
  const targets: string[] = [];
  const ssh = parseSsh(current);
  if (ssh) {
    targets.push(ssh.host);
    dir = undefined;
    current = stripRemoteBoilerplate(ssh.inner);
  }
  const docker = parseDockerExec(current);
  if (docker) {
    targets.push(docker.container);
    current = stripRemoteBoilerplate(docker.inner);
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
