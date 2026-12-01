import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { afterEach, expect, test } from "vitest";

import { createHostResolver, splitProjectPath, type HostOperations } from "./index.js";

type Handler = ((event?: unknown) => void) | null;

/** A connected host from before background agents: background workspaces, no background agents. */
class OlderHostSocket {
  readyState = 1;
  readonly requests: Array<Record<string, unknown>> = [];
  onopen: Handler = null;
  onmessage: Handler = null;
  onclose: Handler = null;
  onerror: Handler = null;
  private readonly createSent = Promise.withResolvers<Record<string, unknown>>();
  private readonly workspaceCreateSent = Promise.withResolvers<Record<string, unknown>>();

  constructor() {
    queueMicrotask(() => this.onopen?.());
  }

  createRequest(): Promise<Record<string, unknown>> {
    return this.createSent.promise;
  }

  workspaceCreateRequest(): Promise<Record<string, unknown>> {
    return this.workspaceCreateSent.promise;
  }

  send(data: string): void {
    const frame = JSON.parse(data);
    if (frame.type === "hello") {
      this.reply({
        type: "status",
        payload: {
          status: "server_info",
          serverId: "srv_older",
          hostname: null,
          version: null,
          features: {
            providerUsageList: true,
            providersSnapshotCwd: true,
            ownedSubscriptions: true,
            backgroundWorkspaces: true,
          },
        },
      });
      return;
    }
    if (frame.type !== "session") return;
    const message = frame.message;
    this.requests.push(message);
    if (message.type === "fetch_workspaces_request") {
      this.reply({
        type: "fetch_workspaces_response",
        payload: {
          requestId: message.requestId,
          entries: [workspace],
          pageInfo: emptyPage,
        },
      });
    }
    if (message.type === "project.create_directory.request") {
      this.reply({
        type: "project.create_directory.response",
        payload: {
          requestId: message.requestId,
          directoryPath: `${message.parentPath}/${message.name}`,
          project: {
            projectId: "prj_remote",
            projectDisplayName: message.name,
            projectCustomName: null,
            projectCustomIconRevision: null,
            projectIconRevision: "automatic:none:v1",
            projectRootPath: `${message.parentPath}/${message.name}`,
            projectKind: message.initGit === false ? "non_git" : "git",
          },
          error: null,
          errorCode: null,
        },
      });
    }
    if (message.type === "get_providers_snapshot_request") {
      this.reply({
        type: "get_providers_snapshot_response",
        payload: {
          requestId: message.requestId,
          generatedAt: "2026-11-25T00:00:00.000Z",
          entries: [
            {
              provider: "antigravity",
              label: "Antigravity",
              description: "Gemini",
              enabled: true,
              status: "ready",
              modes: [{ id: "full-access", label: "Full access" }],
            },
          ],
        },
      });
    }
    if (message.type === "list_provider_models_request") {
      this.reply({
        type: "list_provider_models_response",
        payload: {
          requestId: message.requestId,
          provider: message.provider,
          fetchedAt: "2026-11-25T00:00:00.000Z",
          models: [
            {
              provider: message.provider,
              id: "gemini-4-neon",
              label: "Gemini 4 Neon",
              isDefault: true,
            },
          ],
        },
      });
    }
    if (message.type === "get_daemon_config_request") {
      this.reply({
        type: "get_daemon_config_response",
        payload: {
          requestId: message.requestId,
          config: {
            mcp: { injectIntoAgents: true },
            agentProfiles: [
              {
                id: "prof_1",
                name: "Fast",
                provider: "antigravity",
                model: "gemini-4-neon",
                notes: "Default fast profile",
              },
            ],
          },
        },
      });
    }
    if (message.type === "archive_workspace_request") {
      if (message.workspaceId === "missing-workspace") {
        this.reply({
          type: "archive_workspace_response",
          payload: {
            requestId: message.requestId,
            workspaceId: message.workspaceId,
            archivedAt: null,
            error: "Workspace not found: missing-workspace",
          },
        });
      } else if (message.workspaceId === "canceled-workspace") {
        this.reply({
          type: "archive_workspace_response",
          payload: {
            requestId: message.requestId,
            workspaceId: message.workspaceId,
            archivedAt: null,
            error: "Workspace archive was undone",
            canceled: true,
          },
        });
      } else {
        this.reply({
          type: "archive_workspace_response",
          payload: {
            requestId: message.requestId,
            workspaceId: message.workspaceId,
            archivedAt: "2026-11-30T00:00:00.000Z",
            error: null,
          },
        });
      }
    }
    if (message.type === "create_agent_request") this.createSent.resolve(message);
    if (message.type === "workspace.create.request") this.workspaceCreateSent.resolve(message);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1000, reason: "closed" });
  }

  private reply(message: object): void {
    this.onmessage?.({ data: JSON.stringify({ type: "session", message }) });
  }
}

const emptyPage = { nextCursor: null, prevCursor: null, hasMore: false };

const workspace = {
  id: "workspace_older",
  projectId: "project_older",
  projectDisplayName: "Older",
  projectRootPath: "/repo/older",
  workspaceDirectory: "/repo/older",
  projectKind: "git",
  workspaceKind: "directory",
  name: "older",
  archivingAt: null,
  status: "done",
  statusEnteredAt: null,
  activityAt: "2026-05-16T00:00:00.000Z",
  scripts: [],
  gitRuntime: null,
  githubRuntime: null,
};

const clients: DaemonClient[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

async function olderHost() {
  const socket = new OlderHostSocket();
  const client = new DaemonClient({
    url: "ws://older.test",
    clientId: "older-host-test",
    webSocketFactory: () => socket,
    reconnect: { enabled: false },
  });
  clients.push(client);
  await client.connect();
  return { client, socket };
}

interface Caller {
  background: boolean;
  provider: string;
  model?: string;
  currentModeId: string | null;
  thinkingOptionId?: string;
}

function resolverFor(client: DaemonClient, caller: Caller | null) {
  return createHostResolver({
    serverId: "origin",
    callerAgentId: caller ? "caller" : undefined,
    caller: () => caller,
    local: {} as HostOperations,
    hosts: () => ({
      directory: async () => ({ self: { serverId: "origin", label: "Origin" }, hosts: [] }),
      use: (_serverId, action) => action(client),
    }),
  });
}

const visibleCodexCaller: Caller = {
  background: false,
  provider: "codex",
  currentModeId: "full-access",
};

const createArgs = {
  workspaceId: workspace.id,
  provider: "codex/gpt-5.4",
  title: "Helper",
  initialPrompt: "Summarize",
};

test("a visible caller still creates agents on a host without background agents", async () => {
  const { client, socket } = await olderHost();
  const creating = resolverFor(client, visibleCodexCaller).use("srv_older", (host) =>
    host.createAgent(createArgs, {} as never),
  );
  creating.catch(() => {});

  const request = await socket.createRequest();
  expect(request).toMatchObject({ workspaceId: workspace.id });
  expect(request).not.toHaveProperty("background");
});

test("a background caller's remote child asks the host to update instead of turning visible", async () => {
  const { client, socket } = await olderHost();

  await expect(
    resolverFor(client, { ...visibleCodexCaller, background: true }).use("srv_older", (host) =>
      host.createAgent(createArgs, {} as never),
    ),
  ).rejects.toThrow("Update the host to use background agents.");
  expect(socket.requests.map((request) => request.type)).not.toContain("create_agent_request");
});

async function forwardedMode(caller: Caller | null, args: Record<string, unknown> = createArgs) {
  const { client, socket } = await olderHost();
  const creating = resolverFor(client, caller).use("srv_older", (host) =>
    host.createAgent(args, {} as never),
  );
  creating.catch(() => {});
  const request = (await socket.createRequest()) as { config: { modeId?: string } };
  return request.config.modeId;
}

test("a remote child of the same provider starts in its caller's mode", async () => {
  expect(await forwardedMode(visibleCodexCaller)).toBe("full-access");
});

test("an explicit mode wins over the caller's mode on a remote host", async () => {
  expect(
    await forwardedMode(visibleCodexCaller, { ...createArgs, settings: { modeId: "auto" } }),
  ).toBe("auto");
});

test("a remote child of another provider leaves its mode to the host", async () => {
  expect(await forwardedMode({ ...visibleCodexCaller, provider: "claude" })).toBeUndefined();
});

test("a remote create without a caller agent leaves its mode to the host", async () => {
  expect(await forwardedMode(null)).toBeUndefined();
});

async function forwardedWorktreeSource(args: Record<string, unknown>) {
  const { client, socket } = await olderHost();
  const creating = resolverFor(client, null).use("srv_older", (host) =>
    host.createWorkspace({ isolation: "worktree", path: "/repo/older", ...args }, {} as never),
  );
  creating.catch(() => {});
  const request = (await socket.workspaceCreateRequest()) as { source: Record<string, unknown> };
  return request.source;
}

test("a remote worktree for a pull request without a mode checks the pull request out", async () => {
  expect(await forwardedWorktreeSource({ prNumber: 42 })).toMatchObject({
    action: "checkout",
    githubPrNumber: 42,
  });
});

test("a remote worktree without a mode or pull request branches off", async () => {
  expect(await forwardedWorktreeSource({ baseBranch: "main" })).toMatchObject({
    action: "branch-off",
  });
});

test("a remote worktree that branches off a pull request is refused, as on the local host", async () => {
  const { client, socket } = await olderHost();

  await expect(
    resolverFor(client, null).use("srv_older", (host) =>
      host.createWorkspace(
        { isolation: "worktree", path: "/repo/older", mode: "branch-off", prNumber: 42 },
        {} as never,
      ),
    ),
  ).rejects.toThrow("branch, prNumber, and forge require a checkout mode");
  expect(socket.requests.map((request) => request.type)).not.toContain("workspace.create.request");
});

test("remote updateWorkspace requires an explicit workspaceId and forwards metadata and title", async () => {
  const socket = new OlderHostSocket();
  const baseSend = socket.send.bind(socket);
  let storedTitle: string | null = null;
  let storedMetadata: Record<string, unknown> = { keep: true, drop: 1 };
  socket.send = (data: string) => {
    const frame = JSON.parse(data);
    if (frame.type === "hello") {
      socket.onmessage?.({
        data: JSON.stringify({
          type: "session",
          message: {
            type: "status",
            payload: {
              status: "server_info",
              serverId: "srv_modern",
              hostname: null,
              version: null,
              features: {
                providerUsageList: true,
                providersSnapshotCwd: true,
                ownedSubscriptions: true,
                backgroundWorkspaces: true,
                creationLifecycle: true,
                entityMetadata: true,
              },
            },
          },
        }),
      });
      return;
    }
    if (frame.type === "session" && frame.message.type === "workspace.metadata.update.request") {
      socket.requests.push(frame.message);
      const next = { ...storedMetadata };
      for (const [k, v] of Object.entries(frame.message.patch as Record<string, unknown>)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      storedMetadata = next;
      socket.onmessage?.({
        data: JSON.stringify({
          type: "session",
          message: {
            type: "workspace.metadata.update.response",
            payload: {
              requestId: frame.message.requestId,
              workspaceId: frame.message.workspaceId,
              accepted: true,
              metadata: storedMetadata,
              error: null,
            },
          },
        }),
      });
      return;
    }
    if (frame.type === "session" && frame.message.type === "workspace.title.set.request") {
      socket.requests.push(frame.message);
      storedTitle = frame.message.title;
      socket.onmessage?.({
        data: JSON.stringify({
          type: "session",
          message: {
            type: "workspace.title.set.response",
            payload: {
              requestId: frame.message.requestId,
              workspaceId: frame.message.workspaceId,
              accepted: true,
              title: storedTitle,
              error: null,
            },
          },
        }),
      });
      return;
    }
    if (frame.type === "session" && frame.message.type === "fetch_workspaces_request") {
      socket.requests.push(frame.message);
      socket.onmessage?.({
        data: JSON.stringify({
          type: "session",
          message: {
            type: "fetch_workspaces_response",
            payload: {
              requestId: frame.message.requestId,
              entries: [{ ...workspace, title: storedTitle, metadata: storedMetadata }],
              pageInfo: emptyPage,
            },
          },
        }),
      });
      return;
    }
    baseSend(data);
  };
  const client = new DaemonClient({
    url: "ws://modern.test",
    clientId: "modern-host-test",
    webSocketFactory: () => socket,
    reconnect: { enabled: false },
  });
  clients.push(client);
  await client.connect();

  await expect(
    resolverFor(client, visibleCodexCaller).use("srv_modern", (host) =>
      host.updateWorkspace({ metadata: { issues: ["#1"] } }, {} as never),
    ),
  ).rejects.toThrow("workspaceId is required when targeting a remote host");

  const updated = await resolverFor(client, visibleCodexCaller).use("srv_modern", (host) =>
    host.updateWorkspace(
      {
        workspaceId: workspace.id,
        title: "Remote title",
        metadata: { issues: ["#1", "#2"], drop: null },
      },
      {} as never,
    ),
  );
  expect(updated.structuredContent).toMatchObject({
    workspaceId: workspace.id,
    title: "Remote title",
    metadata: { keep: true, issues: ["#1", "#2"] },
  });
});

test("remote createWorkspace strips null metadata keys before forwarding", async () => {
  const socket = new OlderHostSocket();
  const baseSend = socket.send.bind(socket);
  socket.send = (data: string) => {
    const frame = JSON.parse(data);
    if (frame.type === "hello") {
      socket.onmessage?.({
        data: JSON.stringify({
          type: "session",
          message: {
            type: "status",
            payload: {
              status: "server_info",
              serverId: "srv_modern",
              hostname: null,
              version: null,
              features: {
                providerUsageList: true,
                providersSnapshotCwd: true,
                ownedSubscriptions: true,
                backgroundWorkspaces: true,
                creationLifecycle: true,
                entityMetadata: true,
              },
            },
          },
        }),
      });
      return;
    }
    baseSend(data);
  };
  const client = new DaemonClient({
    url: "ws://modern-create.test",
    clientId: "modern-create-test",
    webSocketFactory: () => socket,
    reconnect: { enabled: false },
  });
  clients.push(client);
  await client.connect();

  const creating = resolverFor(client, null).use("srv_modern", (host) =>
    host.createWorkspace(
      {
        isolation: "local",
        path: "/repo/modern",
        metadata: { issues: ["#1"], body: null },
      },
      {} as never,
    ),
  );
  creating.catch(() => {});

  const request = (await socket.workspaceCreateRequest()) as {
    metadata?: Record<string, unknown>;
  };
  expect(request.metadata).toEqual({ issues: ["#1"] });
});

test("splitProjectPath preserves tilde prefixes for remote expansion", () => {
  expect(splitProjectPath("~/proj/my-app")).toEqual({ parentPath: "~/proj", name: "my-app" });
  expect(splitProjectPath("~/my-app/")).toEqual({ parentPath: "~", name: "my-app" });
  expect(splitProjectPath("/tmp/my-app")).toEqual({ parentPath: "/tmp", name: "my-app" });
  expect(splitProjectPath("/my-app")).toEqual({ parentPath: "/", name: "my-app" });
  expect(() => splitProjectPath("bare-name")).toThrow(/parent directory/i);
  expect(() => splitProjectPath("/tmp/..")).toThrow(/valid directory name/i);
});

test("remote createAgent inherits caller provider, model, mode, and thinking when provider is omitted", async () => {
  const { client, socket } = await olderHost();
  const creating = resolverFor(client, {
    ...visibleCodexCaller,
    model: "gpt-5.4",
    thinkingOptionId: "high",
  }).use("srv_older", (host) =>
    host.createAgent(
      { workspaceId: workspace.id, title: "Inherited", initialPrompt: "Continue" },
      {} as never,
    ),
  );
  creating.catch(() => {});

  const request = (await socket.createRequest()) as {
    config: { provider: string; model: string; modeId?: string; thinkingOptionId?: string };
  };
  expect(request.config).toMatchObject({
    provider: "codex",
    model: "gpt-5.4",
    modeId: "full-access",
    thinkingOptionId: "high",
  });
});

test("remote createProject, listProviders, listModels, and listProfiles forward cleanly", async () => {
  const { client, socket } = await olderHost();
  const resolver = resolverFor(client, visibleCodexCaller);

  const project = await resolver.use("srv_older", (host) =>
    host.createProject({ path: "~/proj/demo", initGit: true }, {} as never),
  );
  expect(project.structuredContent).toEqual({
    projectId: "prj_remote",
    path: "~/proj/demo",
    kind: "git",
    displayName: "demo",
  });
  expect(
    socket.requests.find((request) => request.type === "project.create_directory.request"),
  ).toMatchObject({ parentPath: "~/proj", name: "demo", initGit: true });

  const providers = await resolver.use("srv_older", (host) => host.listProviders({}, {} as never));
  expect(providers.structuredContent).toEqual({
    providers: [
      {
        id: "antigravity",
        label: "Antigravity",
        description: "Gemini",
        enabled: true,
        status: "available",
        modes: [{ id: "full-access", label: "Full access" }],
      },
    ],
  });

  const models = await resolver.use("srv_older", (host) =>
    host.listModels({ provider: "antigravity" }, {} as never),
  );
  expect(models.structuredContent).toMatchObject({
    provider: "antigravity",
    models: [expect.objectContaining({ id: "gemini-4-neon" })],
  });

  const profiles = await resolver.use("srv_older", (host) => host.listProfiles({}, {} as never));
  expect(profiles.structuredContent).toEqual({
    profiles: [expect.objectContaining({ id: "prof_1", name: "Fast" })],
  });
});

test("remote archiveWorkspace forwards archive requests and surfaces remote errors", async () => {
  const { client, socket } = await olderHost();
  const resolver = resolverFor(client, visibleCodexCaller);

  const archived = await resolver.use("srv_older", (host) =>
    host.archiveWorkspace({ workspaceId: workspace.id }, {} as never),
  );
  expect(archived.structuredContent).toEqual({
    workspaceId: workspace.id,
    archivedAt: "2026-11-30T00:00:00.000Z",
  });
  expect(
    socket.requests.find((request) => request.type === "archive_workspace_request"),
  ).toMatchObject({ workspaceId: workspace.id });

  await expect(
    resolver.use("srv_older", (host) =>
      host.archiveWorkspace({ workspaceId: "missing-workspace" }, {} as never),
    ),
  ).rejects.toThrow("Workspace not found: missing-workspace");

  await expect(
    resolver.use("srv_older", (host) =>
      host.archiveWorkspace({ workspaceId: "canceled-workspace" }, {} as never),
    ),
  ).rejects.toThrow("Workspace archive was undone");
});
