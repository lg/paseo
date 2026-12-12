import { describe, expect, it } from "vitest";
import {
  extractResolvableHosts,
  resolveShellTargetHops,
  summarizeShellCommand,
  type ShellTargetHop,
} from "./shell-command-summary";

const cwd = "/Users/lg/proj/paseo-lg";

describe("summarizeShellCommand", () => {
  it.each([
    [
      "cd /Users/lg/proj/paseo-lg && bun .lg/cli.ts status 2>&1 | tail -30",
      "bun .lg/cli.ts status",
    ],
    [
      "cd /Users/lg/proj/paseo-lg/packages/app && bun run typecheck",
      "cd packages/app && bun run typecheck",
    ],
    [
      "cd /private/tmp/claude-501/x/scratchpad && bun cdp.ts shot",
      "cd …/scratchpad && bun cdp.ts shot",
    ],
    ["cd ~/Downloads && ls", "cd ~/Downloads && ls"],
    [
      "unset PASEO_HOME PASEO_AGENT_ID; bun .lg/cli.ts check 2>&1 | tail -40",
      "bun .lg/cli.ts check",
    ],
    [
      "unset $(env | grep -o '^CLAUDE[A-Z_]*') PASEO_HOME; bun .lg/cli.ts check",
      "bun .lg/cli.ts check",
    ],
    [
      "env -u PASEO_HOME -u PASEO_AGENT_ID bun run dev > /tmp/dev.log 2>&1",
      "bun run dev > /tmp/dev.log",
    ],
    [
      'S=/private/tmp/scratch; grep -n "File:" $S/calls.txt | head -60',
      'grep -n "File:" $S/calls.txt',
    ],
    ["sleep 30; tail -5 /tmp/out.txt", "tail -5 /tmp/out.txt"],
    ["FOO=1 bun test", "FOO=1 bun test"],
    ["python3 - <<'EOF'\nimport json\nEOF", "python3 - <<'EOF'"],
    ["ls -l /opt/homebrew/bin/ssh", "ls -l /opt/homebrew/bin/ssh"],
    ['echo "run; ssh fakehost uptime"', 'echo "run; ssh fakehost uptime"'],
    ["# /opt/homebrew/bin/ssh fakehost 'ls'\necho ok", "echo ok"],
    [
      'TMPD=$(mktemp -d)\nssh -G -F "$TMPD/cfg" example.com | grep identityfile\nssh -G -F "$TMPD/cfg" example.com | grep addkeystoagent\nrm -rf "$TMPD"',
      "TMPD=$(mktemp -d)",
    ],
    ["ssh -vG example.com | head -5", "ssh -vG example.com"],
    ["ssh -V\necho done", "ssh -V"],
    ["ssh -Q cipher\necho done", "ssh -Q cipher"],
    ["ssh -O check example.com\necho done", "ssh -O check example.com"],
    [
      "ssh -fN -L 8080:localhost:80 example.com\necho done",
      "ssh -fN -L 8080:localhost:80 example.com",
    ],
    [
      'TMPD=$(mktemp -d)\nssh -o BatchMode=yes -i "$TMPD/test_rsa" example.com </dev/null 2>&1\nssh -o BatchMode=yes -i "$TMPD/test_pq" example.com </dev/null 2>&1\nrm -rf "$TMPD"',
      "TMPD=$(mktemp -d)",
    ],
    [
      'TMPD=$(mktemp -d)\nssh -o BatchMode=yes -o ProxyCommand=false -i "$TMPD/test_rsa" example.com true\nssh -o BatchMode=yes -o ProxyCommand=false -i "$TMPD/test_pq" example.com true\nrm -rf "$TMPD"',
      "TMPD=$(mktemp -d)",
    ],
    [
      "ssh -oProxyCommand=/usr/bin/false example.com true",
      "ssh -oProxyCommand=/usr/bin/false example.com true",
    ],
    ["docker exec web\necho done", "docker exec web"],
  ])("cleans the local command %j", (command, expected) => {
    expect(summarizeShellCommand(command, cwd)).toEqual({ command: expected });
  });

  it.each<[string, ShellTargetHop[], string]>([
    [
      `ssh -i ~/.ssh/lg-personal-keypair root@10.0.1.240 'cd /opt/llama.cpp/tools/server; sed -n 1905,1935p server-context.cpp'`,
      [{ kind: "ssh", label: "10.0.1.240" }],
      "sed -n 1905,1935p server-context.cpp",
    ],
    [
      `ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -i ~/.ssh/key -o IdentityAgent=none lg@10.0.1.111 'nvidia-smi -L'`,
      [{ kind: "ssh", label: "10.0.1.111" }],
      "nvidia-smi -L",
    ],
    [
      `ssh -i /Users/lg/.ssh/key -o BatchMode=yes lg@lg-llm.taile65d0.ts.net '/home/lg/bin/deep-swe resume' 2>&1 | tail -8`,
      [{ kind: "ssh", label: "lg-llm" }],
      "/home/lg/bin/deep-swe resume",
    ],
    [
      `ssh -o BatchMode=yes -J amd5950x claws@10.0.1.194 'pmset -g'`,
      [
        { kind: "jump", label: "amd5950x" },
        { kind: "ssh", label: "10.0.1.194" },
      ],
      "pmset -g",
    ],
    [
      `ssh -J kahiliholo-key -i ~/.ssh/lg-personal-keypair -o IdentitiesOnly=yes -o BatchMode=yes root@192.168.1.1 'psql -U postgres -p 5434 -d unifi-network -c "SELECT 1"'`,
      [
        { kind: "jump", label: "kahiliholo-key" },
        { kind: "ssh", label: "192.168.1.1" },
      ],
      'psql -U postgres -p 5434 -d unifi-network -c "SELECT 1"',
    ],
    [
      `ssh -o ProxyJump=bastion1,user@bastion2:2222 root@192.168.1.1 'uptime'`,
      [
        { kind: "jump", label: "bastion1" },
        { kind: "jump", label: "bastion2" },
        { kind: "ssh", label: "192.168.1.1" },
      ],
      "uptime",
    ],
    [
      `K=~/.ssh/lg-rsa4096\n/usr/bin/ssh -i "$K" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$HOME/.ssh/known_hosts.tb" \\\n  -o ProxyCommand="/usr/bin/ssh -i $K -o BatchMode=yes -W %h:%p root@10.0.1.96" tbadmin@192.168.150.10 \\\n  'python3 - << "PY"\nprint(1)\nPY'`,
      [
        { kind: "jump", label: "10.0.1.96" },
        { kind: "ssh", label: "192.168.150.10" },
      ],
      'python3 - << "PY"',
    ],
    [
      `ssh -oProxyCommand="ssh -N -W %h:%p user@bastion.taile65d0.ts.net" target 'uptime'`,
      [
        { kind: "jump", label: "bastion" },
        { kind: "ssh", label: "target" },
      ],
      "uptime",
    ],
    [
      `ssh -o "ProxyCommand ssh -q bastion nc %h %p" target 'uptime'`,
      [
        { kind: "jump", label: "bastion" },
        { kind: "ssh", label: "target" },
      ],
      "uptime",
    ],
    [
      `ssh -o ProxyCommand="ssh -J hop1 -W %h:%p hop2" target 'uptime'`,
      [
        { kind: "jump", label: "hop1" },
        { kind: "jump", label: "hop2" },
        { kind: "ssh", label: "target" },
      ],
      "uptime",
    ],
    [
      `ssh -o ProxyCommand="ssh hop1 ssh -W %h:%p hop2" target 'uptime'`,
      [
        { kind: "jump", label: "hop1" },
        { kind: "jump", label: "hop2" },
        { kind: "ssh", label: "target" },
      ],
      "uptime",
    ],
    [
      `ssh -o ProxyCommand="cloudflared access ssh --hostname %h" app.example.com 'uptime'`,
      [{ kind: "ssh", label: "app.example.com" }],
      "uptime",
    ],
    [`ssh -o ProxyCommand=none target 'uptime'`, [{ kind: "ssh", label: "target" }], "uptime"],
    [
      `ssh -o ProxyCommand="ssh -W %h:%p %h" target 'uptime'`,
      [{ kind: "ssh", label: "target" }],
      "uptime",
    ],
    [
      `echo "=== VM ==="\n/usr/bin/ssh -i "$K" -o ProxyCommand="/usr/bin/ssh -i $K -W %h:%p root@10.0.1.96" tbadmin@192.168.150.10 'uptime'`,
      [
        { kind: "jump", label: "10.0.1.96" },
        { kind: "ssh", label: "192.168.150.10" },
      ],
      `echo "=== VM ==="`,
    ],
    [
      `scp -o ProxyCommand="/usr/bin/ssh -W %h:%p root@10.0.1.96" /tmp/a.txt tbadmin@192.168.150.10:/tmp/a.txt`,
      [
        { kind: "jump", label: "10.0.1.96" },
        { kind: "ssh", label: "192.168.150.10" },
      ],
      `scp -o ProxyCommand="/usr/bin/ssh -W %h:%p root@10.0.1.96" /tmp/a.txt tbadmin@192.168.150.10:/tmp/a.txt`,
    ],
    [
      `rsync -az -e 'ssh -o ProxyCommand="ssh -W %h:%p root@10.0.1.96"' /tmp/a tbadmin@192.168.150.10:/tmp/a`,
      [
        { kind: "jump", label: "10.0.1.96" },
        { kind: "ssh", label: "192.168.150.10" },
      ],
      `rsync -az -e 'ssh -o ProxyCommand="ssh -W %h:%p root@10.0.1.96"' /tmp/a tbadmin@192.168.150.10:/tmp/a`,
    ],
    [
      `ssh kahiliholo 'ssh root@192.168.1.1 "docker exec unifi-os journalctl -u unifi -n 50"'`,
      [
        { kind: "jump", label: "kahiliholo" },
        { kind: "ssh", label: "192.168.1.1" },
        { kind: "container", label: "unifi-os" },
      ],
      "journalctl -u unifi -n 50",
    ],
    [`ssh -T lg-llm uptime`, [{ kind: "ssh", label: "lg-llm" }], "uptime"],
    [
      `K="-i ~/.ssh/key"; ssh $K lg@10.0.1.111 'nvidia-smi -L'`,
      [{ kind: "ssh", label: "10.0.1.111" }],
      "nvidia-smi -L",
    ],
    [
      `ssh lg-llm '\nset -e\ncd ~/bench\n./run.sh --fast\n'`,
      [{ kind: "ssh", label: "lg-llm" }],
      "./run.sh --fast",
    ],
    [
      `ssh lg-llm 'sudo docker exec qwen-tp2a sh -c "ls /dev/nvidia* 2>&1 | head -3"'`,
      [
        { kind: "ssh", label: "lg-llm" },
        { kind: "container", label: "qwen-tp2a" },
      ],
      "ls /dev/nvidia*",
    ],
    [`docker exec -w /app web bun test`, [{ kind: "container", label: "web" }], "bun test"],
    [
      `docker compose -f compose.yml exec -T api pytest -q`,
      [{ kind: "container", label: "api" }],
      "pytest -q",
    ],
    [
      `podman exec db psql -c "select 1"`,
      [{ kind: "container", label: "db" }],
      'psql -c "select 1"',
    ],
    [
      `incus exec web-ct -- systemctl status nginx`,
      [{ kind: "container", label: "web-ct" }],
      "systemctl status nginx",
    ],
    [
      `kubectl exec -n prod api-7f8b -- tail -n 50 /var/log/app.log`,
      [
        { kind: "k8s", label: "prod" },
        { kind: "container", label: "api-7f8b" },
      ],
      "tail -n 50 /var/log/app.log",
    ],
    [`kubectl exec pod/api-7f8b -- ls /app`, [{ kind: "k8s", label: "api-7f8b" }], "ls /app"],
    [`orb -m ubuntu uname -a`, [{ kind: "vm", label: "ubuntu" }], "uname -a"],
    [`limactl shell dev -- ls -la`, [{ kind: "vm", label: "dev" }], "ls -la"],
    [`multipass exec primary -- uptime`, [{ kind: "vm", label: "primary" }], "uptime"],
    [`wsl -d Ubuntu-24.04 -- uname -r`, [{ kind: "vm", label: "Ubuntu-24.04" }], "uname -r"],
    [`cd /tmp && ssh lg-llm 'uptime'`, [{ kind: "ssh", label: "lg-llm" }], "uptime"],
    [
      `ssh lg-llm '\ncd ~/lg-llm; set -a; . ./.env 2>/dev/null; set +a\ndocker exec lg-llm-postgres psql -U litellm -c "select 1"\n'`,
      [
        { kind: "ssh", label: "lg-llm" },
        { kind: "container", label: "lg-llm-postgres" },
      ],
      'psql -U litellm -c "select 1"',
    ],
    [
      `ssh lg-llm 'ls ~/patch/; docker ps | grep qwen\ndocker exec qwen-tp2a sed -n 480,640p cache.py'`,
      [
        { kind: "ssh", label: "lg-llm" },
        { kind: "container", label: "qwen-tp2a" },
      ],
      "ls ~/patch/; docker ps | grep qwen",
    ],
    [
      `ssh lg-llm 'F=~/patch/cache.py; sed -n 649,700p $F; docker exec qwen-tp2a grep -n flush cache.py'`,
      [
        { kind: "ssh", label: "lg-llm" },
        { kind: "container", label: "qwen-tp2a" },
      ],
      "sed -n 649,700p $F; docker exec qwen-tp2a grep -n flush cache.py",
    ],
    [
      `scp -q /tmp/q.sql lg-llm:/tmp/q.sql && ssh lg-llm "docker exec lg-llm-postgres psql -f /tmp/q.sql"`,
      [
        { kind: "ssh", label: "lg-llm" },
        { kind: "container", label: "lg-llm-postgres" },
      ],
      `scp -q /tmp/q.sql lg-llm:/tmp/q.sql && ssh lg-llm "docker exec lg-llm-postgres psql -f /tmp/q.sql"`,
    ],
    [
      `scp -J kahiliholo-key /tmp/a.sql root@192.168.1.1:/tmp/a.sql`,
      [
        { kind: "jump", label: "kahiliholo-key" },
        { kind: "ssh", label: "192.168.1.1" },
      ],
      `scp -J kahiliholo-key /tmp/a.sql root@192.168.1.1:/tmp/a.sql`,
    ],
    [
      `/opt/homebrew/bin/ssh -o BatchMode=yes -i ~/.ssh/lg-personal-keypair -o IdentitiesOnly=yes root@amd5950x '\necho hello\n'`,
      [{ kind: "ssh", label: "amd5950x" }],
      "echo hello",
    ],
    [
      `/opt/homebrew/bin/ssh -o BatchMode=yes -i ~/.ssh/lg-personal-keypair -o IdentitiesOnly=yes lg@lg-mbp-m5 '\nbrew install 1password-cli\n'`,
      [{ kind: "ssh", label: "lg-mbp-m5" }],
      "brew install 1password-cli",
    ],
    [
      `/opt/homebrew/bin/scp -q /tmp/q.sql lg-llm:/tmp/q.sql && /usr/bin/ssh lg-llm "/usr/bin/sudo /usr/local/bin/docker exec lg-llm-postgres /opt/homebrew/bin/bash -c 'psql -f /tmp/q.sql'"`,
      [
        { kind: "ssh", label: "lg-llm" },
        { kind: "container", label: "lg-llm-postgres" },
      ],
      `/opt/homebrew/bin/scp -q /tmp/q.sql lg-llm:/tmp/q.sql && /usr/bin/ssh lg-llm "/usr/bin/sudo /usr/local/bin/docker exec lg-llm-postgres /opt/homebrew/bin/bash -c 'psql -f /tmp/q.sql'"`,
    ],
    [
      `/opt/homebrew/bin/kubectl exec -n prod api-7f8b -- tail -n 50 /var/log/app.log`,
      [
        { kind: "k8s", label: "prod" },
        { kind: "container", label: "api-7f8b" },
      ],
      "tail -n 50 /var/log/app.log",
    ],
    [
      `echo "=== VERIFY LG-MBP-M5 SSHD HARDENING ==="\n/opt/homebrew/bin/ssh -o BatchMode=yes -i ~/.ssh/lg-personal-keypair -o IdentitiesOnly=yes lg@lg-mbp-m5 '\nsudo sshd -T\n'`,
      [{ kind: "ssh", label: "lg-mbp-m5" }],
      `echo "=== VERIFY LG-MBP-M5 SSHD HARDENING ==="`,
    ],
    [
      `NEW_CA_B64=$(/opt/homebrew/bin/ssh -o BatchMode=yes -i ~/.ssh/lg-personal-keypair -o IdentitiesOnly=yes root@amd5950x 'base64 -w0 /etc/ssh/ca.pub')\necho "$NEW_CA_B64"`,
      [{ kind: "ssh", label: "amd5950x" }],
      `NEW_CA_B64=$(/opt/homebrew/bin/ssh -o BatchMode=yes -i ~/.ssh/lg-personal-keypair -o IdentitiesOnly=yes root@amd5950x 'base64 -w0 /etc/ssh/ca.pub')`,
    ],
    [
      `NEW_CA_B64="$(/opt/homebrew/bin/ssh -o BatchMode=yes root@amd5950x 'docker exec app cat /etc/ssh/ca.pub')"\necho "$NEW_CA_B64"`,
      [
        { kind: "ssh", label: "amd5950x" },
        { kind: "container", label: "app" },
      ],
      `NEW_CA_B64="$(/opt/homebrew/bin/ssh -o BatchMode=yes root@amd5950x 'docker exec app cat /etc/ssh/ca.pub')"`,
    ],
    [
      `echo "=== CHECK TB-FORWARD KEY IN TB VM ==="\n/opt/homebrew/bin/ssh -o BatchMode=yes root@amd5950x '\nssh tb-vm "cat ~/.ssh/authorized_keys"\n'`,
      [
        { kind: "jump", label: "amd5950x" },
        { kind: "ssh", label: "tb-vm" },
      ],
      `echo "=== CHECK TB-FORWARD KEY IN TB VM ==="`,
    ],
    [
      `echo "=== VERIFY ==="\nif /opt/homebrew/bin/ssh -o BatchMode=yes lg@lg-mbp-m5 'test -f /etc/ssh/sshd_config'; then echo ok; fi`,
      [{ kind: "ssh", label: "lg-mbp-m5" }],
      `echo "=== VERIFY ==="`,
    ],
    [
      `SSH_AUTH_SOCK="" /opt/homebrew/bin/ssh -o BatchMode=yes lg@lg-mbp-m5 'uptime'`,
      [{ kind: "ssh", label: "lg-mbp-m5" }],
      `SSH_AUTH_SOCK="" /opt/homebrew/bin/ssh -o BatchMode=yes lg@lg-mbp-m5 'uptime'`,
    ],
    [
      `echo "=== VERIFY ==="\n/opt/homebrew/bin/ssh "\${SSH_OPTS[@]}" lg@lg-mbp-m5 'uptime'`,
      [{ kind: "ssh", label: "lg-mbp-m5" }],
      `echo "=== VERIFY ==="`,
    ],
    [
      `echo "Checking lg-llm"\nssh -o BatchMode=yes lg-llm uptime\nssh -o BatchMode=yes lg-llm whoami`,
      [{ kind: "ssh", label: "lg-llm" }],
      `echo "Checking lg-llm"`,
    ],
    [
      `echo check && ssh -o BatchMode=yes lg-llm uptime && ssh -o BatchMode=yes lg-llm whoami`,
      [{ kind: "ssh", label: "lg-llm" }],
      `echo check && ssh -o BatchMode=yes lg-llm uptime && ssh -o BatchMode=yes lg-llm whoami`,
    ],
    [
      `ssh -o BatchMode=yes \\\n  lg-llm \\\n  'uptime'`,
      [{ kind: "ssh", label: "lg-llm" }],
      "uptime",
    ],
    [`ssh -i/tmp/GoodKey lg-llm uptime`, [{ kind: "ssh", label: "lg-llm" }], "uptime"],
  ])("shows where %j runs", (command, hops, expected) => {
    expect(summarizeShellCommand(command, cwd)).toEqual({
      hops,
      target: hops.map((hop) => hop.label).join(" › "),
      command: expected,
    });
  });

  const helpers = `K=~/.ssh/lg-rsa4096
benchvm() { /usr/bin/ssh -a -J gateway admin@bench-vm.local "$@"; }
llmhost() { /usr/bin/ssh -a -i "$K" -o ConnectTimeout=6 -o BatchMode=yes lg@lg-llm.taile65d0.ts.net "$@"; }`;

  it.each([
    `${helpers}\nllmhost 'bash -s' <<'LGSHELL'\ncd ~/q4; head -20 download.log; du -sh stock\nLGSHELL`,
    `'${helpers}\nllmhost '"'bash -s' <<'LGSHELL'\ncd ~/q4; head -20 download.log; du -sh stock\nLGSHELL"`,
    `'${helpers}\nllmhost '\\''bash -s'\\'' <<'\\''LGSHELL'\\''\ncd ~/q4; head -20 download.log; du -sh stock\nLGSHELL'`,
  ])("shows the invoked SSH helper and its remote script for %j", (command) => {
    expect(summarizeShellCommand(command, cwd)).toEqual({
      hops: [{ kind: "ssh", label: "lg-llm" }],
      target: "lg-llm",
      command: "head -20 download.log; du -sh stock",
    });
  });

  it("keeps the jump host and container of the selected SSH helper", () => {
    expect(summarizeShellCommand(`${helpers}\nbenchvm 'docker exec app uptime'`, cwd)).toEqual({
      hops: [
        { kind: "jump", label: "gateway" },
        { kind: "ssh", label: "bench-vm" },
        { kind: "container", label: "app" },
      ],
      target: "gateway › bench-vm › app",
      command: "uptime",
    });
  });

  it("does not treat input to a non-shell command as a remote script", () => {
    expect(
      summarizeShellCommand(`${helpers}\nllmhost cat <<EOF\nssh other uptime\nEOF`, cwd),
    ).toEqual({
      hops: [{ kind: "ssh", label: "lg-llm" }],
      target: "lg-llm",
      command: "cat",
    });
  });

  it.each([
    ["llmhost", "lg-llm"],
    ["ssh -a -o BatchMode=yes gpurig", "gpurig"],
  ])("finds the receiver of a script piped to %s", (receiver, host) => {
    const command = `'${helpers}
{ python3 - <<'"'PY'
print(1)
PY
cat <<'SCRIPT'
benchvm uptime
SCRIPT
} | ${receiver} 'python3 -u -'"`;
    expect(summarizeShellCommand(command)).toEqual({
      hops: [{ kind: "ssh", label: host }],
      target: host,
      command: "python3 -u -",
    });
  });

  it("finds a helper after a local script and before local cleanup", () => {
    const command = `python3 - <<'PY'\nprint(1)\nPY\n${helpers}\nllmhost 'uptime'\ngit status`;
    expect(summarizeShellCommand(command)).toMatchObject({ target: "lg-llm", command: "uptime" });
  });

  it("reads a script with only the outer double quotes removed", () => {
    const command = `pwd
remote() { ssh -o UserKnownHostsFile="'$HOME/.ssh/known_hosts node "$@"; }
remote '"'uptime'`;
    expect(summarizeShellCommand(command)).toMatchObject({ target: "node", command: "uptime" });
  });

  it.each(["", "echo 'benchvm uptime'", "cat <<EOF\nllmhost uptime\nEOF", "# llmhost uptime"])(
    "ignores unused SSH helpers followed by %j",
    (suffix) => {
      expect(summarizeShellCommand(`${helpers}\n${suffix}`, cwd).target).toBeUndefined();
    },
  );

  it("shows distinct helper destinations as peers without implying an SSH jump", () => {
    expect(summarizeShellCommand(`${helpers}\nbenchvm uptime\nllmhost whoami`).target).toBe(
      "bench-vm, lg-llm",
    );
  });

  const python = `import subprocess
def call(host, script):
    return subprocess.check_output(["ssh", "-a", "-o", "BatchMode=yes", host, "python3 -"], input=script)
a = call("lg@lg-llm.example.ts.net", "print(1)")
b = call("gpurig", "print(2)")
subprocess.run(["ssh", "gpurig", "uptime"])`;

  it.each([python, python.replaceAll('"', '\\"')])(
    "lists Python SSH destinations once in call order for %j",
    (body) => {
      const summary = summarizeShellCommand(`python3 - <<'PY'\n${body}\nPY`);
      expect(summary.command).toBe("python3 -");
      expect(summary.target).toBe("lg-llm, gpurig");
      expect(extractResolvableHosts(summary.hops)).toEqual(["lg-llm", "gpurig"]);
      expect(
        resolveShellTargetHops(summary.hops, { gpurig: { name: "gpu", jumpHosts: ["gateway"] } }),
      ).toEqual([{ kind: "ssh", label: "lg-llm, gpu" }]);
    },
  );

  it("ignores sample code, unused Python functions and unknown destinations", () => {
    const script = `python3 - <<'PY'
# subprocess.run(["ssh", "fake", "ls"])
sample = 'subprocess.run(["ssh", "fake", "ls"])'
def unused():
    subprocess.run(["ssh", "example", "ls"])
subprocess.run(["ssh", target, "ls"])
PY`;
    expect(summarizeShellCommand(script).target).toBeUndefined();
  });

  it("uses the Python subprocess target even when SSH helpers are defined but unused", () => {
    const command = `${helpers}
python3 - <<'PY'
subprocess.run(["/usr/bin/ssh", "-i", key, "user@gpurig.local", "uptime"])
PY`;
    expect(summarizeShellCommand(command)).toMatchObject({
      target: "gpurig",
      command: "python3 -",
    });
  });

  it("ignores ssh and docker exec that only appear inside a heredoc body", () => {
    const script =
      "python3 - <<'EOF'\ns = \"like `scp … && ssh host '…'`\"\nprint(\"docker exec x ls\")\nEOF";
    expect(summarizeShellCommand(script, cwd)).toEqual({ command: "python3 - <<'EOF'" });
    expect(
      summarizeShellCommand(`ssh lg-llm 'python3 - <<EOF\n"; docker exec x ls\nEOF'`, cwd),
    ).toEqual({
      hops: [{ kind: "ssh", label: "lg-llm" }],
      target: "lg-llm",
      command: "python3 - <<EOF",
    });
  });

  it("names no container when later calls go to different ones", () => {
    expect(
      summarizeShellCommand(`ssh lg-llm 'docker ps; docker exec a ls; docker exec b ls'`, cwd),
    ).toEqual({
      hops: [{ kind: "ssh", label: "lg-llm" }],
      target: "lg-llm",
      command: "docker ps; docker exec a ls; docker exec b ls",
    });
  });

  it("keeps the command when nothing is left after the cleanup", () => {
    expect(summarizeShellCommand("cd /Users/lg/proj/paseo-lg;", cwd)).toEqual({
      command: "cd /Users/lg/proj/paseo-lg;",
    });
  });
});

describe("resolveShellTargetHops", () => {
  it("resolves jump and ssh hops, expands implicit ProxyJump chains, and deduplicates jumps", () => {
    const hops: ShellTargetHop[] = [
      { kind: "jump", label: "kahiliholo-key" },
      { kind: "ssh", label: "router" },
      { kind: "container", label: "unifi-os" },
    ];
    expect(extractResolvableHosts(hops)).toEqual(["kahiliholo-key", "router"]);
    expect(
      resolveShellTargetHops(
        hops,
        {
          "kahiliholo-key": { name: "kahiliholo" },
          router: { name: "udm-pro", jumpHosts: ["kahiliholo"] },
        },
        { "100.78.145.119": "claws" },
      ),
    ).toEqual([
      { kind: "jump", label: "kahiliholo" },
      { kind: "ssh", label: "udm-pro" },
      { kind: "container", label: "unifi-os" },
    ]);
  });

  it("prefers Paseo host labels over generic daemon names", () => {
    expect(
      resolveShellTargetHops(
        [{ kind: "ssh", label: "100.78.145.119" }],
        { "100.78.145.119": { name: "clawss-macbook" } },
        { "100.78.145.119": "claws" },
      ),
    ).toEqual([{ kind: "ssh", label: "claws" }]);
  });
});
