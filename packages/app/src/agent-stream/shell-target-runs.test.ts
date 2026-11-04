import { describe, expect, it } from "vitest";
import type { StreamItem } from "@/types/stream";
import { createShellTargetRuns, findRepeatedShellTargets } from "./shell-target-runs";

const timestamp = new Date("2026-01-01T00:00:00.000Z");

function shell(id: string, command: string): StreamItem {
  return {
    kind: "tool_call",
    id,
    timestamp,
    payload: {
      source: "agent",
      data: {
        provider: "claude",
        callId: id,
        name: "Bash",
        status: "completed",
        error: null,
        detail: { type: "shell", command },
      },
    },
  };
}

function thought(id: string): StreamItem {
  return { kind: "thought", id, text: "", timestamp, status: "ready" };
}

function assistant(id: string): StreamItem {
  return { kind: "assistant_message", id, text: id, timestamp };
}

const box = (id: string) => shell(id, `ssh -i ~/.ssh/key root@10.0.1.240 'uptime'`);
const llm = (id: string) => shell(id, `ssh lg-llm 'uptime'`);
const local = (id: string) => shell(id, "bun run typecheck");

describe("findRepeatedShellTargets", () => {
  it("names the host once per run, across thinking rows", () => {
    const items = [box("a"), thought("t1"), box("b"), box("c"), llm("d"), llm("e"), box("f")];
    expect([...findRepeatedShellTargets(items)]).toEqual(["b", "c", "e"]);
  });

  it("starts a new run after a local command or a message", () => {
    const items = [box("a"), local("b"), box("c"), assistant("m"), box("d"), box("e")];
    expect([...findRepeatedShellTargets(items)]).toEqual(["e"]);
  });
});

describe("createShellTargetRuns", () => {
  it("continues a run from the history into the live head", () => {
    const runs = createShellTargetRuns();
    const history = [box("a"), box("b")];
    const repeats = runs(history, [box("c"), llm("d")]);
    expect(["a", "b", "c", "d"].map(repeats)).toEqual([false, true, true, false]);
  });
});
