import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import type { ProviderEvent } from "@getpaseo/plugin/server/provider";
import { afterEach, describe, expect, it } from "vitest";
import { createAntigravityProvider } from "./provider.js";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

async function launchAgent(source: string) {
  const directory = await mkdtemp(path.join(tmpdir(), "paseo-antigravity-acp-"));
  directories.push(directory);
  const executable = path.join(directory, "agy.cjs");
  await writeFile(executable, source);
  return {
    directory,
    executable,
    launch: {
      command: process.execPath,
      args: [executable, "acp"],
      env: { CAPTURE: path.join(directory, "requests.ndjson") },
    },
  };
}

it("uses clean agy acp command without --disable-telemetry and on_demand catalog refresh", () => {
  const provider = createAntigravityProvider();
  expect(provider.command).toEqual(["agy", "acp"]);
  expect(provider.catalogRefresh).toBe("on_demand");
});

it("rejects agy versions older than 1.5.1 without spawning agy acp", async () => {
  const { launch } = await launchAgent(`
    const { appendFileSync } = require("node:fs");
    appendFileSync(process.env.CAPTURE, JSON.stringify(process.argv.slice(2)) + "\\n");
    if (process.argv.includes("acp")) process.exit(1);
    if (process.argv.includes("--version")) console.log("1.5.0");
  `);
  const provider = createAntigravityProvider();
  expect(await provider.status!({ launch })).toEqual({
    available: false,
    diagnostic: [
      "Antigravity CLI 1.5.0 is older than 1.5.1. Update Antigravity CLI to 1.5.1 or later (earlier versions restrict model access for ACP clients).",
      "SSH session: no",
      "Sign-in: can differ from agy over SSH",
    ].join("\n"),
  });
  const invocations = (await readFile(launch.env.CAPTURE, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as string[]);
  expect(invocations).toHaveLength(1);
  expect(invocations[0]).toContain("--version");
  expect(invocations[0]).not.toContain("acp");
});

it("memoizes agy --version by binary stat across repeated status() checks", async () => {
  const { executable, launch } = await launchAgent(`
    const { appendFileSync } = require("node:fs");
    appendFileSync(process.env.CAPTURE, JSON.stringify(process.argv.slice(2)) + "\\n");
    if (process.argv.includes("--version")) console.log("1.5.18");
  `);
  const provider = createAntigravityProvider();
  expect(await provider.status!({ launch })).toMatchObject({ available: true });
  expect(await provider.status!({ launch })).toMatchObject({ available: true });
  const beforeModify = (await readFile(launch.env.CAPTURE, "utf8")).trim().split("\n");
  expect(beforeModify).toHaveLength(1);

  // Modifying the binary invalidates the stat-keyed memoization.
  await writeFile(
    executable,
    `
    const { appendFileSync } = require("node:fs");
    appendFileSync(process.env.CAPTURE, JSON.stringify(process.argv.slice(2)) + "\\n");
    if (process.argv.includes("--version")) console.log("1.5.0");
  `,
  );
  expect(await provider.status!({ launch })).toMatchObject({
    available: false,
    diagnostic: expect.stringContaining("1.5.0 is older than 1.5.1"),
  });
  const afterModify = (await readFile(launch.env.CAPTURE, "utf8")).trim().split("\n");
  expect(afterModify).toHaveLength(2);
});

const versionedCliAgent = `
  if (process.argv.includes("--version")) {
    console.log("1.5.18");
    process.exit(0);
  }
  process.exit(1);
`;

describe("diagnostic", () => {
  it("says agy runs outside an SSH session when the daemon has no SSH variables", async () => {
    const { launch } = await launchAgent(versionedCliAgent);
    expect(await createAntigravityProvider().status!({ launch })).toEqual({
      available: true,
      diagnostic: "SSH session: no\nSign-in: can differ from agy over SSH",
    });
  });

  it.each(["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"])(
    "says agy runs in an SSH session when the daemon has %s",
    async (variable) => {
      const { launch } = await launchAgent(versionedCliAgent);
      const env = { ...launch.env, [variable]: "set" };
      expect(await createAntigravityProvider().status!({ launch: { ...launch, env } })).toEqual({
        available: true,
        diagnostic: `SSH session: yes (${variable})\nSign-in: can differ from agy outside SSH`,
      });
    },
  );

  it("says whether agy runs in an SSH session when --version fails", async () => {
    const { launch } = await launchAgent(`process.exit(1);`);
    const env = { ...launch.env, SSH_CONNECTION: "set" };
    expect(await createAntigravityProvider().status!({ launch: { ...launch, env } })).toEqual({
      available: false,
      diagnostic: [
        "Antigravity CLI did not report its version. Install Antigravity 1.5.1 or later.",
        "SSH session: yes (SSH_CONNECTION)",
        "Sign-in: can differ from agy outside SSH",
      ].join("\n"),
    });
  });
});

it("appends ACP args for a bare-binary command override", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "paseo-antigravity-bare-"));
  directories.push(directory);
  const executable = path.join(directory, "agy");
  const argsFile = path.join(directory, "argv.json");
  await writeFile(
    executable,
    `#!${process.execPath}
const { writeFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("1.5.18");
  process.exit(0);
}
writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(args));
if (args[0] !== "acp") {
  process.stderr.write("missing acp subcommand");
  process.exit(1);
}
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  if (method === "initialize") send({ id, result: { protocolVersion: 1 } });
});
`,
  );
  await chmod(executable, 0o755);

  const provider = createAntigravityProvider();
  const bareLaunch = { command: executable, args: [] as string[], env: {} };
  expect(await provider.status!({ launch: bareLaunch })).toMatchObject({ available: true });

  const connection = await provider.connect({
    launch: bareLaunch,
    versions: [1],
    capabilities: [],
  });
  await connection.close();
  expect(JSON.parse(await readFile(argsFile, "utf8"))).toEqual(["acp"]);
});

it("publishes Antigravity skills separately from built-in commands", async () => {
  const { directory, launch } = await launchAgent(`
    const { createInterface } = require("node:readline");
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
    createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method } = JSON.parse(line);
      if (method === "initialize") {
        send({ id, result: { protocolVersion: 1 } });
      }
      if (method === "session/new") {
        send({ id, result: { sessionId: "native", modes: {
          currentModeId: "default", availableModes: [{ id: "default", name: "Default" }],
        } } });
        send({ method: "session/update", params: { sessionId: "native", update: {
          sessionUpdate: "available_commands_update",
          availableCommands: ["goal", "compact", "schedule", "browser", "plan", "grill-me",
            "teamwork", "learn", "boost", "agy-customizations", "antigravity-guide", "diagnose"]
            .map(name => ({ name, description: name })),
        } } });
      }
    });
  `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: [],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "new",
      sessionId: "test",
      history: "skip",
      config: { cwd: directory, env: {}, mcpServers: {}, settings: {}, persist: false },
    });
    await expect
      .poll(() =>
        events.find(
          (event) => event.type === "session.commands" || event.type === "request.failed",
        ),
      )
      .toMatchObject({ type: "session.commands" });
    await expect
      .poll(() => events.find((event) => event.type === "session.commands")?.commands)
      .toEqual([
        ...[
          "goal",
          "compact",
          "schedule",
          "browser",
          "plan",
          "grill-me",
          "teamwork",
          "learn",
          "boost",
        ].map((name) => ({ name, description: name, kind: "command" })),
        ...["agy-customizations", "antigravity-guide", "diagnose"].map((name) => ({
          name,
          description: name,
          kind: "skill",
        })),
      ]);
  } finally {
    await connection.close();
  }
});

it.each([true, false])(
  "loads a saved stream-JSON session with ACP system prompt support %s",
  async (supportsSystemPrompt) => {
    const { directory, launch } = await launchAgent(`
      if (process.argv.includes("--version")) {
        console.log("1.5.18");
        process.exit(0);
      }
      const { appendFileSync } = require("node:fs");
      const { createInterface } = require("node:readline");
      const configOptions = [
        { id: "model", name: "Model", category: "model", type: "select", currentValue: "gemini-4-neon",
          options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }, { value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" }, { value: "gemini-4-neon-high", name: "Gemini 4 Neon High" }] },
        { id: "thought_level", name: "Thinking", category: "thought_level", type: "select", currentValue: "low",
          options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }] },
        { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "accept-edits",
          options: [{ value: "default", name: "Default" }, { value: "accept-edits", name: "Accept edits" }] },
      ];
      const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
      createInterface({ input: process.stdin }).on("line", (line) => {
        appendFileSync(process.env.CAPTURE, line + "\\n");
        const { id, method, params } = JSON.parse(line);
        switch (method) {
          case "initialize":
            send({ id, result: { protocolVersion: 1, agentCapabilities: {
              loadSession: true,
              _meta: { antigravity: { systemPrompt: { append: ${supportsSystemPrompt} } } },
            } } });
            break;
          case "session/load":
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Saved reply" },
            } } });
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call", toolCallId: "write", name: "write_file", title: "File notes.txt",
              status: "completed", kind: "edit", rawInput: { Path: "/repo/notes.txt", Content: "hello" },
            } } });
            send({ id, result: { configOptions } });
            break;
          case "session/set_config_option":
            configOptions.find(option => option.id === params.configId).currentValue = params.value;
            send({ id, result: { configOptions } });
            break;
          case "session/close":
            send({ id, result: {} });
            break;
        }
      });
    `);
    const provider = createAntigravityProvider();
    expect(await provider.status!({ launch })).toMatchObject({ available: true });
    const connection = await provider.connect({
      launch,
      clientInfo: { name: "paseo", title: "Paseo", version: "0.17.5" },
      versions: [1],
      capabilities: ["session.configure", "session.persistence"],
    });
    const events: ProviderEvent[] = [];
    connection.onEvent((event) => events.push(event));
    try {
      await connection.send({
        type: "session.open",
        requestId: "restore",
        sessionId: "test",
        history: "replay",
        persistence: { version: 1, data: { conversationId: "saved-conversation" } },
        config: {
          cwd: directory,
          model: "gemini-3.8-flash-high",
          mode: "full-access",
          systemPrompt: "A test system instruction",
          env: {},
          mcpServers: {},
          settings: {},
          persist: true,
        },
      });
      await expect
        .poll(
          () =>
            events.find(
              (event) => event.type === "session.ready" || event.type === "request.failed",
            ),
          { timeout: 3_000 },
        )
        .toMatchObject({ type: "session.ready" });
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "session.opened",
          persistence: { version: 1, data: { sessionId: "saved-conversation" } },
        }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "timeline.item",
          item: expect.objectContaining({ type: "assistant_message", text: "Saved reply" }),
        }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "session.config",
          config: expect.objectContaining({
            mode: "full-access",
            modes: expect.arrayContaining([
              expect.objectContaining({ id: "full-access", isUnattended: true }),
            ]),
            model: "gemini-3.8-flash",
            thinkingOption: "high",
          }),
        }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "timeline.item",
          item: expect.objectContaining({
            type: "tool_call",
            detail: { type: "write", filePath: "/repo/notes.txt", content: "hello" },
          }),
        }),
      );
      await connection.send({
        type: "session.configure",
        requestId: "native-model",
        sessionId: "test",
        changes: { model: "gemini-4-neon-high" },
      });
      await expect
        .poll(() =>
          events.find(
            (event) =>
              event.type === "session.config" && event.config.model === "gemini-4-neon-high",
          ),
        )
        .toBeDefined();
      const requests = (await readFile(launch.env.CAPTURE, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const initialize = requests.find((request) => request.method === "initialize");
      expect(initialize.params.clientInfo).toEqual({
        name: "paseo",
        title: "Paseo",
        version: "0.17.5",
      });
      const load = requests.find((request) => request.method === "session/load");
      expect(load.params.sessionId).toBe("saved-conversation");
      expect(load.params._meta).toEqual(
        supportsSystemPrompt
          ? { antigravity: { systemPrompt: { append: "A test system instruction" } } }
          : undefined,
      );
    } finally {
      await connection.close();
    }
  },
);

const completedToolCalls = [
  {
    toolCallId: "shell",
    name: "run_command",
    kind: "execute",
    rawInput: {
      CommandLine: "printf test; exit 7",
      WaitMsBeforeAsync: 5000,
      toolSummary: "Run exit code test",
    },
    rawOutput: { output: "Command exited with code 7.\n\nCommand output:\ntest", exit_code: 7 },
  },
  {
    toolCallId: "read",
    name: "read_file",
    kind: "read",
    locations: [{ path: "/repo/probe.txt" }],
    rawInput: { Path: "/repo/probe.txt", StartLine: 2, EndLine: 2 },
  },
  {
    toolCallId: "write",
    name: "write_file",
    kind: "edit",
    locations: [{ path: "/repo/probe.txt" }],
    rawInput: { Path: "/repo/probe.txt", Content: "alpha\nbeta\ngamma\n", Overwrite: true },
    rawOutput: {},
    content: [{ type: "diff", path: "/repo/probe.txt", newText: "alpha\nbeta\ngamma\n" }],
  },
  {
    toolCallId: "edit",
    name: "edit_file",
    kind: "edit",
    locations: [{ path: "/repo/probe.txt" }],
    rawInput: { Path: "/repo/probe.txt", Target: "beta", Replacement: "delta" },
    rawOutput: {},
    content: [
      {
        type: "diff",
        path: "/repo/probe.txt",
        oldText: "alpha\nbeta\ngamma\n",
        newText: "alpha\ndelta\ngamma\n",
      },
    ],
  },
  {
    toolCallId: "web",
    name: "search_web",
    kind: "search",
    rawInput: { query: "IANA example domains" },
  },
  {
    toolCallId: "paseo",
    name: "mcp_paseo_send_agent_prompt",
    kind: "other",
    rawInput: { agentId: "agent-1", prompt: "Hello", toolSummary: "Send message" },
  },
  {
    toolCallId: "mcp",
    name: "mcp_local_tools_echo_message",
    kind: "other",
    rawInput: { message: "hello", toolSummary: "Echo message hello" },
  },
  {
    toolCallId: "ambiguous",
    name: "mcp_paseo_get_agent_status",
    kind: "other",
    rawInput: { agentId: "agent-1", toolSummary: "Get agent status" },
  },
];

it.each(["live", "replay"] as const)(
  "maps Antigravity tool calls in %s timelines",
  async (source) => {
    const { directory, launch } = await launchAgent(`
    const { createInterface } = require("node:readline");
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
    const tools = ${JSON.stringify(completedToolCalls)};
    const modes = { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }] };
    createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method, params } = JSON.parse(line);
      const update = (update) => send({ method: "session/update", params: { sessionId: params.sessionId ?? "agy-session", update } });
      switch (method) {
        case "initialize":
          send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
          break;
        case "session/new":
          send({ id, result: { sessionId: "agy-session", modes } });
          update({ sessionUpdate: "available_commands_update", availableCommands: [] });
          break;
        case "session/load":
        case "session/prompt":
          for (const { rawOutput, content, ...tool } of tools) {
            const completed = { status: "completed", rawOutput, content };
            if (method === "session/load") {
              update({ sessionUpdate: "tool_call", title: tool.name, ...tool, ...completed });
            } else {
              update({ sessionUpdate: "tool_call", title: tool.name, ...tool, status: "in_progress" });
              update({ sessionUpdate: "tool_call_update", toolCallId: tool.toolCallId, ...completed });
            }
          }
          send({ id, result: method === "session/load" ? { modes } : { stopReason: "end_turn" } });
          break;
        case "session/close":
          send({ id, result: {} });
          break;
      }
    });
  `);
    const connection = await createAntigravityProvider().connect({
      launch,
      versions: [1],
      capabilities: ["session.persistence", "prompt.message"],
    });
    const events: ProviderEvent[] = [];
    connection.onEvent((event) => events.push(event));
    try {
      await connection.send({
        type: "session.open",
        requestId: "open",
        sessionId: "test",
        history: source === "replay" ? "replay" : "skip",
        persistence:
          source === "replay" ? { version: 1, data: { sessionId: "agy-session" } } : undefined,
        config: {
          cwd: directory,
          env: {},
          mcpServers: {
            paseo_get: { type: "stdio", command: "other-server" },
            local_tools: { type: "stdio", command: "echo-mcp" },
          },
          settings: {},
          persist: true,
        },
      });
      await expect
        .poll(
          () =>
            events.find(
              (event) => event.type === "session.ready" || event.type === "request.failed",
            ),
          { timeout: 4_000 },
        )
        .toMatchObject({ type: "session.ready" });
      if (source === "live") {
        await connection.send({
          type: "session.prompt",
          sessionId: "test",
          prompt: {
            clientMessageId: "exercise-tools",
            delivery: "auto",
            input: { type: "message", content: [{ type: "text", text: "Exercise tools" }] },
          },
        });
      }
      const calls = () =>
        events.flatMap((event) =>
          event.type === "timeline.item" && event.item.type === "tool_call" ? [event.item] : [],
        );
      await expect
        .poll(() => calls().filter((call) => call.status === "completed").length)
        .toBe(completedToolCalls.length);
      const completed = Object.fromEntries(calls().map((call) => [call.id, call]));
      expect(completed.shell.detail).toEqual({
        type: "shell",
        command: "printf test; exit 7",
        output: "Command exited with code 7.\n\nCommand output:\ntest",
        exitCode: 7,
      });
      expect(completed.read.detail).toEqual({
        type: "read",
        filePath: "/repo/probe.txt",
        offset: 2,
        limit: 1,
      });
      expect(completed.write.detail).toEqual({
        type: "write",
        filePath: "/repo/probe.txt",
        content: "alpha\nbeta\ngamma\n",
      });
      expect(completed.edit.detail).toEqual({
        type: "edit",
        filePath: "/repo/probe.txt",
        oldString: "alpha\nbeta\ngamma\n",
        newString: "alpha\ndelta\ngamma\n",
      });
      expect(completed.web.detail).toEqual({
        type: "search",
        toolName: "web_search",
        query: "IANA example domains",
      });
      expect(completed.paseo).toMatchObject({
        name: "paseo.send_agent_prompt",
        detail: { type: "unknown", input: { agentId: "agent-1", prompt: "Hello" }, output: null },
      });
      expect(completed.paseo.detail).not.toHaveProperty("input.toolSummary");
      expect(completed.mcp).toMatchObject({
        name: "local_tools.echo_message",
        detail: { type: "unknown", input: { message: "hello" }, output: null },
      });
      expect(completed.mcp.detail).not.toHaveProperty("input.toolSummary");
      expect(completed.ambiguous).toMatchObject({
        name: "mcp_paseo_get_agent_status",
        detail: { type: "unknown", input: { agentId: "agent-1" }, output: null },
      });
      if (source === "live") {
        expect(calls()).toContainEqual(
          expect.objectContaining({
            id: "shell",
            status: "running",
            detail: { type: "shell", command: "printf test; exit 7" },
          }),
        );
      }
    } finally {
      await connection.close();
    }
  },
);

// agy 1.5.14 lists `thought_level` only for the selected model and omits it for Orchestrator.
it("offers each model its own thinking options and opens Orchestrator with its default", async () => {
  const { directory, launch } = await launchAgent(`
    const { createInterface } = require("node:readline");
    const levels = (...values) => values.map((value) => ({ value, name: value }));
    const thinking = {
      "gemini-4-neon": { currentValue: "high", options: levels("low", "medium", "high", "xhigh") },
      "gemini-4-carbon": { currentValue: "high", options: levels("low", "medium", "high") },
      "claude-opus-5-5": { currentValue: "medium", options: levels("low", "medium", "high") },
    };
    let model = "gemini-4-neon";
    const configOptions = () => [
      { id: "model", name: "Model", category: "model", type: "select", currentValue: model, options: [
        { value: "gemini-4-neon", name: "Gemini 4 Neon" },
        { value: "gemini-4-carbon", name: "Gemini 4 Carbon" },
        { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
        { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
      ] },
      ...(thinking[model] ? [{ id: "thought_level", name: "Thinking", category: "thought_level", type: "select", ...thinking[model] }] : []),
      { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default",
        options: [{ value: "default", name: "Default" }, { value: "plan", name: "Plan" }] },
    ];
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
    createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method, params } = JSON.parse(line);
      if (method === "initialize") send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
      if (method === "session/new") {
        model = "gemini-4-neon";
        send({ id, result: { sessionId: "native", configOptions: configOptions() } });
      }
      if (method === "session/set_config_option") {
        if (params.configId === "thought_level" && !thinking[model]) {
          send({ id, error: { code: -32602, message: "unknown config option" } });
          return;
        }
        if (params.configId === "model") model = params.value;
        else if (params.configId === "thought_level") thinking[model].currentValue = params.value;
        send({ id, result: { configOptions: configOptions() } });
      }
      if (method === "session/close") send({ id, result: {} });
    });
  `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: ["session.configure"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({ type: "catalog", requestId: "catalog", cwd: directory });
    await expect
      .poll(() =>
        events.find((event) => event.type === "catalog" || event.type === "request.failed"),
      )
      .toMatchObject({ type: "catalog" });
    const catalog = events.find((event) => event.type === "catalog");
    if (catalog?.type !== "catalog") throw new Error("Expected a catalog");
    expect(catalog.catalog.defaultMode).toBe("full-access");
    const thinkingByModel = Object.fromEntries(
      catalog.catalog.models.map((model) => [
        model.id,
        {
          options: model.thinkingOptions?.map((option) => option.id),
          default: model.defaultThinkingOptionId,
        },
      ]),
    );
    expect(thinkingByModel).toEqual({
      "gemini-4-neon": { options: ["low", "medium", "high", "xhigh"], default: "high" },
      "gemini-4-carbon": { options: ["low", "medium", "high"], default: "high" },
      "gemini-pro-orchestrator-neon": { options: [], default: undefined },
      "claude-opus-5-5": { options: ["low", "medium", "high"], default: "medium" },
    });

    await connection.send({
      type: "session.open",
      requestId: "open",
      sessionId: "orchestrator",
      history: "skip",
      config: {
        cwd: directory,
        model: "gemini-pro-orchestrator-neon",
        mode: "full-access",
        thinkingOption: thinkingByModel["gemini-pro-orchestrator-neon"]!.default,
        env: {},
        mcpServers: {},
        settings: {},
        persist: true,
      },
    });
    await expect
      .poll(
        () =>
          events.find(
            (event) =>
              (event.type === "session.ready" && event.sessionId === "orchestrator") ||
              (event.type === "request.failed" && event.requestId === "open"),
          ),
        { timeout: 3_000 },
      )
      .toMatchObject({ type: "session.ready" });
  } finally {
    await connection.close();
  }
});

describe("installation", () => {
  const signal = new AbortController().signal;

  it("reports the version agy prints and links its install docs", async () => {
    // A real `agy acp --version` starts the ACP server, so the fake refuses it.
    const { launch } = await launchAgent(`
      const args = process.argv.slice(2);
      if (args.includes("acp")) process.exit(1);
      if (args[0] === "--version") console.log("Antigravity CLI 1.6.2");
    `);
    const installation = createAntigravityProvider().installation!;
    expect(installation.installUrl).toBe("https://antigravity.google/docs/getting-started?tab=cli");
    expect(installation.update).toBeUndefined();
    await expect(
      installation.inspect!({ launch: { ...launch, resolved: true }, signal }),
    ).resolves.toEqual({
      status: "installed",
      version: "1.6.2",
    });
  });

  it("is not installed when the executable does not resolve", async () => {
    const launch = { command: "agy", args: ["acp"], env: {}, resolved: false };
    await expect(
      createAntigravityProvider().installation!.inspect!({ launch, signal }),
    ).resolves.toEqual({ status: "not_installed" });
  });
});

it("completes the turn when a recurring schedule stays in progress after end_turn", async () => {
  const { directory, launch } = await launchAgent(`
    const { createInterface } = require("node:readline");
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
    createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method } = JSON.parse(line);
      const update = (update) => send({ method: "session/update", params: { sessionId: "agy-session", update } });
      switch (method) {
        case "initialize":
          send({ id, result: { protocolVersion: 1 } });
          break;
        case "session/new":
          send({ id, result: { sessionId: "agy-session", modes: {
            currentModeId: "default", availableModes: [{ id: "default", name: "Default" }],
          } } });
          update({ sessionUpdate: "available_commands_update", availableCommands: [] });
          break;
        case "session/prompt": {
          const args = { CronExpression: "*/15 * * * *", Prompt: "ping" };
          update({ sessionUpdate: "usage_update", used: 12725, size: 1048576 });
          update({
            sessionUpdate: "tool_call", toolCallId: "cron", name: "schedule",
            args, status: "in_progress", kind: "other", title: "Run schedule", rawInput: args,
          });
          update({ sessionUpdate: "usage_update", used: 12915, size: 1048576 });
          send({ id, result: { stopReason: "end_turn" } });
          break;
        }
        case "session/close":
          send({ id, result: {} });
          break;
      }
    });
  `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "open",
      sessionId: "test",
      history: "skip",
      config: { cwd: directory, env: {}, mcpServers: {}, settings: {}, persist: false },
    });
    await expect
      .poll(() => events)
      .toContainEqual(expect.objectContaining({ type: "session.ready", sessionId: "test" }));
    await connection.send({
      type: "session.prompt",
      sessionId: "test",
      prompt: {
        clientMessageId: "schedule-turn",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "Schedule a recurring ping" }] },
      },
    });
    await expect
      .poll(() => events)
      .toContainEqual(
        expect.objectContaining({
          type: "timeline.item",
          item: expect.objectContaining({ type: "tool_call", id: "cron", status: "running" }),
        }),
      );
    await expect
      .poll(() => events)
      .toContainEqual({
        type: "session.turn",
        sessionId: "test",
        turnId: "acp:schedule-turn",
        state: "completed",
      });
  } finally {
    await connection.close();
  }
});

it("keeps a turn open for backgrounded run_command calls but not IsDaemon commands", async () => {
  const { directory, launch } = await launchAgent(`
    const { createInterface } = require("node:readline");
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
    let turn = 0;
    createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method, params } = JSON.parse(line);
      switch (method) {
        case "initialize":
          send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
          break;
        case "session/new":
          send({ id, result: { sessionId: "agy-session", configOptions: [
            { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default",
              options: [{ value: "default", name: "Default" }] },
          ] } });
          break;
        case "session/prompt":
          turn += 1;
          if (turn === 1) {
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call", toolCallId: "daemon-1", name: "run_command",
              title: "Dev server", status: "in_progress", rawInput: { CommandLine: "npm run dev", IsDaemon: true },
            } } });
            send({ id, result: { stopReason: "end_turn" } });
          } else {
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call", toolCallId: "bg-1", name: "run_command",
              title: "Background build", status: "in_progress", rawInput: { CommandLine: "sleep 1" },
            } } });
            send({ id, result: { stopReason: "end_turn" } });
            setTimeout(() => {
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "tool_call_update", toolCallId: "bg-1", status: "completed",
              } } });
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Build finished." },
              } } });
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "usage_update", used: 50, size: 1000,
              } } });
            }, 80);
          }
          break;
        case "session/close":
          send({ id, result: {} });
          break;
      }
    });
  `);
  const provider = createAntigravityProvider();
  const connection = await provider.connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "open-1",
      sessionId: "agy-test",
      history: "skip",
      config: {
        cwd: directory,
        env: {},
        mcpServers: {},
        settings: {},
        persist: false,
      },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.ready"), { timeout: 3_000 })
      .toBeDefined();

    // Turn 1: IsDaemon: true completes immediately on end_turn.
    await connection.send({
      type: "session.prompt",
      sessionId: "agy-test",
      prompt: {
        clientMessageId: "daemon-turn",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "start dev server" }] },
      },
    });
    await expect
      .poll(
        () =>
          events.find(
            (event) =>
              event.type === "session.turn" &&
              event.turnId === "acp:daemon-turn" &&
              event.state === "completed",
          ),
        { timeout: 3_000 },
      )
      .toBeDefined();

    // Turn 2: non-daemon background command keeps turn open until completion + reply + usage_update.
    await connection.send({
      type: "session.prompt",
      sessionId: "agy-test",
      prompt: {
        clientMessageId: "bg-turn",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "run build" }] },
      },
    });
    await expect
      .poll(
        () =>
          events.find(
            (event) =>
              event.type === "timeline.item" &&
              event.item.type === "tool_call" &&
              event.item.id === "bg-1" &&
              event.item.status === "running",
          ),
        { timeout: 3_000 },
      )
      .toBeDefined();
    expect(
      events.some(
        (event) =>
          event.type === "session.turn" &&
          event.turnId === "acp:bg-turn" &&
          event.state === "completed",
      ),
    ).toBe(false);
    await expect
      .poll(
        () =>
          events.find(
            (event) =>
              event.type === "session.turn" &&
              event.turnId === "acp:bg-turn" &&
              event.state === "completed",
          ),
        { timeout: 3_000 },
      )
      .toBeDefined();
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "timeline.item",
        item: expect.objectContaining({ type: "assistant_message", text: "Build finished." }),
      }),
    );
  } finally {
    await connection.close();
  }
});

it("runs a wrapped session as [...wrap, agy, acp] with the session env", async () => {
  const { directory, launch: fixture } = await launchAgent(`
    const { createInterface } = require("node:readline");
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
    createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method } = JSON.parse(line);
      if (method === "initialize") send({ id, result: { protocolVersion: 1 } });
      if (method === "session/new") {
        send({ id, result: { sessionId: "native", configOptions: [{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default", options: [{ value: "default", name: "Default" }] }] } });
        send({ method: "session/update", params: { sessionId: "native", update: { sessionUpdate: "available_commands_update", availableCommands: [] } } });
      }
    });
  `);
  // Records what it was started with, then runs the rest: the provider's own launch.
  const launcher = path.join(directory, "launcher.cjs");
  const record = path.join(directory, "launch.json");
  await writeFile(
    launcher,
    `const { writeFileSync } = require("node:fs");
const { spawn } = require("node:child_process");
const [log, command, ...args] = process.argv.slice(2);
writeFileSync(log, JSON.stringify({ argv: process.argv.slice(2), hook: process.env.HOOK_ENV ?? null }));
const child = spawn(command, args, { stdio: "inherit" });
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("exit", (code) => process.exit(code ?? 1));
`,
  );
  const provider = createAntigravityProvider();
  expect(provider.launchWrap).toBe(true);
  // The daemon resolves the registration's executable and passes its arguments as declared;
  // Node running the fake agent stands in for the resolved `agy`.
  const [executable, ...declaredArgs] = provider.command!;
  expect(executable).toBe("agy");
  const agentScript = fixture.args[0]!;
  const launch = { ...fixture, args: [agentScript, ...declaredArgs] };
  const connection = await provider.connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message", "session.launch_wrap"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "new",
      sessionId: "test",
      history: "skip",
      config: {
        cwd: directory,
        env: { HOOK_ENV: "final" },
        mcpServers: {},
        settings: {},
        persist: false,
        wrap: [process.execPath, launcher, record],
      },
    });
    await expect
      .poll(() =>
        events.find((event) => event.type === "session.ready" || event.type === "request.failed"),
      )
      .toMatchObject({ type: "session.ready" });
    const launched = JSON.parse(await readFile(record, "utf8"));
    expect(launched).toEqual({
      argv: [record, process.execPath, agentScript, "acp"],
      hook: "final",
    });
  } finally {
    await connection.close();
  }
});

it("advertises form elicitation and bridges Antigravity ask_question into a question card even in default Full access mode", async () => {
  const { directory, launch } = await launchAgent(`
    const { createInterface } = require("node:readline");
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
    let clientCapabilities = null;
    let promptId = null;
    createInterface({ input: process.stdin }).on("line", (line) => {
      const message = JSON.parse(line);
      if (message.method === "initialize") {
        clientCapabilities = message.params.clientCapabilities;
        send({ id: message.id, result: { protocolVersion: 1 } });
        return;
      }
      if (message.method === "session/new") {
        send({
          id: message.id,
          result: {
            sessionId: "agy-q",
            modes: {
              currentModeId: "default",
              availableModes: [{ id: "default", name: "Default" }],
            },
          },
        });
        send({
          method: "session/update",
          params: {
            sessionId: "agy-q",
            update: { sessionUpdate: "available_commands_update", availableCommands: [] },
          },
        });
        return;
      }
      if (message.method === "session/prompt") {
        promptId = message.id;
        if (!clientCapabilities?.elicitation?.form) {
          send({
            method: "session/update",
            params: {
              sessionId: "agy-q",
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "- [1] Red\\n- [2] Blue" },
              },
            },
          });
          send({ id: message.id, result: { stopReason: "end_turn" } });
          return;
        }
        send({
          method: "session/update",
          params: {
            sessionId: "agy-q",
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "ask-1",
              name: "ask_question",
              title: "Run ask_question",
              kind: "other",
              status: "in_progress",
              rawInput: {
                questions: [
                  { question: "Pick a color:", options: ["Red", "Blue"], is_multi_select: false },
                ],
              },
            },
          },
        });
        send({
          id: "elicit-1",
          method: "elicitation/create",
          params: {
            sessionId: "agy-q",
            toolCallId: "ask-1",
            mode: "form",
            message: "The agent has a question.",
            requestedSchema: {
              type: "object",
              properties: {
                q1: {
                  type: "string",
                  title: "Pick a color:",
                  oneOf: [
                    { const: "1", title: "Red" },
                    { const: "2", title: "Blue" },
                  ],
                },
                q1_other: {
                  type: "string",
                  title: "Other",
                  description: "Optional free-form answer to: Pick a color:",
                },
              },
            },
          },
        });
        return;
      }
      if (message.id === "elicit-1") {
        send({
          method: "session/update",
          params: {
            sessionId: "agy-q",
            update: {
              sessionUpdate: "tool_call_update",
              toolCallId: "ask-1",
              status: "completed",
            },
          },
        });
        send({
          method: "session/update",
          params: {
            sessionId: "agy-q",
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "Answer: " + JSON.stringify(message.result) },
            },
          },
        });
        send({ id: promptId, result: { stopReason: "end_turn" } });
        return;
      }
      if (message.method === "session/close") send({ id: message.id, result: {} });
    });
  `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message", "permission", "session.configure"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "open",
      sessionId: "test",
      history: "skip",
      config: { cwd: directory, env: {}, mcpServers: {}, settings: {}, persist: false },
    });
    await expect.poll(() => events.find((event) => event.type === "session.ready")).toBeDefined();
    await connection.send({
      type: "session.prompt",
      sessionId: "test",
      prompt: {
        clientMessageId: "ask-turn",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "Ask me a color" }] },
      },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.permission"))
      .toMatchObject({
        type: "session.permission",
        request: {
          name: "ask_question",
          kind: "question",
          input: {
            questions: [
              expect.objectContaining({
                header: "Question",
                question: "Pick a color:",
                options: [{ label: "Red" }, { label: "Blue" }],
                allowOther: true,
                allowEmpty: false,
                placeholder: "Optional free-form answer to: Pick a color:",
              }),
            ],
          },
        },
      });
    const permission = events.find((event) => event.type === "session.permission");
    if (permission?.type !== "session.permission") throw new Error("Expected permission");
    await connection.send({
      type: "session.permission",
      sessionId: "test",
      permissionId: permission.request.id,
      response: { behavior: "allow", updatedInput: { answers: { Question: "Blue" } } },
    });
    await expect
      .poll(() =>
        events.find(
          (event) =>
            event.type === "session.permission_resolved" &&
            event.permissionId === permission.request.id,
        ),
      )
      .toBeDefined();
    await expect
      .poll(() =>
        events.find(
          (event) =>
            event.type === "timeline.item" &&
            event.item.type === "assistant_message" &&
            event.item.text.includes('"q1":"2"'),
        ),
      )
      .toBeDefined();
    await expect
      .poll(() =>
        events.find((event) => event.type === "session.turn" && event.state === "completed"),
      )
      .toBeDefined();
  } finally {
    await connection.close();
  }
});

it("completes the turn immediately when ask_question waits for the user's reply", async () => {
  const { directory, launch } = await launchAgent(`
    const { createInterface } = require("node:readline");
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
    let turn = 0;
    createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method, params } = JSON.parse(line);
      switch (method) {
        case "initialize":
          send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
          break;
        case "session/new":
          send({ id, result: { sessionId: "agy-session", configOptions: [
            { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default",
              options: [{ value: "default", name: "Default" }] },
          ] } });
          break;
        case "session/prompt":
          turn += 1;
          if (turn === 1) {
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call", toolCallId: "ask-1", name: "ask_question",
              title: "Run ask_question", kind: "other", status: "in_progress",
              rawInput: { questions: [{ question: "Which style?", options: ["A", "B"] }] },
            } } });
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Which style?\\n- [1] A\\n- [2] B" },
            } } });
            send({ id, result: { stopReason: "end_turn" } });
          } else {
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call_update", toolCallId: "ask-1", status: "completed",
              rawOutput: { output: "A1: 1" },
            } } });
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Applied style A." },
            } } });
            send({ id, result: { stopReason: "end_turn" } });
          }
          break;
        case "session/close":
          send({ id, result: {} });
          break;
      }
    });
  `);
  const provider = createAntigravityProvider();
  const connection = await provider.connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "open-1",
      sessionId: "agy-ask-test",
      history: "skip",
      config: {
        cwd: directory,
        env: {},
        mcpServers: {},
        settings: {},
        persist: false,
      },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.ready"), { timeout: 3_000 })
      .toBeDefined();

    await connection.send({
      type: "session.prompt",
      sessionId: "agy-ask-test",
      prompt: {
        clientMessageId: "ask-turn",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "update the icon" }] },
      },
    });
    await expect
      .poll(
        () =>
          events.find(
            (event) =>
              event.type === "session.turn" &&
              event.turnId === "acp:ask-turn" &&
              event.state === "completed",
          ),
        { timeout: 3_000 },
      )
      .toBeDefined();

    // Answering the question starts a normal follow-up turn and completes immediately on end_turn.
    await connection.send({
      type: "session.prompt",
      sessionId: "agy-ask-test",
      prompt: {
        clientMessageId: "answer-turn",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "1" }] },
      },
    });
    await expect
      .poll(
        () =>
          events.find(
            (event) =>
              event.type === "session.turn" &&
              event.turnId === "acp:answer-turn" &&
              event.state === "completed",
          ),
        { timeout: 3_000 },
      )
      .toBeDefined();
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "timeline.item",
        item: expect.objectContaining({ type: "assistant_message", text: "Applied style A." }),
      }),
    );
  } finally {
    await connection.close();
  }
});

it("turns ask_question into a structured question permission, suppresses fallback text, and submits answers", async () => {
  const { directory, launch } = await launchAgent(`
      const { appendFileSync } = require("node:fs");
      const { createInterface } = require("node:readline");
      const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
      let turn = 0;
      createInterface({ input: process.stdin }).on("line", (line) => {
        const msg = JSON.parse(line);
        appendFileSync(process.env.CAPTURE, line + "\\n");
        const { id, method, params } = msg;
        switch (method) {
          case "initialize":
            send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
            break;
          case "session/new":
            send({ id, result: { sessionId: "agy-session", configOptions: [
              { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default",
                options: [{ value: "default", name: "Default" }] },
            ] } });
            break;
          case "session/prompt":
            turn += 1;
            if (turn === 1) {
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Before I build this, let's lock in a few choices:" },
              } } });
              const questions = [
                { question: "Favorite fruit?", options: ["(Recommended) Apple", "Banana"], is_multi_select: false },
                { question: "Favorite colors?", options: ["Red", "Blue"], is_multi_select: true },
              ];
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "tool_call", toolCallId: "ask-1", name: "ask_question",
                title: "Run ask_question", kind: "other", status: "in_progress",
                rawInput: { questions },
              } } });
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "tool_call_update", toolCallId: "ask-1", name: "ask_question",
                title: "Run ask_question", kind: "other", status: "pending",
                rawInput: { questions },
              } } });
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "agent_message_chunk",
                content: {
                  type: "text",
                  text: "\\nFavorite fruit?\\n- [1] (Recommended) Apple\\n- [2] Banana\\n\\nFavorite colors?\\n- [1] Red\\n- [2] Blue\\n",
                },
              } } });
              send({ id, result: { stopReason: "end_turn" } });
            } else {
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "tool_call_update", toolCallId: "ask-1", name: "ask_question",
                title: "Run ask_question", kind: "other", status: "in_progress",
              } } });
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "tool_call_update", toolCallId: "ask-1", name: "ask_question",
                title: "Run ask_question", kind: "other", status: "completed",
              } } });
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Recorded your selections." },
              } } });
              send({ id, result: { stopReason: "end_turn" } });
            }
            break;
          case "session/close":
            send({ id, result: {} });
            break;
        }
      });
    `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message", "permission"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "open-1",
      sessionId: "agy-q-1",
      history: "skip",
      config: { cwd: directory, env: {}, mcpServers: {}, settings: {}, persist: false },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.ready"), { timeout: 3_000 })
      .toBeDefined();

    await connection.send({
      type: "session.prompt",
      sessionId: "agy-q-1",
      prompt: {
        clientMessageId: "prompt-1",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "build it" }] },
      },
    });
    await expect
      .poll(
        () =>
          events.find(
            (event) =>
              event.type === "session.turn" &&
              event.turnId === "acp:prompt-1" &&
              event.state === "completed",
          ),
        { timeout: 3_000 },
      )
      .toBeDefined();

    const permission = events.find((event) => event.type === "session.permission");
    expect(permission).toEqual({
      type: "session.permission",
      sessionId: "agy-q-1",
      request: {
        id: "ask_question:ask-1",
        name: "ask_question",
        kind: "question",
        title: "Question",
        input: {
          questions: [
            {
              id: "0",
              header: "Question 1",
              question: "Favorite fruit?",
              options: [{ label: "(Recommended) Apple" }, { label: "Banana" }],
              multiSelect: false,
              allowOther: true,
            },
            {
              id: "1",
              header: "Question 2",
              question: "Favorite colors?",
              options: [{ label: "Red" }, { label: "Blue" }],
              multiSelect: true,
              allowOther: true,
            },
          ],
        },
      },
    });

    const assistantTexts = events
      .filter(
        (event): event is Extract<ProviderEvent, { type: "timeline.item" }> =>
          event.type === "timeline.item" && event.item.type === "assistant_message",
      )
      .map((event) => (event.item.type === "assistant_message" ? event.item.text : ""));
    expect(assistantTexts).toEqual(["Before I build this, let's lock in a few choices:"]);

    // Missing answer rejects and keeps the permission open for retry.
    await expect(
      connection.send({
        type: "session.permission",
        sessionId: "agy-q-1",
        permissionId: "ask_question:ask-1",
        response: {
          behavior: "allow",
          updatedInput: { answers: { "Question 1": "(Recommended) Apple" } },
        },
      }),
    ).rejects.toThrow("Answer Question 2");

    await connection.send({
      type: "session.permission",
      sessionId: "agy-q-1",
      permissionId: "ask_question:ask-1",
      response: {
        behavior: "allow",
        updatedInput: {
          answers: {
            "Question 1": "(Recommended) Apple",
            "Question 2": "Red, Blue",
          },
        },
      },
    });

    await expect
      .poll(
        () =>
          events.find(
            (event) =>
              event.type === "timeline.item" &&
              event.item.type === "assistant_message" &&
              event.item.text === "Recorded your selections.",
          ),
        { timeout: 3_000 },
      )
      .toBeDefined();

    // Wait for the follow-up autonomous turn to complete.
    await expect
      .poll(
        () =>
          events.filter((event) => event.type === "session.turn" && event.state === "completed")
            .length,
        { timeout: 3_000 },
      )
      .toBe(2);

    // Permission was emitted once and resolved once.
    expect(events.filter((event) => event.type === "session.permission")).toHaveLength(1);
    expect(events).toContainEqual({
      type: "session.permission_resolved",
      sessionId: "agy-q-1",
      permissionId: "ask_question:ask-1",
    });

    // Synthetic answer prompt does not create a duplicate user message bubble or prompt_result.
    const userMessages = events.filter(
      (event) => event.type === "timeline.item" && event.item.type === "user_message",
    );
    expect(userMessages).toHaveLength(1);
    expect(events.filter((event) => event.type === "session.prompt_result")).toHaveLength(1);

    // Tool call detail includes the submitted answers.
    const toolUpdates = events.filter(
      (event): event is Extract<ProviderEvent, { type: "timeline.item" }> =>
        event.type === "timeline.item" &&
        event.item.type === "tool_call" &&
        event.item.callId === "ask-1",
    );
    expect(toolUpdates.at(-1)?.item).toMatchObject({
      type: "tool_call",
      callId: "ask-1",
      status: "completed",
      detail: {
        type: "plain_text",
        icon: "brain",
        text: "Favorite fruit?\n(Recommended) Apple\n\nFavorite colors?\nRed, Blue",
      },
    });

    const requests = (await readFile(launch.env.CAPTURE, "utf8"))
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as { method?: string; params?: { prompt?: Array<{ text?: string }> } },
      );
    const prompts = requests.filter((request) => request.method === "session/prompt");
    expect(prompts).toHaveLength(2);
    expect(prompts[1]?.params?.prompt).toEqual([
      {
        type: "text",
        text: "1. Favorite fruit?\n(Recommended) Apple\n\n2. Favorite colors?\nRed, Blue",
      },
    ]);
  } finally {
    await connection.close();
  }
});

it("cancels the pending ask_question in agy when dismissed via the question card", async () => {
  const { directory, launch } = await launchAgent(`
      const { appendFileSync } = require("node:fs");
      const { createInterface } = require("node:readline");
      const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
      createInterface({ input: process.stdin }).on("line", (line) => {
        const msg = JSON.parse(line);
        appendFileSync(process.env.CAPTURE, line + "\\n");
        const { id, method, params } = msg;
        switch (method) {
          case "initialize":
            send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
            break;
          case "session/new":
            send({ id, result: { sessionId: "agy-session", configOptions: [
              { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default",
                options: [{ value: "default", name: "Default" }] },
            ] } });
            break;
          case "session/prompt":
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call", toolCallId: "ask-dismiss-1", name: "ask_question",
              title: "Run ask_question", kind: "other", status: "in_progress",
              rawInput: { questions: [{ question: "Proceed?", options: ["Yes", "No"] }] },
            } } });
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call_update", toolCallId: "ask-dismiss-1", name: "ask_question",
              title: "Run ask_question", kind: "other", status: "pending",
            } } });
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "\\nProceed?\\n- [1] Yes\\n- [2] No\\n" },
            } } });
            send({ id, result: { stopReason: "end_turn" } });
            break;
          case "session/cancel":
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call_update", toolCallId: "ask-dismiss-1", name: "ask_question",
              title: "Run ask_question", kind: "other", status: "in_progress",
            } } });
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call_update", toolCallId: "ask-dismiss-1", name: "ask_question",
              title: "Run ask_question", kind: "other", status: "failed",
            } } });
            break;
          case "session/close":
            send({ id, result: {} });
            break;
        }
      });
    `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message", "permission"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "open-1",
      sessionId: "agy-q-dismiss",
      history: "skip",
      config: { cwd: directory, env: {}, mcpServers: {}, settings: {}, persist: false },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.ready"), { timeout: 3_000 })
      .toBeDefined();

    await connection.send({
      type: "session.prompt",
      sessionId: "agy-q-dismiss",
      prompt: {
        clientMessageId: "prompt-1",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "ask me" }] },
      },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.permission"), { timeout: 3_000 })
      .toBeDefined();

    await connection.send({
      type: "session.permission",
      sessionId: "agy-q-dismiss",
      permissionId: "ask_question:ask-dismiss-1",
      response: { behavior: "deny", message: "Dismissed by user" },
    });

    await expect
      .poll(
        async () => {
          const raw = await readFile(launch.env.CAPTURE, "utf8");
          return raw.includes('"session/cancel"');
        },
        { timeout: 3_000 },
      )
      .toBe(true);

    // Give agy's post-cancel tool_call_updates a tick to arrive and confirm no re-open occurs.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(events.filter((event) => event.type === "session.permission")).toHaveLength(1);
    expect(events).toContainEqual({
      type: "session.permission_resolved",
      sessionId: "agy-q-dismiss",
      permissionId: "ask_question:ask-dismiss-1",
    });
    expect(events.filter((event) => event.type === "request.completed")).toHaveLength(0);
  } finally {
    await connection.close();
  }
});

it("resolves pending ask_question when the user replies with text or cancels it before an image prompt", async () => {
  const { directory, launch } = await launchAgent(`
      const { appendFileSync } = require("node:fs");
      const { createInterface } = require("node:readline");
      const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
      let turn = 0;
      createInterface({ input: process.stdin }).on("line", (line) => {
        const msg = JSON.parse(line);
        appendFileSync(process.env.CAPTURE, line + "\\n");
        const { id, method, params } = msg;
        switch (method) {
          case "initialize":
            send({ id, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } } } });
            break;
          case "session/new":
            send({ id, result: { sessionId: "agy-session", configOptions: [
              { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default",
                options: [{ value: "default", name: "Default" }] },
            ] } });
            break;
          case "session/prompt":
            turn += 1;
            if (turn === 1) {
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "tool_call", toolCallId: "ask-img-1", name: "ask_question",
                title: "Run ask_question", kind: "other", status: "in_progress",
                rawInput: { questions: [{ question: "Which one?", options: ["A", "B"] }] },
              } } });
              send({ id, result: { stopReason: "end_turn" } });
            } else {
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Saw your screenshot." },
              } } });
              send({ id, result: { stopReason: "end_turn" } });
            }
            break;
          case "session/close":
            send({ id, result: {} });
            break;
        }
      });
    `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message", "prompt.image", "permission"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "open-1",
      sessionId: "agy-q-img",
      history: "skip",
      config: { cwd: directory, env: {}, mcpServers: {}, settings: {}, persist: false },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.ready"), { timeout: 3_000 })
      .toBeDefined();

    await connection.send({
      type: "session.prompt",
      sessionId: "agy-q-img",
      prompt: {
        clientMessageId: "prompt-1",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "ask me" }] },
      },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.permission"), { timeout: 3_000 })
      .toBeDefined();

    await connection.send({
      type: "session.prompt",
      sessionId: "agy-q-img",
      prompt: {
        clientMessageId: "prompt-2",
        delivery: "auto",
        input: {
          type: "message",
          content: [
            { type: "image", data: "AAAA", mimeType: "image/png" },
            { type: "text", text: "look at this instead" },
          ],
        },
      },
    });
    await expect
      .poll(
        () =>
          events.find(
            (event) =>
              event.type === "session.turn" &&
              event.turnId === "acp:prompt-2" &&
              event.state === "completed",
          ),
        { timeout: 3_000 },
      )
      .toBeDefined();

    expect(events).toContainEqual({
      type: "session.permission_resolved",
      sessionId: "agy-q-img",
      permissionId: "ask_question:ask-img-1",
    });

    const methods = (await readFile(launch.env.CAPTURE, "utf8"))
      .trim()
      .split("\n")
      .map((line) => (JSON.parse(line) as { method?: string }).method)
      .filter((method): method is string => Boolean(method));
    const cancelIndex = methods.indexOf("session/cancel");
    const secondPromptIndex = methods.lastIndexOf("session/prompt");
    expect(cancelIndex).toBeGreaterThan(-1);
    expect(cancelIndex).toBeLessThan(secondPromptIndex);
  } finally {
    await connection.close();
  }
});

it("restores an unanswered ask_question during session/load replay without reopening completed ones", async () => {
  const { directory, launch } = await launchAgent(`
      const { createInterface } = require("node:readline");
      const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
      createInterface({ input: process.stdin }).on("line", (line) => {
        const { id, method, params } = JSON.parse(line);
        switch (method) {
          case "initialize":
            send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
            break;
          case "session/load":
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call", toolCallId: "ask-done", name: "ask_question",
              title: "Run ask_question", kind: "other", status: "completed",
              rawInput: { questions: [{ question: "Already answered?", options: ["Yes", "No"] }] },
            } } });
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "tool_call", toolCallId: "ask-pending", name: "ask_question",
              title: "Run ask_question", kind: "other", status: "pending",
              rawInput: { questions: [{ question: "Still waiting?", options: ["Alpha", "Beta"] }] },
            } } });
            send({ method: "session/update", params: { sessionId: params.sessionId, update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "\\nStill waiting?\\n- [1] Alpha\\n- [2] Beta\\n" },
            } } });
            send({ id, result: { configOptions: [
              { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default",
                options: [{ value: "default", name: "Default" }] },
            ] } });
            break;
          case "session/close":
            send({ id, result: {} });
            break;
        }
      });
    `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message", "session.persistence", "permission"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "load-1",
      sessionId: "agy-q-replay",
      history: "replay",
      persistence: { version: 1, data: { sessionId: "native-1" } },
      config: { cwd: directory, env: {}, mcpServers: {}, settings: {}, persist: true },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.ready"), { timeout: 3_000 })
      .toBeDefined();

    const permissions = events.filter((event) => event.type === "session.permission");
    expect(permissions).toHaveLength(1);
    expect(permissions[0]).toMatchObject({
      type: "session.permission",
      sessionId: "agy-q-replay",
      request: {
        id: "ask_question:ask-pending",
        kind: "question",
        name: "ask_question",
      },
    });
    expect(
      events.some(
        (event) => event.type === "timeline.item" && event.item.type === "assistant_message",
      ),
    ).toBe(false);
  } finally {
    await connection.close();
  }
});

it("resolves pending ask_question without cancelling when the user replies in plain text", async () => {
  const { directory, launch } = await launchAgent(`
      const { appendFileSync } = require("node:fs");
      const { createInterface } = require("node:readline");
      const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
      let turn = 0;
      createInterface({ input: process.stdin }).on("line", (line) => {
        const msg = JSON.parse(line);
        appendFileSync(process.env.CAPTURE, line + "\\n");
        const { id, method, params } = msg;
        switch (method) {
          case "initialize":
            send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
            break;
          case "session/new":
            send({ id, result: { sessionId: "agy-session", configOptions: [
              { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default",
                options: [{ value: "default", name: "Default" }] },
            ] } });
            break;
          case "session/prompt":
            turn += 1;
            if (turn === 1) {
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "tool_call", toolCallId: "ask-text-1", name: "ask_question",
                title: "Run ask_question", kind: "other", status: "in_progress",
                rawInput: { questions: [{ question: "Which one?", options: ["A", "B"] }] },
              } } });
              send({ id, result: { stopReason: "end_turn" } });
            } else {
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "tool_call_update", toolCallId: "ask-text-1", name: "ask_question",
                title: "Run ask_question", kind: "other", status: "completed",
              } } });
              send({ method: "session/update", params: { sessionId: params.sessionId, update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Got your typed answer." },
              } } });
              send({ id, result: { stopReason: "end_turn" } });
            }
            break;
          case "session/close":
            send({ id, result: {} });
            break;
        }
      });
    `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message", "permission"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "open-1",
      sessionId: "agy-q-text",
      history: "skip",
      config: { cwd: directory, env: {}, mcpServers: {}, settings: {}, persist: false },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.ready"), { timeout: 3_000 })
      .toBeDefined();

    await connection.send({
      type: "session.prompt",
      sessionId: "agy-q-text",
      prompt: {
        clientMessageId: "prompt-1",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "ask me" }] },
      },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.permission"), { timeout: 3_000 })
      .toBeDefined();

    await connection.send({
      type: "session.prompt",
      sessionId: "agy-q-text",
      prompt: {
        clientMessageId: "prompt-2",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "Go with B" }] },
      },
    });
    await expect
      .poll(
        () =>
          events.find(
            (event) =>
              event.type === "session.turn" &&
              event.turnId === "acp:prompt-2" &&
              event.state === "completed",
          ),
        { timeout: 3_000 },
      )
      .toBeDefined();

    expect(events).toContainEqual({
      type: "session.permission_resolved",
      sessionId: "agy-q-text",
      permissionId: "ask_question:ask-text-1",
    });

    const raw = await readFile(launch.env.CAPTURE, "utf8");
    expect(raw).not.toContain('"session/cancel"');
  } finally {
    await connection.close();
  }
});

it.each(["live", "replay"] as const)(
  "maps Antigravity update_steps tool calls into canonical todo timeline items in %s timelines",
  async (source) => {
    const stepCalls = [
      {
        toolCallId: "steps-1",
        rawInput: {
          steps: [
            { title: "Inspect provider", status: "in_progress" },
            { title: "Add tests", status: "pending" },
          ],
        },
      },
      {
        toolCallId: "steps-2",
        rawInput: {
          steps: [
            { title: "Inspect provider", status: "done" },
            { title: "Add tests", status: "in_progress" },
          ],
        },
      },
    ];
    const { directory, launch } = await launchAgent(`
      const { createInterface } = require("node:readline");
      const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
      const calls = ${JSON.stringify(stepCalls)};
      const modes = { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }] };
      createInterface({ input: process.stdin }).on("line", (line) => {
        const { id, method, params } = JSON.parse(line);
        const update = (update) => send({ method: "session/update", params: { sessionId: params.sessionId ?? "agy-session", update } });
        switch (method) {
          case "initialize":
            send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
            break;
          case "session/new":
            send({ id, result: { sessionId: "agy-session", modes } });
            update({ sessionUpdate: "available_commands_update", availableCommands: [] });
            break;
          case "session/load":
          case "session/prompt":
            for (const call of calls) {
              if (method === "session/load") {
                update({
                  sessionUpdate: "tool_call",
                  toolCallId: call.toolCallId,
                  name: "update_steps",
                  title: "Run update_steps",
                  kind: "other",
                  status: "completed",
                  rawInput: call.rawInput,
                });
              } else {
                update({
                  sessionUpdate: "tool_call",
                  toolCallId: call.toolCallId,
                  name: "update_steps",
                  title: "Run update_steps",
                  kind: "other",
                  status: "in_progress",
                  rawInput: call.rawInput,
                });
                update({
                  sessionUpdate: "tool_call_update",
                  toolCallId: call.toolCallId,
                  status: "completed",
                  rawOutput: { ok: true },
                });
              }
            }
            send({ id, result: method === "session/load" ? { modes } : { stopReason: "end_turn" } });
            break;
          case "session/close":
            send({ id, result: {} });
            break;
        }
      });
    `);
    const connection = await createAntigravityProvider().connect({
      launch,
      versions: [1],
      capabilities: ["session.persistence", "prompt.message"],
    });
    const events: ProviderEvent[] = [];
    connection.onEvent((event) => events.push(event));
    try {
      await connection.send({
        type: "session.open",
        requestId: "open-steps",
        sessionId: "agy-steps",
        history: source === "replay" ? "replay" : "skip",
        persistence:
          source === "replay" ? { version: 1, data: { sessionId: "agy-session" } } : undefined,
        config: { cwd: directory, env: {}, mcpServers: {}, settings: {}, persist: false },
      });
      await expect
        .poll(() => events.find((event) => event.type === "session.ready"), { timeout: 3_000 })
        .toBeDefined();

      if (source === "live") {
        await connection.send({
          type: "session.prompt",
          sessionId: "agy-steps",
          prompt: {
            clientMessageId: "prompt-steps",
            delivery: "auto",
            input: { type: "message", content: [{ type: "text", text: "run steps" }] },
          },
        });
        await expect
          .poll(
            () =>
              events.find((event) => event.type === "session.turn" && event.state === "completed"),
            { timeout: 3_000 },
          )
          .toBeDefined();
      }

      const timelineItems = events.flatMap((event) =>
        event.type === "timeline.item" ? [event.item] : [],
      );
      expect(
        timelineItems.filter((item) => item.type === "tool_call" && item.name === "update_steps"),
      ).toEqual([]);
      expect(timelineItems.filter((item) => item.type === "todo")).toEqual([
        {
          type: "todo",
          id: "steps-1",
          items: [
            { id: "0", text: "Inspect provider", status: "in_progress", completed: false },
            { id: "1", text: "Add tests", status: "pending", completed: false },
          ],
        },
        {
          type: "todo",
          id: "steps-2",
          items: [
            { id: "0", text: "Inspect provider", status: "completed", completed: true },
            { id: "1", text: "Add tests", status: "in_progress", completed: false },
          ],
        },
      ]);
    } finally {
      await connection.close();
    }
  },
);

it("maps all update_steps statuses, handles delayed input, clears empty lists, and preserves failed calls", async () => {
  const { directory, launch } = await launchAgent(`
    const { createInterface } = require("node:readline");
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
    const modes = { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }] };
    createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method, params } = JSON.parse(line);
      const update = (update) => send({ method: "session/update", params: { sessionId: params.sessionId ?? "agy-session", update } });
      switch (method) {
        case "initialize":
          send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
          break;
        case "session/new":
          send({ id, result: { sessionId: "agy-session", modes } });
          update({ sessionUpdate: "available_commands_update", availableCommands: [] });
          break;
        case "session/prompt":
          // Running call whose steps arrive only in tool_call_update.
          update({
            sessionUpdate: "tool_call",
            toolCallId: "steps-delayed",
            name: "update_steps",
            title: "Run update_steps",
            kind: "other",
            status: "in_progress",
          });
          update({
            sessionUpdate: "tool_call_update",
            toolCallId: "steps-delayed",
            status: "completed",
            rawInput: {
              steps: [
                { title: "Done step", status: "done" },
                { title: "   ", status: "pending" },
                { title: "Skipped step", status: "skipped" },
                { title: "Active step", status: "in_progress" },
                { title: "Broken step", status: "failed" },
                { title: "Queued step", status: "pending" },
              ],
            },
          });
          // Empty checklist clears tasks.
          update({
            sessionUpdate: "tool_call",
            toolCallId: "steps-clear",
            name: "update_steps",
            title: "Run update_steps",
            kind: "other",
            status: "completed",
            rawInput: { steps: [] },
          });
          // Malformed failed call stays visible as a failed tool call.
          update({
            sessionUpdate: "tool_call",
            toolCallId: "steps-invalid",
            name: "update_steps",
            title: "Run update_steps",
            kind: "other",
            status: "failed",
            rawInput: {},
            rawOutput: { message: "steps is required" },
          });
          send({ id, result: { stopReason: "end_turn" } });
          break;
        case "session/close":
          send({ id, result: {} });
          break;
      }
    });
  `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "open-edge",
      sessionId: "agy-steps-edge",
      history: "skip",
      config: { cwd: directory, env: {}, mcpServers: {}, settings: {}, persist: false },
    });
    await expect
      .poll(() => events.find((event) => event.type === "session.ready"), { timeout: 3_000 })
      .toBeDefined();

    await connection.send({
      type: "session.prompt",
      sessionId: "agy-steps-edge",
      prompt: {
        clientMessageId: "prompt-edge",
        delivery: "auto",
        input: { type: "message", content: [{ type: "text", text: "edge cases" }] },
      },
    });
    await expect
      .poll(
        () => events.find((event) => event.type === "session.turn" && event.state === "completed"),
        { timeout: 3_000 },
      )
      .toBeDefined();

    const timelineItems = events.flatMap((event) =>
      event.type === "timeline.item" ? [event.item] : [],
    );
    expect(timelineItems.filter((item) => item.type === "todo")).toEqual([
      {
        type: "todo",
        id: "steps-delayed",
        items: [
          { id: "0", text: "Done step", status: "completed", completed: true },
          { id: "1", text: "Skipped step (skipped)", status: "completed", completed: true },
          { id: "2", text: "Active step", status: "in_progress", completed: false },
          { id: "3", text: "Broken step (failed)", status: "pending", completed: false },
          { id: "4", text: "Queued step", status: "pending", completed: false },
        ],
      },
      {
        type: "todo",
        id: "steps-clear",
        items: [],
      },
    ]);
    expect(
      timelineItems.filter((item) => item.type === "tool_call" && item.name === "update_steps"),
    ).toEqual([
      expect.objectContaining({
        type: "tool_call",
        callId: "steps-invalid",
        name: "update_steps",
        status: "failed",
      }),
    ]);
  } finally {
    await connection.close();
  }
});

it("resumes a persisted session when session/load omits config options", async () => {
  const { directory, launch } = await launchAgent(`
    const readline = require("node:readline");
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
    readline.createInterface({ input: process.stdin }).on("line", (line) => {
      if (!line.trim()) return;
      const { id, method, params } = JSON.parse(line);
      switch (method) {
        case "initialize":
          send({
            id,
            result: {
              protocolVersion: params.protocolVersion,
              agentCapabilities: { loadSession: true },
            },
          });
          break;
        case "session/load":
          send({
            method: "session/update",
            params: {
              sessionId: params.sessionId,
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Offline history reply" },
              },
            },
          });
          send({ id, result: {} });
          break;
        case "session/close":
          send({ id, result: {} });
          break;
      }
    });
  `);
  const connection = await createAntigravityProvider().connect({
    launch,
    versions: [1],
    capabilities: ["prompt.message", "session.configure", "session.persistence"],
  });
  const events: ProviderEvent[] = [];
  connection.onEvent((event) => events.push(event));
  try {
    await connection.send({
      type: "session.open",
      requestId: "offline-load",
      sessionId: "agy-offline",
      history: "replay",
      persistence: { version: 1, data: { sessionId: "saved-offline-session" } },
      config: {
        cwd: directory,
        model: "gemini-4-neon",
        thinkingOption: "high",
        mode: "full-access",
        env: {},
        mcpServers: {},
        settings: {},
        persist: true,
      },
    });
    await expect
      .poll(
        () =>
          events.find((event) => event.type === "session.ready" || event.type === "request.failed"),
        { timeout: 3_000 },
      )
      .toMatchObject({ type: "session.ready" });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "timeline.item",
        item: expect.objectContaining({
          type: "assistant_message",
          text: "Offline history reply",
        }),
      }),
    );
  } finally {
    await connection.close();
  }
});
