import { promises as dns } from "node:dns";
import { promises as fs } from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import type { ResolvedShellHost } from "@getpaseo/protocol/messages";
import { findExecutable } from "../executable-resolution/executable-resolution.js";
import { execCommand } from "./spawn.js";

const TAILSCALE_CACHE_TTL_MS = 5 * 60_000;
const TAILSCALE_TIMEOUT_MS = 2_000;
const REVERSE_DNS_CACHE_TTL_MS = 5 * 60_000;
const REVERSE_DNS_TIMEOUT_MS = 1_200;
const MAX_REVERSE_DNS_CACHE = 512;
const MAX_SSH_INCLUDE_DEPTH = 4;
const MAX_JUMP_DEPTH = 4;
const SSH_FLAGS_WITH_VALUE = new Set("BbcDEeFIiJLlmOoPpQRSWw");
const SSH_PROXY_NON_EXEC_FLAGS = new Set("GOVQ");
const PROXY_HOST_PATTERN = /^[\w.:-]+$/;

const IGNORED_ETC_HOSTS_IPS = new Set(["127.0.0.1", "::1", "0.0.0.0", "255.255.255.255"]);
const IGNORED_ETC_HOSTS_NAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "broadcasthost",
  "ip6-localhost",
  "ip6-loopback",
]);

interface SshStanza {
  patterns: string[];
  hostname?: string;
  proxyJump?: string[];
}

interface ParsedSshConfig {
  stanzas: SshStanza[];
  ipToAlias: Map<string, string>;
}

export interface ShellHostResolverDeps {
  sshConfigPath?: string;
  etcHostsPath?: string;
  loadTailscaleIpMap?: () => Promise<Map<string, string>>;
  lookupReverseDns?: (ip: string) => Promise<string | null>;
  now?: () => number;
}

export function cleanHostName(host: string): string {
  return host
    .trim()
    .replace(/^\[([^\]]+)\]$/, "$1")
    .replace(/\.+$/, "")
    .replace(/\.[\w-]+\.ts\.net$/i, "")
    .replace(/\.local$/i, "");
}

function stripJumpHostTarget(entry: string): string {
  const withoutUser = entry.trim().replace(/^[^@]+@/, "");
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(withoutUser);
  if (bracketed) return bracketed[1];
  // IPv4 or hostname with optional :port (leave bare IPv6 untouched).
  const colonIdx = withoutUser.lastIndexOf(":");
  if (colonIdx > 0 && withoutUser.indexOf(":") === colonIdx) {
    const port = withoutUser.slice(colonIdx + 1);
    if (/^\d+$/.test(port)) return withoutUser.slice(0, colonIdx);
  }
  return withoutUser;
}

function isWildcardPattern(pattern: string): boolean {
  return pattern.includes("*") || pattern.includes("?") || pattern.startsWith("!");
}

function sshPatternMatches(pattern: string, value: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const regexStr = `^${escaped.replace(/\*/g, ".*").replace(/\?/g, ".")}$`;
  return new RegExp(regexStr, "i").test(value);
}

function sshHostPatternsMatch(patterns: readonly string[], host: string): boolean {
  let matched = false;
  for (const pattern of patterns) {
    if (pattern.startsWith("!")) {
      if (sshPatternMatches(pattern.slice(1), host)) return false;
    } else if (sshPatternMatches(pattern, host)) {
      matched = true;
    }
  }
  return matched;
}

function splitSshConfigWords(text: string): string[] {
  const words: string[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i >= text.length) break;
    if (text[i] === '"') {
      i++;
      const start = i;
      while (i < text.length && text[i] !== '"') i++;
      words.push(text.slice(start, i));
      if (i < text.length) i++;
    } else {
      const start = i;
      while (i < text.length && !/\s/.test(text[i])) i++;
      words.push(text.slice(start, i));
    }
  }
  return words;
}

function stripSshComment(line: string): string {
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === "#" && !inQuotes) return line.slice(0, i);
  }
  return line;
}

function parseDirective(rawLine: string): { key: string; value: string } | null {
  const trimmed = stripSshComment(rawLine).trim();
  if (!trimmed) return null;
  const match = /^([A-Za-z0-9_-]+)(?:\s*=\s*|\s+)(.*)$/.exec(trimmed);
  if (!match) return null;
  return { key: match[1].toLowerCase(), value: match[2].trim() };
}

function resolveIncludePath(rawPattern: string, baseDir: string): string {
  if (rawPattern.startsWith("~/")) return path.join(homedir(), rawPattern.slice(2));
  if (path.isAbsolute(rawPattern)) return rawPattern;
  return path.join(baseDir, rawPattern);
}

async function expandIncludePatterns(
  patterns: readonly string[],
  baseDir: string,
): Promise<string[]> {
  const files: string[] = [];
  for (const rawPattern of patterns) {
    const expanded = resolveIncludePath(rawPattern, baseDir);
    if (!expanded.includes("*") && !expanded.includes("?")) {
      files.push(expanded);
      continue;
    }
    const dir = path.dirname(expanded);
    const glob = path.basename(expanded);
    try {
      const entries = await fs.readdir(dir);
      entries.sort();
      for (const entry of entries) {
        if (sshPatternMatches(glob, entry)) {
          files.push(path.join(dir, entry));
        }
      }
    } catch {
      // Missing include directory is allowed by OpenSSH.
    }
  }
  return files;
}

function readShellWord(text: string, start: number): { value: string; end: number } {
  let value = "";
  let i = start;
  while (i < text.length && !/[\s;&|)`]/.test(text[i])) {
    const ch = text[i];
    if (ch === "'") {
      const close = text.indexOf("'", i + 1);
      const stop = close === -1 ? text.length : close;
      value += text.slice(i + 1, stop);
      i = close === -1 ? text.length : close + 1;
    } else if (ch === '"') {
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < text.length) i++;
        value += text[i++];
      }
      if (i < text.length) i++;
    } else {
      value += ch;
      i++;
    }
  }
  return { value, end: i };
}

function splitShellWords(text: string): string[] {
  const words: string[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i >= text.length) break;
    const word = readShellWord(text, i);
    if (!word.value) break;
    words.push(word.value);
    i = word.end;
  }
  return words;
}

function parseJumpTargets(raw: string): string[] {
  if (!raw || raw.toLowerCase() === "none") return [];
  return raw
    .split(",")
    .map(stripJumpHostTarget)
    .filter((host) => Boolean(host) && PROXY_HOST_PATTERN.test(host));
}

function parseSshOptionJumpHosts(optValue: string, depth: number): string[] | null {
  const trimmed = optValue.trim();
  if (/^proxycommand\s*(?:=|\s)\s*(?:\/(?:usr\/)?bin\/)?false$/i.test(trimmed)) return null;
  const pj = /^proxyjump\s*(?:=|\s)\s*(.+)$/i.exec(trimmed);
  if (pj) return parseJumpTargets(pj[1]);
  const pc = /^proxycommand\s*(?:=|\s)\s*(.+)$/i.exec(trimmed);
  return pc ? extractProxyCommandJumps(pc[1], depth + 1) : [];
}

function parseProxyCommandFlags(
  words: readonly string[],
  start: number,
  depth: number,
): { jumpHosts: string[]; nextIndex: number } | null {
  let i = start;
  const jumpHosts: string[] = [];
  while (i < words.length && (words[i].startsWith("-") || words[i].startsWith("$"))) {
    const flag = words[i++];
    if (flag === "--") break;
    if (!flag.startsWith("-") || flag.startsWith("--")) continue;
    for (let k = 1; k < flag.length; k++) {
      const ch = flag[k];
      if (SSH_PROXY_NON_EXEC_FLAGS.has(ch)) return null;
      if (!SSH_FLAGS_WITH_VALUE.has(ch)) continue;
      const optValue = k + 1 < flag.length ? flag.slice(k + 1) : (words[i++] ?? "");
      if (ch === "J") {
        jumpHosts.push(...parseJumpTargets(optValue));
      } else if (ch === "o") {
        const optionJumps = parseSshOptionJumpHosts(optValue, depth);
        if (optionJumps === null) return null;
        jumpHosts.push(...optionJumps);
      }
      break;
    }
  }
  return { jumpHosts, nextIndex: i };
}

function extractProxyCommandWords(words: readonly string[], depth: number): string[] {
  if (depth >= MAX_JUMP_DEPTH) return [];
  let i = words[0] === "exec" ? 1 : 0;
  const bin = words[i];
  if (!bin || !/(?:^|\/)ssh$/.test(bin)) return [];

  const parsedFlags = parseProxyCommandFlags(words, i + 1, depth);
  if (!parsedFlags) return [];
  i = parsedFlags.nextIndex;

  const destination = words[i++];
  if (!destination) return parsedFlags.jumpHosts;
  const host = stripJumpHostTarget(destination);
  if (!host || !PROXY_HOST_PATTERN.test(host)) return parsedFlags.jumpHosts;

  const rest = words.slice(i);
  let nested: string[] = [];
  if (rest.length === 1) {
    nested = extractProxyCommandJumps(rest[0], depth + 1);
  } else if (rest.length > 1) {
    nested = extractProxyCommandWords(rest, depth + 1);
  }
  return [...parsedFlags.jumpHosts, host, ...nested];
}

export function extractProxyCommandJumps(commandText: string, depth = 0): string[] {
  if (depth >= MAX_JUMP_DEPTH) return [];
  const trimmed = commandText.trim();
  if (!trimmed || trimmed.toLowerCase() === "none") return [];
  return extractProxyCommandWords(splitShellWords(trimmed), depth);
}

function applyStanzaDirective(stanza: SshStanza, key: string, value: string): void {
  if (key === "hostname" && !stanza.hostname) {
    const words = splitSshConfigWords(value);
    if (words[0] && !words[0].includes("%")) {
      stanza.hostname = words[0];
    }
    return;
  }
  if (key === "proxyjump" && stanza.proxyJump === undefined) {
    const raw = splitSshConfigWords(value)[0];
    if (!raw) return;
    if (raw.toLowerCase() === "none") {
      stanza.proxyJump = [];
      return;
    }
    const hops = parseJumpTargets(raw);
    if (hops.length > 0) stanza.proxyJump = hops;
    return;
  }
  if (key === "proxycommand" && stanza.proxyJump === undefined) {
    const trimmed = value.trim();
    if (!trimmed) return;
    stanza.proxyJump = extractProxyCommandJumps(trimmed);
  }
}

async function readSshConfigStanzas(
  filePath: string,
  baseDir: string,
  depth: number,
  seen: Set<string>,
  stanzas: SshStanza[],
  fileMtimes: Map<string, number>,
): Promise<void> {
  const resolvedPath = path.resolve(filePath);
  if (depth > MAX_SSH_INCLUDE_DEPTH || seen.has(resolvedPath)) return;
  seen.add(resolvedPath);

  let content: string;
  try {
    const stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) return;
    fileMtimes.set(resolvedPath, stat.mtimeMs);
    content = await fs.readFile(resolvedPath, "utf8");
  } catch {
    return;
  }

  let current: SshStanza | null = null;
  let inMatchBlock = false;
  for (const line of content.split(/\r?\n/)) {
    const directive = parseDirective(line);
    if (!directive) continue;
    const { key, value } = directive;

    if (key === "include") {
      const includeTargets = await expandIncludePatterns(splitSshConfigWords(value), baseDir);
      for (const target of includeTargets) {
        await readSshConfigStanzas(target, baseDir, depth + 1, seen, stanzas, fileMtimes);
      }
      continue;
    }
    if (key === "match") {
      current = null;
      inMatchBlock = true;
      continue;
    }
    if (key === "host") {
      inMatchBlock = false;
      const patterns = splitSshConfigWords(value);
      current = patterns.length > 0 ? { patterns } : null;
      if (current) stanzas.push(current);
      continue;
    }
    if (!inMatchBlock && current) applyStanzaDirective(current, key, value);
  }
}

export function buildParsedSshConfig(stanzas: SshStanza[]): ParsedSshConfig {
  const ipToAlias = new Map<string, string>();
  for (const stanza of stanzas) {
    const concretePatterns = stanza.patterns.filter((p) => !isWildcardPattern(p));
    const firstConcreteName = concretePatterns.find((p) => isIP(cleanHostName(p)) === 0);
    const concreteIps = concretePatterns.filter((p) => isIP(cleanHostName(p)) !== 0);
    const primaryAlias = firstConcreteName ? cleanHostName(firstConcreteName) : null;

    if (primaryAlias && stanza.hostname) {
      const cleanedHostName = cleanHostName(stanza.hostname);
      if (isIP(cleanedHostName) !== 0 && !ipToAlias.has(cleanedHostName)) {
        ipToAlias.set(cleanedHostName, primaryAlias);
      }
    }
    if (primaryAlias) {
      for (const ipPattern of concreteIps) {
        const cleanedIp = cleanHostName(ipPattern);
        if (!ipToAlias.has(cleanedIp)) {
          ipToAlias.set(cleanedIp, primaryAlias);
        }
      }
    }
  }
  return { stanzas, ipToAlias };
}

export function parseEtcHosts(content: string): Map<string, string> {
  const ipToName = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const ip = parts[0];
    if (isIP(ip) === 0 || IGNORED_ETC_HOSTS_IPS.has(ip) || ipToName.has(ip)) continue;
    for (const candidate of parts.slice(1)) {
      const cleaned = cleanHostName(candidate);
      if (!cleaned || IGNORED_ETC_HOSTS_NAMES.has(cleaned.toLowerCase())) continue;
      if (isIP(cleaned) !== 0) continue;
      ipToName.set(ip, cleaned);
      break;
    }
  }
  return ipToName;
}

export function parseTailscaleStatusJson(stdout: string): Map<string, string> {
  const ipToName = new Map<string, string>();
  try {
    const parsed = JSON.parse(stdout) as {
      Self?: { HostName?: string; DNSName?: string; TailscaleIPs?: string[] };
      Peer?: Record<string, { HostName?: string; DNSName?: string; TailscaleIPs?: string[] }>;
    };
    const nodes = [parsed.Self, ...Object.values(parsed.Peer ?? {})];
    for (const node of nodes) {
      if (!node || !Array.isArray(node.TailscaleIPs)) continue;
      const dnsFirstLabel =
        typeof node.DNSName === "string" ? cleanHostName(node.DNSName).split(".")[0] : "";
      const name =
        dnsFirstLabel || (typeof node.HostName === "string" ? cleanHostName(node.HostName) : "");
      if (!name || isIP(name) !== 0) continue;
      for (const ip of node.TailscaleIPs) {
        if (typeof ip === "string" && isIP(ip) !== 0 && !ipToName.has(ip)) {
          ipToName.set(ip, name);
        }
      }
    }
  } catch {
    // Ignore malformed tailscale output.
  }
  return ipToName;
}

async function defaultLoadTailscaleIpMap(): Promise<Map<string, string>> {
  let tailscalePath = await findExecutable("tailscale");
  if (!tailscalePath && process.platform === "darwin") {
    const macAppPath = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
    try {
      await fs.access(macAppPath);
      tailscalePath = macAppPath;
    } catch {
      // Not installed.
    }
  }
  if (!tailscalePath) return new Map();

  try {
    const { stdout } = await execCommand(tailscalePath, ["status", "--json"], {
      maxBuffer: 4 * 1024 * 1024,
      timeout: TAILSCALE_TIMEOUT_MS,
    });
    return parseTailscaleStatusJson(stdout);
  } catch {
    return new Map();
  }
}

async function defaultLookupReverseDns(ip: string): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const lookup = dns.lookupService(ip, 0).then(
      ({ hostname }) => hostname,
      () => null,
    );
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), REVERSE_DNS_TIMEOUT_MS);
    });
    const raw = await Promise.race([lookup, timeout]);
    if (!raw) return null;
    const cleaned = cleanHostName(raw);
    if (
      !cleaned ||
      cleaned === ip ||
      isIP(cleaned) !== 0 ||
      cleaned.endsWith(".in-addr.arpa") ||
      cleaned.endsWith(".ip6.arpa")
    ) {
      return null;
    }
    return cleaned;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function shouldPreferSshHostName(alias: string, resolvedHostName: string): boolean {
  if (!resolvedHostName || isIP(resolvedHostName) !== 0) return false;
  const lowerAlias = alias.toLowerCase();
  const lowerResolved = resolvedHostName.toLowerCase();
  if (lowerAlias === lowerResolved) return false;
  // Prefer HostName when it is shorter (e.g. `kahiliholo-key` -> `kahiliholo`) or the alias is a
  // suffixed variant of the HostName (e.g. `kahiliholo-2222` -> `kahiliholo`).
  if (lowerAlias.startsWith(`${lowerResolved}-`) || lowerAlias.startsWith(`${lowerResolved}_`)) {
    return true;
  }
  if (resolvedHostName.length < alias.length && !resolvedHostName.includes(".")) {
    return true;
  }
  return false;
}

export class ShellHostResolver {
  private readonly sshConfigPath: string;
  private readonly etcHostsPath: string;
  private readonly loadTailscaleFn: () => Promise<Map<string, string>>;
  private readonly lookupReverseDnsFn: (ip: string) => Promise<string | null>;
  private readonly now: () => number;

  private sshCache: { config: ParsedSshConfig; mtimes: Map<string, number> } | null = null;
  private etcHostsCache: { map: Map<string, string>; mtimeMs: number | null } | null = null;
  private tailscaleCache: { map: Map<string, string>; expiresAt: number } | null = null;
  private tailscaleInFlight: Promise<Map<string, string>> | null = null;
  private readonly reverseDnsCache = new Map<string, { name: string | null; expiresAt: number }>();

  constructor(deps: ShellHostResolverDeps = {}) {
    this.sshConfigPath = deps.sshConfigPath ?? path.join(homedir(), ".ssh", "config");
    this.etcHostsPath =
      deps.etcHostsPath ??
      (process.platform === "win32"
        ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "drivers", "etc", "hosts")
        : "/etc/hosts");
    this.loadTailscaleFn = deps.loadTailscaleIpMap ?? defaultLoadTailscaleIpMap;
    this.lookupReverseDnsFn = deps.lookupReverseDns ?? defaultLookupReverseDns;
    this.now = deps.now ?? Date.now;
  }

  private async isSshCacheStale(mtimes: ReadonlyMap<string, number>): Promise<boolean> {
    if (mtimes.size === 0) {
      try {
        await fs.stat(this.sshConfigPath);
        return true;
      } catch {
        return false;
      }
    }
    for (const [file, mtimeMs] of mtimes) {
      try {
        const stat = await fs.stat(file);
        if (stat.mtimeMs !== mtimeMs) return true;
      } catch {
        return true;
      }
    }
    return false;
  }

  private async getSshConfig(): Promise<ParsedSshConfig> {
    if (this.sshCache && !(await this.isSshCacheStale(this.sshCache.mtimes))) {
      return this.sshCache.config;
    }

    const stanzas: SshStanza[] = [];
    const mtimes = new Map<string, number>();
    await readSshConfigStanzas(
      this.sshConfigPath,
      path.dirname(this.sshConfigPath),
      0,
      new Set(),
      stanzas,
      mtimes,
    );
    const config = buildParsedSshConfig(stanzas);
    this.sshCache = { config, mtimes };
    return config;
  }

  private async getEtcHosts(): Promise<Map<string, string>> {
    let mtimeMs: number | null = null;
    try {
      const stat = await fs.stat(this.etcHostsPath);
      mtimeMs = stat.mtimeMs;
    } catch {
      mtimeMs = null;
    }
    if (this.etcHostsCache && this.etcHostsCache.mtimeMs === mtimeMs) {
      return this.etcHostsCache.map;
    }
    if (mtimeMs === null) {
      const empty = new Map<string, string>();
      this.etcHostsCache = { map: empty, mtimeMs: null };
      return empty;
    }
    try {
      const content = await fs.readFile(this.etcHostsPath, "utf8");
      const map = parseEtcHosts(content);
      this.etcHostsCache = { map, mtimeMs };
      return map;
    } catch {
      const empty = new Map<string, string>();
      this.etcHostsCache = { map: empty, mtimeMs };
      return empty;
    }
  }

  private async getTailscaleIpMap(): Promise<Map<string, string>> {
    const now = this.now();
    if (this.tailscaleCache && this.tailscaleCache.expiresAt > now) {
      return this.tailscaleCache.map;
    }
    if (!this.tailscaleInFlight) {
      this.tailscaleInFlight = this.loadTailscaleFn()
        .catch(() => new Map<string, string>())
        .then((map) => {
          this.tailscaleCache = { map, expiresAt: this.now() + TAILSCALE_CACHE_TTL_MS };
          this.tailscaleInFlight = null;
          return map;
        });
    }
    return this.tailscaleInFlight;
  }

  private async getReverseDns(ip: string): Promise<string | null> {
    const now = this.now();
    const cached = this.reverseDnsCache.get(ip);
    if (cached && cached.expiresAt > now) return cached.name;

    const raw = await this.lookupReverseDnsFn(ip).catch(() => null);
    const cleaned = raw ? cleanHostName(raw) : null;
    const name =
      cleaned &&
      cleaned !== ip &&
      isIP(cleaned) === 0 &&
      !cleaned.endsWith(".in-addr.arpa") &&
      !cleaned.endsWith(".ip6.arpa")
        ? cleaned
        : null;
    this.reverseDnsCache.delete(ip);
    this.reverseDnsCache.set(ip, { name, expiresAt: this.now() + REVERSE_DNS_CACHE_TTL_MS });
    while (this.reverseDnsCache.size > MAX_REVERSE_DNS_CACHE) {
      const oldest = this.reverseDnsCache.keys().next().value;
      if (oldest === undefined) break;
      this.reverseDnsCache.delete(oldest);
    }
    return name;
  }

  private matchSshConfig(
    config: ParsedSshConfig,
    host: string,
  ): { hostname?: string; proxyJump?: string[] } {
    let hostname: string | undefined;
    let proxyJump: string[] | undefined;
    for (const stanza of config.stanzas) {
      if (!sshHostPatternsMatch(stanza.patterns, host)) continue;
      if (!hostname && stanza.hostname) hostname = stanza.hostname;
      if (!proxyJump && stanza.proxyJump) proxyJump = stanza.proxyJump;
      if (hostname && proxyJump) break;
    }
    return { hostname, proxyJump };
  }

  private async resolveOne(
    rawHost: string,
    sshConfig: ParsedSshConfig,
    etcHosts: Map<string, string>,
    tailscale: Map<string, string>,
    visited: Set<string>,
    depth: number,
  ): Promise<ResolvedShellHost> {
    const normalized = stripJumpHostTarget(rawHost);
    const cleaned = cleanHostName(normalized);
    if (!cleaned) return { name: rawHost };

    const sshMatch = this.matchSshConfig(sshConfig, normalized);

    let jumpHosts: string[] | undefined;
    if (sshMatch.proxyJump && depth < MAX_JUMP_DEPTH) {
      const resolvedJumps: string[] = [];
      for (const hop of sshMatch.proxyJump) {
        const hopKey = hop.toLowerCase();
        if (visited.has(hopKey)) continue;
        const nextVisited = new Set(visited);
        nextVisited.add(hopKey);
        const resolvedHop = await this.resolveOne(
          hop,
          sshConfig,
          etcHosts,
          tailscale,
          nextVisited,
          depth + 1,
        );
        if (resolvedHop.jumpHosts) resolvedJumps.push(...resolvedHop.jumpHosts);
        resolvedJumps.push(resolvedHop.name);
      }
      if (resolvedJumps.length > 0) jumpHosts = resolvedJumps;
    }

    let name = cleaned;
    if (isIP(cleaned) !== 0) {
      const resolvedIpName =
        sshConfig.ipToAlias.get(cleaned) ??
        tailscale.get(cleaned) ??
        etcHosts.get(cleaned) ??
        (await this.getReverseDns(cleaned));
      if (resolvedIpName) name = resolvedIpName;
    } else if (sshMatch.hostname) {
      const cleanedTarget = cleanHostName(sshMatch.hostname);
      if (shouldPreferSshHostName(cleaned, cleanedTarget)) {
        name = cleanedTarget;
      }
    }

    return jumpHosts ? { name, jumpHosts } : { name };
  }

  async resolveHosts(hosts: readonly string[]): Promise<Record<string, ResolvedShellHost>> {
    const unique = [...new Set(hosts.map((h) => h.trim()).filter(Boolean))];
    if (unique.length === 0) return {};

    const [sshConfig, etcHosts, tailscale] = await Promise.all([
      this.getSshConfig(),
      this.getEtcHosts(),
      this.getTailscaleIpMap(),
    ]);

    const entries = await Promise.all(
      unique.map(async (host) => {
        const result = await this.resolveOne(
          host,
          sshConfig,
          etcHosts,
          tailscale,
          new Set([host.toLowerCase()]),
          0,
        );
        return [host, result] as const;
      }),
    );

    return Object.fromEntries(entries);
  }
}

export const defaultShellHostResolver = new ShellHostResolver();
