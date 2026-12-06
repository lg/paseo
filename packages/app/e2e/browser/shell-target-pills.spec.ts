import { test, expect } from "../support/fixtures";
import { daemonWsRoutePattern } from "../support/helpers/daemon-port";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";

const SAMPLE_ENTRIES = [
  {
    type: "user_message",
    text: "Check the UniFi database and containers across hosts.",
  },
  {
    type: "tool_call",
    callId: "call-1",
    name: "Bash",
    status: "completed",
    error: null,
    detail: {
      type: "shell",
      command: `ssh -J kahiliholo-key -i ~/.ssh/lg-personal-keypair -o IdentitiesOnly=yes root@192.168.1.1 'psql -U postgres -p 5434 -d unifi-network -X << "SQL"'`,
      output: "ok",
      exitCode: 0,
    },
  },
  {
    type: "reasoning",
    text: "Checking the latest 5-minute stat buckets next.",
  },
  {
    type: "tool_call",
    callId: "call-2",
    name: "Bash",
    status: "completed",
    error: null,
    detail: {
      type: "shell",
      command: `ssh -J kahiliholo-key -i ~/.ssh/lg-personal-keypair -o IdentitiesOnly=yes -o BatchMode=yes root@192.168.1.1 'psql -U postgres -p 5434 -d unifi-network -t -A -F "|" -c "SELECT 1;"'`,
      output: "1",
      exitCode: 0,
    },
  },
  {
    type: "tool_call",
    callId: "call-3",
    name: "Bash",
    status: "completed",
    error: null,
    detail: {
      type: "shell",
      command: `ssh lg-llm 'docker exec qwen-tp2a sed -n 480,640p cache.py'`,
      output: "def flush(): pass",
      exitCode: 0,
    },
  },
  {
    type: "tool_call",
    callId: "call-4",
    name: "Bash",
    status: "completed",
    error: null,
    detail: {
      type: "shell",
      command: `ssh -J kahiliholo-key root@192.168.1.1 'docker exec unifi-os journalctl -u unifi -n 50'`,
      output: "started",
      exitCode: 0,
    },
  },
  {
    type: "tool_call",
    callId: "call-5",
    name: "Bash",
    status: "completed",
    error: null,
    detail: {
      type: "shell",
      command: `docker exec postgres psql -U litellm -c "select 1"`,
      output: "1",
      exitCode: 0,
    },
  },
  {
    type: "tool_call",
    callId: "call-6",
    name: "Bash",
    status: "completed",
    error: null,
    detail: {
      type: "shell",
      command: `kubectl exec -n prod api-7f8b -- tail -n 50 /var/log/app.log`,
      output: "ready",
      exitCode: 0,
    },
  },
  {
    type: "tool_call",
    callId: "call-7",
    name: "Bash",
    status: "completed",
    error: null,
    detail: {
      type: "shell",
      command: `orb -m ubuntu uname -a`,
      output: "Linux ubuntu",
      exitCode: 0,
    },
  },
  {
    type: "tool_call",
    callId: "call-8",
    name: "Bash",
    status: "completed",
    error: null,
    detail: {
      type: "shell",
      command: [
        "TMPD=$(mktemp -d)",
        'ssh -G -F "$TMPD/cfg" example.com | grep identityfile',
        'ssh -G -F "$TMPD/cfg" example.com | grep addkeystoagent',
        'rm -rf "$TMPD"',
      ].join("\n"),
      output: "identityfile ~/.ssh/id_ed25519",
      exitCode: 0,
    },
  },
  {
    type: "tool_call",
    callId: "call-9",
    name: "Bash",
    status: "completed",
    error: null,
    detail: {
      type: "shell",
      command: [
        'echo "Checking lg-llm"',
        "ssh -o BatchMode=yes lg-llm uptime",
        "ssh -o BatchMode=yes lg-llm whoami",
      ].join("\n"),
      output: "up 12 days\nlg",
      exitCode: 0,
    },
  },
  {
    type: "tool_call",
    callId: "call-10",
    name: "Bash",
    status: "completed",
    error: null,
    detail: {
      type: "shell",
      command: [
        "K=~/.ssh/lg-rsa4096",
        '/usr/bin/ssh -i "$K" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$HOME/.ssh/known_hosts.tb" \\',
        '  -o ProxyCommand="/usr/bin/ssh -i $K -o BatchMode=yes -W %h:%p root@10.0.1.96" tbadmin@192.168.150.10 \\',
        `  'python3 - << "PY"`,
        "print(1)",
        "PY'",
      ].join("\n"),
      output: "1",
      exitCode: 0,
    },
  },
];

function buildSampleTimelineEntries() {
  const baseTs = Date.parse("2026-11-30T22:00:00.000Z");
  return SAMPLE_ENTRIES.map((item, idx) => ({
    provider: "claude",
    item,
    turnId: "turn-1",
    timestamp: new Date(baseTs + idx * 1000).toISOString(),
    seqStart: idx + 1,
    seqEnd: idx + 1,
    sourceSeqRanges: [{ startSeq: idx + 1, endSeq: idx + 1 }],
    collapsed: [],
  }));
}

test("renders multi-hop shell target pills on every shell row and resolves host aliases via the daemon", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => {
    localStorage.setItem("@paseo:app-settings", JSON.stringify({ theme: "light" }));
  });

  const agent = await seedMockAgentWorkspace({
    repoPrefix: "shell-target-pills-",
    title: "Shell target pills",
  });

  let sawResolveRequest = false;

  try {
    await page.routeWebSocket(daemonWsRoutePattern(), (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((message) => {
        const raw = typeof message === "string" ? message : message.toString("utf8");
        try {
          const envelope = JSON.parse(raw) as { type?: string; message?: { type?: string } };
          if (
            envelope.type === "session" &&
            envelope.message?.type === "network.resolve_hosts.request"
          ) {
            sawResolveRequest = true;
          }
        } catch {
          // Ignore non-JSON frames.
        }
        server.send(message);
      });
      server.onMessage((message) => {
        const raw = typeof message === "string" ? message : message.toString("utf8");
        try {
          const envelope = JSON.parse(raw) as {
            type?: string;
            message?: { type?: string; payload?: Record<string, unknown> };
          };
          if (
            envelope.type === "session" &&
            envelope.message?.type === "fetch_agent_timeline_response" &&
            envelope.message.payload?.agentId === agent.agentId
          ) {
            const entries = buildSampleTimelineEntries();
            envelope.message.payload.entries = entries;
            envelope.message.payload.window = {
              minSeq: 1,
              maxSeq: entries.length,
              nextSeq: entries.length + 1,
            };
            envelope.message.payload.startCursor = {
              epoch: envelope.message.payload.epoch,
              seq: 1,
            };
            envelope.message.payload.endCursor = {
              epoch: envelope.message.payload.epoch,
              seq: entries.length,
            };
            ws.send(JSON.stringify(envelope));
            return;
          }
          if (
            envelope.type === "session" &&
            envelope.message?.type === "network.resolve_hosts.response" &&
            envelope.message.payload
          ) {
            const resolved = (envelope.message.payload.resolved ?? {}) as Record<
              string,
              { name: string; jumpHosts?: string[] }
            >;
            if ("kahiliholo-key" in resolved) {
              resolved["kahiliholo-key"] = { name: "kahiliholo" };
            }
            if ("10.0.1.96" in resolved) {
              resolved["10.0.1.96"] = { name: "amd5950x" };
            }
            ws.send(JSON.stringify(envelope));
            return;
          }
        } catch {
          // Pass through non-JSON frames untouched.
        }
        ws.send(message);
      });
    });

    await openAgentRoute(page, agent);
    const pills = page.getByTestId("shell-target-pill");
    // 10 shell rows total: call-8 (`ssh -G example.com`) produces no pill, leaving 9 pills.
    await expect(pills).toHaveCount(9, { timeout: 20_000 });

    // Wait for daemon host resolution (`kahiliholo-key` -> `kahiliholo`) to apply on both repeated rows.
    await expect(pills.nth(0)).toContainText("kahiliholo");
    await expect(pills.nth(0)).toContainText("192.168.1.1");
    await expect(pills.nth(1)).toContainText("kahiliholo");
    await expect(pills.nth(1)).toContainText("192.168.1.1");
    await expect(pills.nth(2)).toContainText("lg-llm");
    await expect(pills.nth(2)).toContainText("qwen-tp2a");
    await expect(pills.nth(3)).toContainText("kahiliholo");
    await expect(pills.nth(3)).toContainText("192.168.1.1");
    await expect(pills.nth(3)).toContainText("unifi-os");
    await expect(pills.nth(4)).toContainText("postgres");
    await expect(pills.nth(5)).toContainText("prod");
    await expect(pills.nth(5)).toContainText("api-7f8b");
    await expect(pills.nth(6)).toContainText("ubuntu");
    await expect(pills.nth(7)).toHaveText("lg-llm");
    await expect(pills.nth(8)).toContainText("amd5950x");
    await expect(pills.nth(8)).toContainText("192.168.150.10");
    expect(sawResolveRequest).toBe(true);

    if (process.env.SHELL_PILLS_SCREENSHOT) {
      await page.waitForTimeout(300);
      await page.screenshot({ path: process.env.SHELL_PILLS_SCREENSHOT });
    }
  } finally {
    await agent.cleanup();
  }
});
