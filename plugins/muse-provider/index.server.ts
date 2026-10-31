import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createMuseProvider } from "./server/provider.js";

export default function contribute(server: Pick<PluginServerContext, "registerProvider">) {
  server.registerProvider(createMuseProvider());
  return () => {};
}
