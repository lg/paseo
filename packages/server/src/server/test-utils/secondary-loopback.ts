import { createServer } from "node:net";

let cachedHostPromise: Promise<string> | null = null;

/**
 * Returns a loopback address distinct from `127.0.0.1` that this host can bind.
 * Linux exposes the whole `127.0.0.0/8` range so `127.0.0.2` binds directly;
 * macOS only assigns `127.0.0.1` and `::1` to `lo0` by default.
 */
export function resolveSecondaryLoopbackHost(): Promise<string> {
  if (cachedHostPromise) return cachedHostPromise;
  cachedHostPromise = new Promise<string>((resolve) => {
    const probe = createServer();
    probe.once("listening", () => {
      probe.close(() => resolve("127.0.0.2"));
    });
    probe.once("error", () => {
      probe.close(() => resolve("::1"));
    });
    probe.listen(0, "127.0.0.2");
  });
  return cachedHostPromise;
}
