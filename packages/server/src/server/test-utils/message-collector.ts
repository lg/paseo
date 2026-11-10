import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { SessionOutboundMessage } from "@getpaseo/protocol/messages";

export interface MessageCollector {
  messages: SessionOutboundMessage[];
  clear: () => void;
  // The daemon only streams an agent's timeline to a client that subscribed to it. Resolves
  // once the subscription is in place, so call it before sending the agent a message.
  follow: (agentId: string) => Promise<void>;
  unsubscribe: () => void;
}

export function createMessageCollector(client: DaemonClient): MessageCollector {
  const messages: SessionOutboundMessage[] = [];
  const unsubscribe = client.subscribeRawMessages((message) => {
    messages.push(message);
  });
  return {
    messages,
    clear: () => {
      messages.length = 0;
    },
    // The subscription is left for the client to release when it closes. Releasing it here
    // would race the close that tests run straight after unsubscribing.
    follow: (agentId) => client.subscribeAgentTimeline(agentId, () => {}).ready,
    unsubscribe,
  };
}
