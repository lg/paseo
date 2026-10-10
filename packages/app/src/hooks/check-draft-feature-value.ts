import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { toErrorMessage } from "@/utils/error-messages";

type DraftConfig = Parameters<DaemonClient["listProviderControls"]>[0];

// A draft has no agent for the daemon to reject an option on, so turning a toggle on lists the
// draft's controls with that value first. Claude fast mode fails here when the account has extra
// usage off. Returns the reason the value was rejected, or null.
export async function checkDraftFeatureValue(input: {
  client: Pick<DaemonClient, "listProviderControls">;
  draftConfig: DraftConfig;
  key: string;
  value: unknown;
}): Promise<string | null> {
  const { client, draftConfig, key, value } = input;
  try {
    const payload = await client.listProviderControls({
      ...draftConfig,
      providerOptions: { ...draftConfig.providerOptions, [key]: value },
    });
    return payload.error ?? null;
  } catch (error) {
    return toErrorMessage(error);
  }
}
