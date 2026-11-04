import { describe, expect, it } from "vitest";
import { summarizeShellCommand } from "./shell-command-summary";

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
  ])("cleans the local command %j", (command, expected) => {
    expect(summarizeShellCommand(command, cwd)).toEqual({ command: expected });
  });

  it.each([
    [
      `ssh -i ~/.ssh/lg-personal-keypair root@10.0.1.240 'cd /opt/llama.cpp/tools/server; sed -n 1905,1935p server-context.cpp'`,
      "10.0.1.240",
      "sed -n 1905,1935p server-context.cpp",
    ],
    [
      `ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -i ~/.ssh/key -o IdentityAgent=none lg@10.0.1.111 'nvidia-smi -L'`,
      "10.0.1.111",
      "nvidia-smi -L",
    ],
    [
      `ssh -i /Users/lg/.ssh/key -o BatchMode=yes lg@lg-llm.taile65d0.ts.net '/home/lg/bin/deep-swe resume' 2>&1 | tail -8`,
      "lg-llm",
      "/home/lg/bin/deep-swe resume",
    ],
    [`ssh -o BatchMode=yes -J amd5950x claws@10.0.1.194 'pmset -g'`, "10.0.1.194", "pmset -g"],
    [`ssh -T lg-llm uptime`, "lg-llm", "uptime"],
    [`ssh lg-llm '\nset -e\ncd ~/bench\n./run.sh --fast\n'`, "lg-llm", "./run.sh --fast"],
    [
      `ssh lg-llm 'sudo docker exec qwen-tp2a sh -c "ls /dev/nvidia* 2>&1 | head -3"'`,
      "lg-llm › qwen-tp2a",
      "ls /dev/nvidia*",
    ],
    [`docker exec -w /app web bun test`, "web", "bun test"],
    [`cd /tmp && ssh lg-llm 'uptime'`, "lg-llm", "uptime"],
  ])("shows where %j runs", (command, target, expected) => {
    expect(summarizeShellCommand(command, cwd)).toEqual({ target, command: expected });
  });

  it("keeps the command when nothing is left after the cleanup", () => {
    expect(summarizeShellCommand("cd /Users/lg/proj/paseo-lg;", cwd)).toEqual({
      command: "cd /Users/lg/proj/paseo-lg;",
    });
  });
});
