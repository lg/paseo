import { afterEach, describe, expect, it } from "vitest";
import type {
  CompressBase64Input,
  CompressSourceInput,
  ImageCompressor,
} from "@/attachments/image-compression";
import type { AttachmentMetadata, AttachmentStore, SaveAttachmentInput } from "@/attachments/types";
import { __setAttachmentStoreForTests } from "./store";
import {
  __setImageCompressorForTests,
  encodeAttachmentsForSend,
  garbageCollectAttachments,
  persistAttachmentFromBlob,
  persistAttachmentFromBytes,
  persistAttachmentFromFileUri,
  prepareImageAttachmentsForSend,
  uploadImageAttachments,
} from "./service";

function createAttachment(input: Partial<AttachmentMetadata> = {}): AttachmentMetadata {
  return {
    id: input.id ?? "att_1",
    mimeType: input.mimeType ?? "image/png",
    storageType: input.storageType ?? "web-indexeddb",
    storageKey: input.storageKey ?? "att_1",
    fileName: input.fileName,
    byteSize: input.byteSize,
    createdAt: input.createdAt ?? 1700000000000,
  };
}

function createRecordingStore(encodedById?: Record<string, string>): AttachmentStore & {
  savedSources: SaveAttachmentInput[];
  releasedUrls: string[];
} {
  const savedSources: SaveAttachmentInput[] = [];
  const releasedUrls: string[] = [];

  return {
    storageType: "web-indexeddb",
    savedSources,
    releasedUrls,
    async save(input) {
      savedSources.push(input);
      return createAttachment({
        id: input.id,
        mimeType: input.mimeType,
        fileName: input.fileName,
        byteSize: 4,
      });
    },
    async encodeBase64({ attachment }) {
      return encodedById?.[attachment.id] ?? `${attachment.id}:base64`;
    },
    async readBytes({ attachment }) {
      return new TextEncoder().encode(`${attachment.id}:bytes`);
    },
    async resolvePreviewUrl({ attachment }) {
      return `blob:${attachment.id}`;
    },
    async releasePreviewUrl({ url }) {
      releasedUrls.push(url);
    },
    async delete() {},
    async garbageCollect() {},
  };
}

function createFakeCompressor(
  handlers: {
    compressSource?: ImageCompressor["compressSource"];
    compressBase64?: ImageCompressor["compressBase64"];
  } = {},
): ImageCompressor & {
  sourceCalls: CompressSourceInput[];
  base64Calls: CompressBase64Input[];
} {
  const sourceCalls: CompressSourceInput[] = [];
  const base64Calls: CompressBase64Input[] = [];
  return {
    sourceCalls,
    base64Calls,
    async compressSource(input) {
      sourceCalls.push(input);
      return handlers.compressSource ? await handlers.compressSource(input) : null;
    },
    async compressBase64(input) {
      base64Calls.push(input);
      return handlers.compressBase64 ? await handlers.compressBase64(input) : null;
    },
  };
}

function base64OfBytes(byteCount: number): string {
  const fullGroups = Math.floor(byteCount / 3);
  const remainder = byteCount % 3;
  if (remainder === 1) {
    return `${"AAAA".repeat(fullGroups)}AA==`;
  }
  if (remainder === 2) {
    return `${"AAAA".repeat(fullGroups)}AAA=`;
  }
  return "AAAA".repeat(fullGroups);
}

describe("attachment service", () => {
  afterEach(() => {
    __setAttachmentStoreForTests(null);
    __setImageCompressorForTests(null);
  });

  it("persists raw bytes without running image compression", async () => {
    const store = createRecordingStore();
    const compressor = createFakeCompressor();
    __setAttachmentStoreForTests(store);
    __setImageCompressorForTests(compressor);
    const bytes = new Uint8Array([0, 1, 2, 3]);

    const attachment = await persistAttachmentFromBytes({
      id: "att_bytes",
      bytes,
      mimeType: "image/png",
      fileName: "image.png",
    });

    expect(attachment).toEqual({
      id: "att_bytes",
      mimeType: "image/png",
      storageType: "web-indexeddb",
      storageKey: "att_1",
      fileName: "image.png",
      byteSize: 4,
      createdAt: 1700000000000,
    });
    expect(store.savedSources).toEqual([
      {
        id: "att_bytes",
        mimeType: "image/png",
        fileName: "image.png",
        source: { kind: "bytes", bytes },
      },
    ]);
    expect(compressor.sourceCalls).toEqual([]);
  });

  it("compresses incoming user image attachments and runs temporary file cleanup", async () => {
    const store = createRecordingStore();
    let cleanedUp = false;
    const compressor = createFakeCompressor({
      compressSource: async () => ({
        source: { kind: "file_uri", uri: "file:///cache/compressed.jpg" },
        mimeType: "image/jpeg",
        fileName: "photo.jpg",
        byteSize: 120_000,
        cleanup: () => {
          cleanedUp = true;
        },
      }),
    });
    __setAttachmentStoreForTests(store);
    __setImageCompressorForTests(compressor);

    const attachment = await persistAttachmentFromFileUri({
      id: "att_photo",
      uri: "file:///photos/photo.heic",
      mimeType: "image/heic",
      fileName: "photo.heic",
    });

    expect(attachment.mimeType).toBe("image/jpeg");
    expect(attachment.fileName).toBe("photo.jpg");
    expect(store.savedSources).toEqual([
      {
        id: "att_photo",
        mimeType: "image/jpeg",
        fileName: "photo.jpg",
        source: { kind: "file_uri", uri: "file:///cache/compressed.jpg" },
      },
    ]);
    expect(cleanedUp).toBe(true);
  });

  it("falls back to saving the original blob if compression throws", async () => {
    const store = createRecordingStore();
    const compressor = createFakeCompressor({
      compressSource: async () => {
        throw new Error("decoder crash");
      },
    });
    __setAttachmentStoreForTests(store);
    __setImageCompressorForTests(compressor);
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });

    const attachment = await persistAttachmentFromBlob({
      id: "att_fallback",
      blob,
      mimeType: "image/png",
      fileName: "shot.png",
    });

    expect(attachment.mimeType).toBe("image/png");
    expect(store.savedSources).toEqual([
      {
        id: "att_fallback",
        mimeType: "image/png",
        fileName: "shot.png",
        source: { kind: "blob", blob },
      },
    ]);
  });

  it("keeps small provider send output untouched", async () => {
    const store = createRecordingStore();
    const compressor = createFakeCompressor();
    __setAttachmentStoreForTests(store);
    __setImageCompressorForTests(compressor);
    const attachment = createAttachment({ id: "att_send", mimeType: "image/jpeg" });

    await expect(encodeAttachmentsForSend([attachment])).resolves.toEqual([
      { data: "att_send:base64", mimeType: "image/jpeg" },
    ]);
    expect(compressor.base64Calls).toEqual([]);
  });

  it("compresses oversized attachments at send time", async () => {
    const oversizedBase64 = base64OfBytes(300);
    const shrunkBase64 = base64OfBytes(60);
    const store = createRecordingStore({ att_big: oversizedBase64 });
    const compressor = createFakeCompressor({
      compressBase64: async () => ({
        base64: shrunkBase64,
        mimeType: "image/jpeg",
        byteSize: 60,
      }),
    });
    __setAttachmentStoreForTests(store);
    __setImageCompressorForTests(compressor);

    const result = await encodeAttachmentsForSend(
      [createAttachment({ id: "att_big", mimeType: "image/png" })],
      { maxPerImageBytes: 200, maxTotalBytes: 1000 },
    );

    expect(result).toEqual([{ data: shrunkBase64, mimeType: "image/jpeg" }]);
    expect(compressor.base64Calls).toEqual([
      { base64: oversizedBase64, mimeType: "image/png", maxBytes: 200 },
    ]);
  });

  it("water-fills budgets across multiple images when combined total exceeds message limit", async () => {
    const smallBase64 = base64OfBytes(100 * 1024);
    const big1Base64 = base64OfBytes(400 * 1024);
    const big2Base64 = base64OfBytes(400 * 1024);
    const shrunk1 = base64OfBytes(200 * 1024);
    const shrunk2 = base64OfBytes(200 * 1024);
    const store = createRecordingStore({
      small: smallBase64,
      big1: big1Base64,
      big2: big2Base64,
    });
    const compressor = createFakeCompressor({
      compressBase64: async (input) => ({
        base64: input.base64 === big1Base64 ? shrunk1 : shrunk2,
        mimeType: "image/jpeg",
        byteSize: 200 * 1024,
      }),
    });
    __setAttachmentStoreForTests(store);
    __setImageCompressorForTests(compressor);

    const result = await encodeAttachmentsForSend(
      [
        createAttachment({ id: "small", mimeType: "image/png" }),
        createAttachment({ id: "big1", mimeType: "image/jpeg" }),
        createAttachment({ id: "big2", mimeType: "image/jpeg" }),
      ],
      { maxPerImageBytes: 500 * 1024, maxTotalBytes: 500 * 1024 },
    );

    // Small image (100 KiB) stays untouched; the two 400 KiB images split the remaining 400 KiB -> 200 KiB each.
    expect(result).toEqual([
      { data: smallBase64, mimeType: "image/png" },
      { data: shrunk1, mimeType: "image/jpeg" },
      { data: shrunk2, mimeType: "image/jpeg" },
    ]);
    expect(compressor.base64Calls.map((call) => call.maxBytes)).toEqual([200 * 1024, 200 * 1024]);
  });

  it("does not collect an attachment persisted while garbage collection is starting", async () => {
    let releaseSave: () => void = () => undefined;
    let reportSaveStarted: () => void = () => undefined;
    const saveStarted = new Promise<void>((resolve) => {
      reportSaveStarted = resolve;
    });
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const garbageCollections: string[][] = [];
    const store: AttachmentStore = {
      ...createRecordingStore(),
      async save(input) {
        reportSaveStarted();
        await saveGate;
        return createAttachment({ id: input.id });
      },
      async garbageCollect({ referencedIds }) {
        garbageCollections.push([...referencedIds]);
      },
    };
    __setAttachmentStoreForTests(store);

    const persist = persistAttachmentFromBytes({
      id: "assistant-preview",
      bytes: new Uint8Array([1, 2, 3]),
      mimeType: "image/png",
    });
    await saveStarted;
    const collect = garbageCollectAttachments({ referencedIds: new Set() });

    try {
      await Promise.resolve();
      expect(garbageCollections).toEqual([]);
    } finally {
      releaseSave();
      await Promise.all([persist, collect]);
    }

    expect(garbageCollections).toEqual([["assistant-preview"]]);
  });

  it("uploads image attachments sequentially via uploadFile without inlining base64", async () => {
    const store = createRecordingStore();
    __setAttachmentStoreForTests(store);

    const events: string[] = [];
    const firstGate = (() => {
      let release: () => void = () => {};
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { promise, release };
    })();
    const client = {
      uploadFile: async (input: { fileName: string; mimeType: string; bytes: Uint8Array }) => {
        events.push(`start:${input.fileName}`);
        if (input.fileName === "first.jpg") {
          await firstGate.promise;
        }
        events.push(`end:${input.fileName}`);
        return {
          requestId: `req-${input.fileName}`,
          file: {
            type: "uploaded_file" as const,
            id: `upload_${input.fileName}`,
            fileName: input.fileName,
            mimeType: input.mimeType,
            size: input.bytes.byteLength,
            path: `/home/user/.paseo/uploads/upload_${input.fileName}/${input.fileName}`,
          },
          error: null,
        };
      },
    };

    const uploadPromise = uploadImageAttachments({
      client,
      images: [
        createAttachment({ id: "img-1", fileName: "first.jpg", mimeType: "image/jpeg" }),
        createAttachment({ id: "img-2", fileName: "second.png", mimeType: "image/png" }),
      ],
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    // Second photo must NOT start uploading until first photo's response has resolved.
    expect(events).toEqual(["start:first.jpg"]);
    firstGate.release();

    const uploaded = await uploadPromise;
    expect(events).toEqual([
      "start:first.jpg",
      "end:first.jpg",
      "start:second.png",
      "end:second.png",
    ]);
    expect(uploaded).toEqual([
      {
        type: "uploaded_file",
        id: "upload_first.jpg",
        fileName: "first.jpg",
        mimeType: "image/jpeg",
        size: new TextEncoder().encode("img-1:bytes").byteLength,
        path: "/home/user/.paseo/uploads/upload_first.jpg/first.jpg",
        role: "image",
      },
      {
        type: "uploaded_file",
        id: "upload_second.png",
        fileName: "second.png",
        mimeType: "image/png",
        size: new TextEncoder().encode("img-2:bytes").byteLength,
        path: "/home/user/.paseo/uploads/upload_second.png/second.png",
        role: "image",
      },
    ]);
  });

  it("uses file.upload.request when daemon advertises uploadedImageAttachments and falls back to inline base64 images on legacy daemons", async () => {
    const store = createRecordingStore();
    __setAttachmentStoreForTests(store);
    const attachment = createAttachment({
      id: "img-compat",
      fileName: "photo.jpg",
      mimeType: "image/jpeg",
    });

    const uploadCalls: string[] = [];
    const modernClient = {
      getLastServerInfoMessage: () => ({ features: { uploadedImageAttachments: true } }),
      uploadFile: async (input: { fileName: string; mimeType: string; bytes: Uint8Array }) => {
        uploadCalls.push(input.fileName);
        return {
          requestId: "req-modern",
          file: {
            type: "uploaded_file" as const,
            id: "upload_photo",
            fileName: input.fileName,
            mimeType: input.mimeType,
            size: input.bytes.byteLength,
            path: "/home/user/.paseo/uploads/upload_photo/photo.jpg",
          },
          error: null,
        };
      },
    };

    const modernResult = await prepareImageAttachmentsForSend({
      client: modernClient,
      images: [attachment],
    });
    expect(uploadCalls).toEqual(["photo.jpg"]);
    expect(modernResult).toEqual({
      attachments: [
        {
          type: "uploaded_file",
          id: "upload_photo",
          fileName: "photo.jpg",
          mimeType: "image/jpeg",
          size: new TextEncoder().encode("img-compat:bytes").byteLength,
          path: "/home/user/.paseo/uploads/upload_photo/photo.jpg",
          role: "image",
        },
      ],
    });

    const legacyUploadCalls: string[] = [];
    const legacyClient = {
      getLastServerInfoMessage: () => ({ features: {} }),
      uploadFile: async (input: { fileName: string }) => {
        legacyUploadCalls.push(input.fileName);
        throw new Error("uploadFile must not be called for legacy daemon image sends");
      },
    };

    const legacyResult = await prepareImageAttachmentsForSend({
      client: legacyClient,
      images: [attachment],
    });
    expect(legacyUploadCalls).toEqual([]);
    expect(legacyResult).toEqual({
      images: [{ data: "img-compat:base64", mimeType: "image/jpeg" }],
    });
  });
});
