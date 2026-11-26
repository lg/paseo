import { resolveRasterImageMimeType } from "@/attachments/file-types";
import { collectRetainedAttachmentIds } from "@/attachments/gc-retention";
import {
  MAX_ATTACHMENT_IMAGE_BYTES,
  MAX_MESSAGE_IMAGES_BYTES,
  computePerImageByteBudgets,
  estimateBase64DecodedBytes,
  isPassthroughImageMimeType,
  shouldCompressImage,
  type CompressedAttachmentSource,
  type ImageCompressor,
} from "@/attachments/image-compression";
import { getImageCompressor } from "@/attachments/image-compressor";
import { getAttachmentStore } from "@/attachments/store";
import type { AttachmentMetadata, SaveAttachmentInput } from "@/attachments/types";
import { parseDataUrl } from "@/attachments/utils";

const activePersistence = new Set<Promise<AttachmentMetadata>>();
const persistedDuringGarbageCollection = new Set<string>();
let pendingGarbageCollections = 0;
let garbageCollectionTail: Promise<void> = Promise.resolve();
let persistenceBarrier: Promise<void> | null = null;
let releasePersistenceBarrier: (() => void) | null = null;
let testImageCompressor: ImageCompressor | null = null;

/** Test-only hook to inject a deterministic image compressor implementation. */
export function __setImageCompressorForTests(compressor: ImageCompressor | null): void {
  testImageCompressor = compressor;
}

function resolveImageCompressor(): ImageCompressor {
  return testImageCompressor ?? getImageCompressor();
}

function inferRasterMimeTypeForInput(input: SaveAttachmentInput): string | null {
  let sourceMimeType: string | null | undefined;
  if (input.source.kind === "blob") {
    sourceMimeType = input.source.blob.type;
  } else if (input.source.kind === "data_url") {
    try {
      sourceMimeType = parseDataUrl(input.source.dataUrl).mimeType;
    } catch {
      sourceMimeType = undefined;
    }
  }
  return resolveRasterImageMimeType({
    mimeType: input.mimeType ?? sourceMimeType,
    path: input.fileName ?? (input.source.kind === "file_uri" ? input.source.uri : null),
  });
}

async function waitForPersistenceBarrier(): Promise<void> {
  const barrier = persistenceBarrier;
  if (!barrier) {
    return;
  }
  await barrier;
  await waitForPersistenceBarrier();
}

async function persistAttachment(
  input: SaveAttachmentInput,
  options: { compress?: boolean } = {},
): Promise<AttachmentMetadata> {
  await waitForPersistenceBarrier();
  const pending = (async () => {
    let saveInput = input;
    let compressed: CompressedAttachmentSource | null = null;

    if (options.compress) {
      const rasterMimeType = inferRasterMimeTypeForInput(input);
      if (rasterMimeType) {
        try {
          compressed = await resolveImageCompressor().compressSource({
            source: input.source,
            mimeType: rasterMimeType,
            fileName: input.fileName,
            maxBytes: MAX_ATTACHMENT_IMAGE_BYTES,
          });
          if (compressed) {
            saveInput = {
              ...input,
              source: compressed.source,
              mimeType: compressed.mimeType,
              fileName: compressed.fileName ?? input.fileName,
            };
          }
        } catch (error) {
          console.warn("[attachments] Image compression failed; keeping original attachment", {
            fileName: input.fileName,
            mimeType: rasterMimeType,
            error,
          });
        }
      }
    }

    try {
      const store = await getAttachmentStore();
      const attachment = await store.save(saveInput);
      if (pendingGarbageCollections > 0) {
        persistedDuringGarbageCollection.add(attachment.id);
      }
      return attachment;
    } finally {
      if (compressed?.cleanup) {
        try {
          await compressed.cleanup();
        } catch {
          // Best-effort temp cleanup.
        }
      }
    }
  })();
  activePersistence.add(pending);
  try {
    return await pending;
  } finally {
    activePersistence.delete(pending);
  }
}

export async function persistAttachmentFromBlob(input: {
  blob: Blob;
  mimeType?: string;
  fileName?: string | null;
  id?: string;
}): Promise<AttachmentMetadata> {
  return await persistAttachment(
    {
      id: input.id,
      mimeType: input.mimeType,
      fileName: input.fileName,
      source: { kind: "blob", blob: input.blob },
    },
    { compress: true },
  );
}

export async function persistAttachmentFromDataUrl(input: {
  dataUrl: string;
  mimeType?: string;
  fileName?: string | null;
  id?: string;
}): Promise<AttachmentMetadata> {
  return await persistAttachment(
    {
      id: input.id,
      mimeType: input.mimeType,
      fileName: input.fileName,
      source: { kind: "data_url", dataUrl: input.dataUrl },
    },
    { compress: true },
  );
}

export async function persistAttachmentFromBytes(input: {
  bytes: Uint8Array;
  mimeType?: string;
  fileName?: string | null;
  id?: string;
}): Promise<AttachmentMetadata> {
  return await persistAttachment({
    id: input.id,
    mimeType: input.mimeType,
    fileName: input.fileName,
    source: { kind: "bytes", bytes: input.bytes },
  });
}

export async function persistAttachmentFromFileUri(input: {
  uri: string;
  mimeType?: string;
  fileName?: string | null;
  id?: string;
}): Promise<AttachmentMetadata> {
  return await persistAttachment(
    {
      id: input.id,
      mimeType: input.mimeType,
      fileName: input.fileName,
      source: { kind: "file_uri", uri: input.uri },
    },
    { compress: true },
  );
}

export interface EncodeAttachmentsForSendOptions {
  maxPerImageBytes?: number;
  maxTotalBytes?: number;
}

export async function encodeAttachmentsForSend(
  attachments: readonly AttachmentMetadata[] | undefined,
  options?: EncodeAttachmentsForSendOptions,
): Promise<Array<{ data: string; mimeType: string }> | undefined> {
  if (!attachments || attachments.length === 0) {
    return undefined;
  }

  const store = await getAttachmentStore();
  const encoded = await Promise.all(
    attachments.map(async (attachment) => {
      try {
        const data = await store.encodeBase64({ attachment });
        return {
          data,
          mimeType: attachment.mimeType,
          byteSize: estimateBase64DecodedBytes(data),
        };
      } catch (error) {
        console.error("[attachments] Failed to encode attachment for send", {
          id: attachment.id,
          error,
        });
        return null;
      }
    }),
  );

  const valid = encoded.filter(
    (entry): entry is { data: string; mimeType: string; byteSize: number } => entry !== null,
  );
  if (valid.length === 0) {
    return undefined;
  }

  const maxPerImageBytes = options?.maxPerImageBytes ?? MAX_ATTACHMENT_IMAGE_BYTES;
  const maxTotalBytes = options?.maxTotalBytes ?? MAX_MESSAGE_IMAGES_BYTES;
  const compressor = resolveImageCompressor();

  // Pass 1: enforce per-image size and wire-format compatibility (covers desktop file_uri
  // picks and pre-existing uncompressed drafts).
  await Promise.all(
    valid.map(async (entry) => {
      if (
        !shouldCompressImage({
          mimeType: entry.mimeType,
          byteSize: entry.byteSize,
          maxBytes: maxPerImageBytes,
        })
      ) {
        return;
      }
      try {
        const compressed = await compressor.compressBase64({
          base64: entry.data,
          mimeType: entry.mimeType,
          maxBytes: maxPerImageBytes,
        });
        if (
          compressed &&
          (!isPassthroughImageMimeType(entry.mimeType) || compressed.byteSize < entry.byteSize)
        ) {
          entry.data = compressed.base64;
          entry.mimeType = compressed.mimeType;
          entry.byteSize = compressed.byteSize;
        }
      } catch (error) {
        console.warn("[attachments] Failed to compress outgoing image", {
          mimeType: entry.mimeType,
          byteSize: entry.byteSize,
          error,
        });
      }
    }),
  );

  // Pass 2: enforce combined payload budget across all images in the message so multi-image
  // messages stay comfortably under the relay WebSocket limit.
  const totalBytes = valid.reduce((sum, entry) => sum + entry.byteSize, 0);
  if (totalBytes > maxTotalBytes) {
    const budgets = computePerImageByteBudgets(
      valid.map((entry) => entry.byteSize),
      maxTotalBytes,
    );
    await Promise.all(
      valid.map(async (entry, index) => {
        const budget = budgets[index]!;
        if (entry.byteSize <= budget || !resolveRasterImageMimeType({ mimeType: entry.mimeType })) {
          return;
        }
        try {
          const compressed = await compressor.compressBase64({
            base64: entry.data,
            mimeType: entry.mimeType,
            maxBytes: budget,
          });
          if (compressed && compressed.byteSize < entry.byteSize) {
            entry.data = compressed.base64;
            entry.mimeType = compressed.mimeType;
            entry.byteSize = compressed.byteSize;
          }
        } catch (error) {
          console.warn("[attachments] Failed to compress outgoing image to message budget", {
            mimeType: entry.mimeType,
            byteSize: entry.byteSize,
            budget,
            error,
          });
        }
      }),
    );
  }

  return valid.map(({ data, mimeType }) => ({ data, mimeType }));
}

export async function resolveAttachmentPreviewUrl(attachment: AttachmentMetadata): Promise<string> {
  const store = await getAttachmentStore();
  return await store.resolvePreviewUrl({ attachment });
}

export async function releaseAttachmentPreviewUrl(input: {
  attachment: AttachmentMetadata;
  url: string;
}): Promise<void> {
  const store = await getAttachmentStore();
  if (!store.releasePreviewUrl) {
    return;
  }
  await store.releasePreviewUrl({ attachment: input.attachment, url: input.url });
}

export async function deleteAttachments(
  attachments: readonly AttachmentMetadata[] | undefined,
): Promise<void> {
  if (!attachments || attachments.length === 0) {
    return;
  }
  const store = await getAttachmentStore();
  await Promise.all(
    attachments.map(async (attachment) => {
      try {
        await store.delete({ attachment });
      } catch (error) {
        console.warn("[attachments] Failed to delete attachment", {
          id: attachment.id,
          error,
        });
      }
    }),
  );
}

export async function garbageCollectAttachments(input: {
  referencedIds: ReadonlySet<string>;
}): Promise<void> {
  pendingGarbageCollections += 1;
  if (!persistenceBarrier) {
    persistenceBarrier = new Promise<void>((resolve) => {
      releasePersistenceBarrier = resolve;
    });
  }

  const previousGarbageCollection = garbageCollectionTail;
  const currentGarbageCollection = (async () => {
    await previousGarbageCollection;
    while (activePersistence.size > 0) {
      await Promise.allSettled(activePersistence);
    }
    const referencedIds = new Set(input.referencedIds);
    for (const id of collectRetainedAttachmentIds()) {
      referencedIds.add(id);
    }
    for (const id of persistedDuringGarbageCollection) {
      referencedIds.add(id);
    }
    const store = await getAttachmentStore();
    await store.garbageCollect({ referencedIds });
  })();
  garbageCollectionTail = currentGarbageCollection.catch(() => undefined);

  try {
    await currentGarbageCollection;
  } finally {
    pendingGarbageCollections -= 1;
    if (pendingGarbageCollections === 0) {
      persistedDuringGarbageCollection.clear();
      const release = releasePersistenceBarrier;
      releasePersistenceBarrier = null;
      persistenceBarrier = null;
      release?.();
    }
  }
}
