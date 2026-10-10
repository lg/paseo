import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { toErrorMessage } from "@/utils/error-messages";

type DraftConfig = Parameters<DaemonClient["listProviderFeatures"]>[0];

// A draft has no agent for the daemon to reject a feature on, so turning a toggle on lists the
// draft's features with that value first. Claude fast mode fails here when the account has extra
// usage off. Returns the reason the value was rejected, or null.
export async function checkDraftFeatureValue(input: {
  client: Pick<DaemonClient, "listProviderFeatures">;
  draftConfig: DraftConfig;
  featureId: string;
  value: unknown;
}): Promise<string | null> {
  const { client, draftConfig, featureId, value } = input;
  try {
    const payload = await client.listProviderFeatures({
      ...draftConfig,
      featureValues: { ...draftConfig.featureValues, [featureId]: value },
    });
    return payload.error ?? null;
  } catch (error) {
    return toErrorMessage(error);
  }
}
