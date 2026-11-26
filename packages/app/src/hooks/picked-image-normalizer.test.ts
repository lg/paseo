import { describe, expect, it } from "vitest";
import {
  normalizePickedImageAssetsWith,
  type CompressPickedImage,
} from "./picked-image-normalizer";

type RecordedCompressCall = Parameters<CompressPickedImage>[0];

function fakeCompressor(respond: (call: RecordedCompressCall) => ReturnType<CompressPickedImage>): {
  compress: CompressPickedImage;
  recordedCalls: RecordedCompressCall[];
} {
  const recordedCalls: RecordedCompressCall[] = [];
  return {
    compress: async (call) => {
      recordedCalls.push(call);
      return await respond(call);
    },
    recordedCalls,
  };
}

describe("native image attachment picker", () => {
  it("preserves small native picked JPEG and PNG attachment inputs", async () => {
    const { compress, recordedCalls } = fakeCompressor(async () => null);

    const result = await normalizePickedImageAssetsWith(
      [
        {
          uri: "file:///photos/IMG_0001.JPG",
          mimeType: "image/jpeg",
          fileName: "picked.jpeg",
          width: 1200,
          height: 900,
          fileSize: 400_000,
        },
        {
          uri: "file:///photos/screenshot.png",
          mimeType: "image/png",
          fileName: "screenshot.png",
          width: 1290,
          height: 2796,
          fileSize: 600_000,
        },
      ],
      compress,
    );

    expect(result).toEqual([
      {
        source: { kind: "file_uri", uri: "file:///photos/IMG_0001.JPG" },
        mimeType: "image/jpeg",
        fileName: "picked.jpg",
      },
      {
        source: { kind: "file_uri", uri: "file:///photos/screenshot.png" },
        mimeType: "image/png",
        fileName: "screenshot.png",
      },
    ]);
    expect(recordedCalls.map((call) => call.forceTranscode)).toEqual([false, false]);
  });

  it("uses explicit native MIME metadata before the URI extension", async () => {
    const { compress, recordedCalls } = fakeCompressor(async () => null);

    const result = await normalizePickedImageAssetsWith(
      [
        {
          uri: "file:///photos/screenshot.jpg",
          mimeType: "image/png",
          fileName: "screenshot.png",
        },
      ],
      compress,
    );

    expect(result).toEqual([
      {
        source: { kind: "file_uri", uri: "file:///photos/screenshot.jpg" },
        mimeType: "image/png",
        fileName: "screenshot.png",
      },
    ]);
    expect(recordedCalls).toEqual([
      {
        uri: "file:///photos/screenshot.jpg",
        mimeType: "image/png",
        fileName: "screenshot.png",
        width: undefined,
        height: undefined,
        fileSize: undefined,
        forceTranscode: false,
      },
    ]);
  });

  it("converts a native picked HEIC asset into a compressed JPEG attachment input", async () => {
    const { compress, recordedCalls } = fakeCompressor(async () => ({
      uri: "file:///cache/ImageManipulator/compressed.jpg",
      mimeType: "image/jpeg",
      extension: "jpg",
    }));

    const result = await normalizePickedImageAssetsWith(
      [
        {
          uri: "file:///photos/IMG_0001.HEIC",
          mimeType: "image/png",
          fileName: "IMG_0001.HEIC",
          width: 4032,
          height: 3024,
        },
      ],
      compress,
    );

    expect(result).toEqual([
      {
        source: { kind: "file_uri", uri: "file:///cache/ImageManipulator/compressed.jpg" },
        mimeType: "image/jpeg",
        fileName: "IMG_0001.jpg",
      },
    ]);
    expect(recordedCalls).toEqual([
      {
        uri: "file:///photos/IMG_0001.HEIC",
        mimeType: "image/heic",
        fileName: "IMG_0001.HEIC",
        width: 4032,
        height: 3024,
        fileSize: undefined,
        forceTranscode: true,
      },
    ]);
  });

  it("replaces oversized JPEG or PNG picked assets with the compressed JPEG output", async () => {
    const { compress } = fakeCompressor(async (call) =>
      call.fileSize && call.fileSize > 2 * 1024 * 1024
        ? {
            uri: "file:///cache/ImageManipulator/shrunk.jpg",
            mimeType: "image/jpeg",
            extension: "jpg",
          }
        : null,
    );

    const result = await normalizePickedImageAssetsWith(
      [
        {
          uri: "file:///photos/huge.png",
          mimeType: "image/png",
          fileName: "huge.png",
          width: 5120,
          height: 2880,
          fileSize: 12 * 1024 * 1024,
        },
      ],
      compress,
    );

    expect(result).toEqual([
      {
        source: { kind: "file_uri", uri: "file:///cache/ImageManipulator/shrunk.jpg" },
        mimeType: "image/jpeg",
        fileName: "huge.jpg",
      },
    ]);
  });
});
