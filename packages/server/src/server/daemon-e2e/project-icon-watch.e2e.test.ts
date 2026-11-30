import { mkdtempSync, realpathSync } from "node:fs";
import { mkdir, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";

import { withTimeout } from "../../utils/promise-timeout.js";
import { DaemonClient, type DaemonEvent } from "../test-utils/daemon-client.js";
import { createTestPaseoDaemon, type TestPaseoDaemon } from "../test-utils/paseo-daemon.js";

const SVG_A = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle r="6"/></svg>';
const SVG_B =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="12" height="12"/></svg>';

const cleanupPaths = new Set<string>();
const cleanupDaemons = new Set<TestPaseoDaemon>();
const cleanupClients = new Set<DaemonClient>();
const cleanupListeners = new Set<() => void>();

type ProjectUpdatePayload = Extract<DaemonEvent, { type: "project.update" }>["payload"];

function waitForProjectUpdate(
  client: DaemonClient,
  predicate: (payload: ProjectUpdatePayload) => boolean,
): Promise<ProjectUpdatePayload> {
  return new Promise((resolve) => {
    const unsubscribe = client.on("project.update", (message) => {
      if (!predicate(message.payload)) return;
      cleanupListeners.delete(unsubscribe);
      unsubscribe();
      resolve(message.payload);
    });
    cleanupListeners.add(unsubscribe);
  });
}

afterEach(async () => {
  for (const unsubscribe of cleanupListeners) unsubscribe();
  cleanupListeners.clear();
  await Promise.all(Array.from(cleanupClients, (client) => client.close().catch(() => undefined)));
  cleanupClients.clear();
  await Promise.all(Array.from(cleanupDaemons, (daemon) => daemon.close().catch(() => undefined)));
  cleanupDaemons.clear();
  await Promise.all(
    Array.from(cleanupPaths, (target) =>
      rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
    ),
  );
  cleanupPaths.clear();
});

test("daemon emits project.update when an automatic project icon is created, edited, and removed", async () => {
  const projectRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), "paseo-project-icon-")));
  const paseoHomeRoot = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "paseo-project-icon-home-")),
  );
  cleanupPaths.add(projectRoot);
  cleanupPaths.add(paseoHomeRoot);

  const daemon = await createTestPaseoDaemon({ paseoHomeRoot, cleanup: false });
  cleanupDaemons.add(daemon);
  const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
  cleanupClients.add(client);
  await client.connect();
  const projectEvents = client.observeEvents(["project.update"]);
  await projectEvents.ready;

  const added = await client.addProject(projectRoot);
  const projectId = added.project!.projectId;
  expect(added.project?.projectIconRevision).toBe("automatic:none:v1");

  const appeared = waitForProjectUpdate(
    client,
    (payload) =>
      payload.kind === "upsert" &&
      payload.project.projectId === projectId &&
      payload.project.projectIconRevision !== "automatic:none:v1",
  );
  await mkdir(path.join(projectRoot, "public"), { recursive: true });
  await writeFile(path.join(projectRoot, "public", "favicon.svg"), SVG_A);

  const appearedUpdate = await withTimeout({
    promise: appeared,
    timeoutMs: 10_000,
    label: "project.update after creating public/favicon.svg",
  });
  expect(appearedUpdate.kind).toBe("upsert");
  const firstRevision =
    appearedUpdate.kind === "upsert" ? appearedUpdate.project.projectIconRevision : undefined;
  expect(firstRevision).toMatch(/^automatic:[0-9a-f]{64}$/);

  const firstIcon = await client.getProjectIcon(projectId);
  expect(firstIcon.error).toBeNull();
  expect(firstIcon.icon).toEqual({
    mimeType: "image/svg+xml",
    data: Buffer.from(SVG_A).toString("base64"),
  });

  const edited = waitForProjectUpdate(
    client,
    (payload) =>
      payload.kind === "upsert" &&
      payload.project.projectId === projectId &&
      payload.project.projectIconRevision !== firstRevision,
  );
  await writeFile(path.join(projectRoot, "public", "favicon.svg"), SVG_B);

  const editedUpdate = await withTimeout({
    promise: edited,
    timeoutMs: 10_000,
    label: "project.update after updating public/favicon.svg",
  });
  const secondRevision =
    editedUpdate.kind === "upsert" ? editedUpdate.project.projectIconRevision : undefined;
  expect(secondRevision).toMatch(/^automatic:[0-9a-f]{64}$/);
  expect(secondRevision).not.toBe(firstRevision);

  const secondIcon = await client.getProjectIcon(projectId);
  expect(secondIcon.icon).toEqual({
    mimeType: "image/svg+xml",
    data: Buffer.from(SVG_B).toString("base64"),
  });

  const removed = waitForProjectUpdate(
    client,
    (payload) =>
      payload.kind === "upsert" &&
      payload.project.projectId === projectId &&
      payload.project.projectIconRevision === "automatic:none:v1",
  );
  await unlink(path.join(projectRoot, "public", "favicon.svg"));

  await withTimeout({
    promise: removed,
    timeoutMs: 10_000,
    label: "project.update after removing public/favicon.svg",
  });
  const removedIcon = await client.getProjectIcon(projectId);
  expect(removedIcon.icon).toBeNull();
}, 30_000);
