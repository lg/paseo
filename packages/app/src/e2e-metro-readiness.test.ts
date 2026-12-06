import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";

import { startStaticApp, waitForMetro, warmMetro } from "../e2e/support/global-setup";

class MetroPort {
  private readonly responses = new Map<string, { status: number; body: string }>();
  readonly requests: string[] = [];

  private constructor(
    readonly port: number,
    private readonly server: Server,
  ) {}

  static async listen(): Promise<MetroPort> {
    let endpoint!: MetroPort;
    const server = createServer((request, response) => {
      const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
      endpoint.requests.push(pathname);
      const served = endpoint.responses.get(pathname) ?? { status: 500, body: "fallback" };
      response.writeHead(served.status, { "content-type": "text/plain" });
      response.end(served.body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Failed to listen for Metro readiness test");
    }
    endpoint = new MetroPort(address.port, server);
    return endpoint;
  }

  serveMetro(): void {
    this.responses.set("/status", { status: 200, body: "packager-status:running" });
  }

  serveWarmableDocument(): void {
    this.responses.set("/", {
      status: 200,
      body: '<html><script src="/index.bundle?platform=web"></script></html>',
    });
    this.responses.set("/index.bundle", { status: 200, body: "compiled bundle" });
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
}

let endpoint: MetroPort | null = null;

afterEach(async () => {
  await endpoint?.close();
  endpoint = null;
});

test("Metro readiness rejects another HTTP listener on the selected port", async () => {
  endpoint = await MetroPort.listen();

  await expect(waitForMetro(endpoint.port, { label: "Metro", timeoutMs: 150 })).rejects.toThrow(
    "Expected Metro status",
  );

  endpoint.serveMetro();
  await expect(waitForMetro(endpoint.port, { label: "Metro", timeoutMs: 150 })).resolves.toBe(
    undefined,
  );
});

test("Metro warmup compiles the document's same-origin scripts before tests start", async () => {
  endpoint = await MetroPort.listen();
  endpoint.serveWarmableDocument();

  await warmMetro(endpoint.port);

  expect(endpoint.requests).toEqual(["/", "/index.bundle"]);
});

test("startStaticApp caches static bundles in memory and marks hashed Expo assets immutable", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "paseo-static-app-"));
  let server: Server | null = null;
  try {
    mkdirSync(path.join(dir, "_expo/static/js/web"), { recursive: true });
    writeFileSync(path.join(dir, "index.html"), "<html>ok</html>");
    const bundlePath = path.join(dir, "_expo/static/js/web/index-abc.js");
    writeFileSync(bundlePath, "console.log('v1');");

    server = await startStaticApp(dir, 0);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected numeric port");
    const base = `http://127.0.0.1:${address.port}`;

    const htmlRes = await fetch(`${base}/workspace/123`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("cache-control")).toBe("no-store");
    expect(await htmlRes.text()).toBe("<html>ok</html>");

    const jsRes1 = await fetch(`${base}/_expo/static/js/web/index-abc.js`);
    expect(jsRes1.status).toBe(200);
    expect(jsRes1.headers.get("cache-control")).toBe("public, max-age=3600, immutable");
    expect(await jsRes1.text()).toBe("console.log('v1');");

    // Mutate the file on disk: cached buffer should be served without re-reading disk.
    writeFileSync(bundlePath, "console.log('v2');");
    const jsRes2 = await fetch(`${base}/_expo/static/js/web/index-abc.js`);
    expect(await jsRes2.text()).toBe("console.log('v1');");
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
