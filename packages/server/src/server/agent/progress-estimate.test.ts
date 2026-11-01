import { describe, expect, it } from "vitest";
import type { AgentTimelineRow } from "./agent-timeline-store-types.js";
import { buildProgressEstimatePrompt } from "./progress-estimate.js";

const NOW = new Date("2026-10-31T12:00:00.000Z");

function row(seq: number, secondsAgo: number, item: AgentTimelineRow["item"]): AgentTimelineRow {
  return { seq, timestamp: new Date(NOW.getTime() - secondsAgo * 1000).toISOString(), item };
}

describe("buildProgressEstimatePrompt", () => {
  it("includes the request, the running command with its elapsed time and output, and background output", async () => {
    const rows: AgentTimelineRow[] = [
      row(1, 300, { type: "user_message", text: "Run the full test suite" }),
      row(2, 200, {
        type: "tool_call",
        callId: "bg",
        name: "Bash",
        status: "completed",
        error: null,
        detail: {
          type: "shell",
          command: "bun run build",
          output:
            "Command running in background with ID: b1. Output is being written to: /tmp/b1.output",
        },
      }),
      row(3, 90, {
        type: "tool_call",
        callId: "fg",
        name: "Bash",
        status: "running",
        error: null,
        detail: { type: "shell", command: "bunx vitest run", output: "Test Files 12 passed (40)" },
      }),
    ];

    const prompt = await buildProgressEstimatePrompt({
      cwd: "/repo",
      rows,
      backgroundTasks: [{ id: "b1", type: "local_bash", description: "Build the app" }],
      subagents: [],
      now: NOW,
      readOutputTail: async (path) => (path === "/tmp/b1.output" ? "[3/5] bundling" : null),
    });

    expect(prompt).toContain("## Latest request\nRun the full test suite");
    expect(prompt).toContain("- Bash, running for 90s\n  $ bunx vitest run");
    expect(prompt).toContain("Test Files 12 passed (40)");
    expect(prompt).toContain("- [local_bash] Build the app");
    expect(prompt).toContain("Output tail of /tmp/b1.output:\n[3/5] bundling");
  });

  it("reads the files a running command writes to and lists how long earlier runs took", async () => {
    const shell = (callId: string, command: string, status: "running" | "completed") =>
      ({
        type: "tool_call",
        callId,
        name: "Bash",
        status,
        error: null,
        detail: { type: "shell", command },
      }) as const;
    const rows: AgentTimelineRow[] = [
      row(1, 400, { type: "assistant_message", text: "Deploying." }),
      row(2, 260, shell("first", "bun .lg/cli.ts deploy > /tmp/deploy.txt 2>&1", "completed")),
      row(3, 258, shell("quick", "git status", "completed")),
      row(4, 60, { type: "assistant_message", text: "Deploying again." }),
      row(
        5,
        60,
        shell(
          "now",
          "bun .lg/cli.ts deploy > /tmp/deploy.txt 2>&1 | tee -a logs/deploy.log",
          "running",
        ),
      ),
    ];
    const reads: string[] = [];

    const prompt = await buildProgressEstimatePrompt({
      cwd: "/repo",
      rows,
      backgroundTasks: [],
      subagents: [],
      now: NOW,
      readOutputTail: async (path) => {
        reads.push(path);
        return path === "/tmp/deploy.txt" ? "$ bunx expo export --platform web" : null;
      },
    });

    expect(reads).toEqual(["/tmp/deploy.txt", "/repo/logs/deploy.log"]);
    expect(prompt).toContain("Output tail of /tmp/deploy.txt:\n$ bunx expo export --platform web");
    expect(prompt).toContain(
      "## Earlier commands and how long they took\n- about 140s: bun .lg/cli.ts deploy > /tmp/deploy.txt 2>&1",
    );
    expect(prompt).not.toContain("s: git status");
  });

  it("lists running subagents with their recent activity", async () => {
    const prompt = await buildProgressEstimatePrompt({
      cwd: "/repo",
      rows: [row(1, 10, { type: "user_message", text: "Review the PR" })],
      backgroundTasks: [],
      subagents: [
        {
          title: "Explore auth",
          startedAt: new Date(NOW.getTime() - 40_000),
          rows: [
            row(1, 30, { type: "assistant_message", text: "Read 4 of 9 files" }),
            row(2, 12, {
              type: "tool_call",
              callId: "sub-bash",
              name: "Bash",
              status: "running",
              error: null,
              detail: { type: "shell", command: "bun test auth" },
            }),
          ],
        },
      ],
      now: NOW,
    });

    expect(prompt).toContain(
      "## Running subagents\n### Explore auth, running for 40s\nRead 4 of 9 files",
    );
    expect(prompt).toContain("Running now:\n- Bash, running for 12s\n  $ bun test auth");
    expect(prompt).not.toContain("## Running now");
    expect(prompt).not.toContain("## Background jobs");
  });
});
