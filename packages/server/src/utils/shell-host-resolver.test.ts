import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanHostName,
  parseEtcHosts,
  parseTailscaleStatusJson,
  ShellHostResolver,
} from "./shell-host-resolver.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "paseo-shell-host-resolver-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("cleanHostName", () => {
  it("strips brackets, trailing dots, .local, and Tailscale .ts.net suffixes", () => {
    expect(cleanHostName("lg-llm.taile65d0.ts.net.")).toBe("lg-llm");
    expect(cleanHostName("claws-5.local")).toBe("claws-5");
    expect(cleanHostName("[10.0.1.1]")).toBe("10.0.1.1");
    expect(cleanHostName("DESKTOP-Q4D2FBB.")).toBe("DESKTOP-Q4D2FBB");
  });
});

describe("parseEtcHosts", () => {
  it("maps non-loopback IPs to their first non-localhost hostname", () => {
    const map = parseEtcHosts(`
# comment
127.0.0.1 localhost
::1 localhost ip6-localhost
10.0.1.50 nas.local nas # storage
192.168.1.1 udm-pro
`);
    expect(map.get("127.0.0.1")).toBeUndefined();
    expect(map.get("::1")).toBeUndefined();
    expect(map.get("10.0.1.50")).toBe("nas");
    expect(map.get("192.168.1.1")).toBe("udm-pro");
  });
});

describe("parseTailscaleStatusJson", () => {
  it("maps self and peer tailnet IPs to short MagicDNS or host names", () => {
    const map = parseTailscaleStatusJson(
      JSON.stringify({
        Self: {
          HostName: "clawss-macbook",
          DNSName: "clawss-macbook.taile65d0.ts.net.",
          TailscaleIPs: ["100.78.145.119", "fd7a:115c::1"],
        },
        Peer: {
          p1: {
            HostName: "kahiliholo",
            DNSName: "kahiliholo.taile65d0.ts.net.",
            TailscaleIPs: ["100.112.155.113"],
          },
          p2: {
            HostName: "claws-kvm",
            TailscaleIPs: ["100.107.160.75"],
          },
        },
      }),
    );
    expect(map.get("100.78.145.119")).toBe("clawss-macbook");
    expect(map.get("fd7a:115c::1")).toBe("clawss-macbook");
    expect(map.get("100.112.155.113")).toBe("kahiliholo");
    expect(map.get("100.107.160.75")).toBe("claws-kvm");
  });
});

describe("ShellHostResolver", () => {
  it("resolves SSH aliases, reverse IPs, ProxyJump chains, Tailscale, /etc/hosts, and reverse DNS in priority order", async () => {
    const dir = await makeTempDir();
    const includedConfig = path.join(dir, "extra.conf");
    const sshConfig = path.join(dir, "config");
    const etcHosts = path.join(dir, "hosts");

    await writeFile(
      includedConfig,
      `
Host kahiliholo-key
  HostName kahiliholo
  Port 2222
  User root
`,
    );

    await writeFile(
      sshConfig,
      `
Include extra.conf

Host winpc
  HostName 10.0.1.213
  User "larry gadea"

Host lg-llm.taile65d0.ts.net 100.92.200.14 10.0.1.111
  User lg

Host prod
  HostName ec2-54-12-34-56.us-west-2.compute.amazonaws.com

Host router
  HostName 192.168.1.1
  ProxyJump kahiliholo-key
`,
    );

    await writeFile(etcHosts, "10.0.1.50 nas.local\n");

    const reverseDns = vi.fn(async (ip: string) => {
      if (ip === "10.0.1.213") return "desktop-q4d2fbb";
      if (ip === "10.0.1.99") return "printer.local";
      return null;
    });

    const resolver = new ShellHostResolver({
      sshConfigPath: sshConfig,
      etcHostsPath: etcHosts,
      loadTailscaleIpMap: async () => new Map([["100.112.155.113", "kahiliholo"]]),
      lookupReverseDns: reverseDns,
    });

    const result = await resolver.resolveHosts([
      "kahiliholo-key",
      "10.0.1.213",
      "100.92.200.14",
      "100.112.155.113",
      "10.0.1.50",
      "10.0.1.99",
      "192.168.1.1",
      "winpc",
      "prod",
      "router",
    ]);

    expect(result).toEqual({
      "kahiliholo-key": { name: "kahiliholo" },
      "10.0.1.213": { name: "winpc" },
      "100.92.200.14": { name: "lg-llm" },
      "100.112.155.113": { name: "kahiliholo" },
      "10.0.1.50": { name: "nas" },
      "10.0.1.99": { name: "printer" },
      // Reverse-mapped from `Host router / HostName 192.168.1.1`
      "192.168.1.1": { name: "router" },
      // Keeps short aliases rather than downgrading to an IP or a longer FQDN
      winpc: { name: "winpc" },
      prod: { name: "prod" },
      // Surfaces resolved implicit ProxyJump chain
      router: { name: "router", jumpHosts: ["kahiliholo"] },
    });

    // Reverse DNS should not be called for IPs already resolved via SSH config, Tailscale, or /etc/hosts.
    expect(reverseDns).toHaveBeenCalledTimes(1);
    expect(reverseDns).toHaveBeenCalledWith("10.0.1.99");
  });

  it("handles recursive ProxyJump chains without infinite loops", async () => {
    const dir = await makeTempDir();
    const sshConfig = path.join(dir, "config");
    await writeFile(
      sshConfig,
      `
Host hop-a
  ProxyJump hop-b
Host hop-b
  ProxyJump hop-a
`,
    );

    const resolver = new ShellHostResolver({
      sshConfigPath: sshConfig,
      etcHostsPath: path.join(dir, "missing"),
      loadTailscaleIpMap: async () => new Map(),
      lookupReverseDns: async () => null,
    });

    const result = await resolver.resolveHosts(["hop-a"]);
    expect(result["hop-a"]).toEqual({ name: "hop-a", jumpHosts: ["hop-b"] });
  });

  it("extracts and resolves SSH ProxyCommand jump hosts and honors ProxyCommand none", async () => {
    const dir = await makeTempDir();
    const sshConfig = path.join(dir, "config");
    const etcHosts = path.join(dir, "hosts");

    await writeFile(
      sshConfig,
      `
Host amd5950x
  HostName 10.0.1.96

Host tb-vm
  HostName 192.168.150.10
  User tbadmin
  ProxyCommand /usr/bin/ssh -i ~/.ssh/lg-rsa4096 -o BatchMode=yes -W %h:%p root@10.0.1.96

Host legacy-vm
  HostName 192.168.150.11
  ProxyCommand ssh -q amd5950x nc %h %p

Host chained-vm
  HostName 192.168.150.12
  ProxyCommand ssh -J kahiliholo -W %h:%p amd5950x

Host cf.internal
  HostName app.example.com
  ProxyCommand cloudflared access ssh --hostname %h

Host direct.internal
  HostName 10.0.1.50
  ProxyCommand none

Host *.internal
  ProxyCommand ssh -W %h:%p fallback-bastion
`,
    );

    await writeFile(etcHosts, "");

    const resolver = new ShellHostResolver({
      sshConfigPath: sshConfig,
      etcHostsPath: etcHosts,
      loadTailscaleIpMap: async () => new Map(),
      lookupReverseDns: async () => null,
    });

    const result = await resolver.resolveHosts([
      "tb-vm",
      "legacy-vm",
      "chained-vm",
      "cf.internal",
      "direct.internal",
      "other.internal",
    ]);

    expect(result).toEqual({
      "tb-vm": { name: "tb-vm", jumpHosts: ["amd5950x"] },
      "legacy-vm": { name: "legacy-vm", jumpHosts: ["amd5950x"] },
      "chained-vm": { name: "chained-vm", jumpHosts: ["kahiliholo", "amd5950x"] },
      "cf.internal": { name: "cf.internal" },
      "direct.internal": { name: "direct.internal" },
      "other.internal": { name: "other.internal", jumpHosts: ["fallback-bastion"] },
    });
  });
});
