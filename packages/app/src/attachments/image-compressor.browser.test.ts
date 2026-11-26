import { describe, expect, it } from "vitest";
import { createWebImageCompressor } from "./image-compressor";
import { blobToBase64 } from "./utils";

async function createNoisyPngBlob(width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable.");
  }
  const imageData = ctx.createImageData(width, height);
  const data = imageData.data;
  // Deterministic pseudo-random pixels so PNG compression stays large.
  let state = 123456789;
  for (let i = 0; i < data.length; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[i] = state & 0xff;
    data[i + 1] = (state >>> 8) & 0xff;
    data[i + 2] = (state >>> 16) & 0xff;
    data[i + 3] = 255;
  }
  ctx.putImageData(imageData, 0, 0);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Failed to encode test PNG blob."));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

describe("web image compressor", () => {
  it("leaves small supported images untouched", async () => {
    const compressor = createWebImageCompressor();
    const smallPng = await createNoisyPngBlob(64, 64);

    const result = await compressor.compressSource({
      source: { kind: "blob", blob: smallPng },
      mimeType: "image/png",
      fileName: "small.png",
      maxBytes: 2 * 1024 * 1024,
    });

    expect(result).toBeNull();
  });

  it("resizes and compresses oversized PNGs into JPEGs under the byte budget", async () => {
    const compressor = createWebImageCompressor();
    const largePng = await createNoisyPngBlob(2400, 1200);
    expect(largePng.size).toBeGreaterThan(200 * 1024);

    const maxBytes = 200 * 1024;
    const result = await compressor.compressSource({
      source: { kind: "blob", blob: largePng },
      mimeType: "image/png",
      fileName: "capture.png",
      maxBytes,
    });

    expect(result).not.toBeNull();
    expect(result?.mimeType).toBe("image/jpeg");
    expect(result?.fileName).toBe("capture.jpg");
    expect(result?.source.kind).toBe("blob");
    expect(result?.byteSize).toBeLessThanOrEqual(maxBytes);

    if (result?.source.kind === "blob") {
      const bitmap = await createImageBitmap(result.source.blob);
      try {
        expect(Math.max(bitmap.width, bitmap.height)).toBeLessThanOrEqual(2048);
        expect(Math.round((bitmap.width / bitmap.height) * 10)).toBe(20);
      } finally {
        bitmap.close();
      }
    }
  });

  it("compresses oversized base64 images at send time", async () => {
    const compressor = createWebImageCompressor();
    const largePng = await createNoisyPngBlob(1600, 1200);
    const base64 = await blobToBase64(largePng);

    const maxBytes = 150 * 1024;
    const result = await compressor.compressBase64({
      base64,
      mimeType: "image/png",
      maxBytes,
    });

    expect(result).not.toBeNull();
    expect(result?.mimeType).toBe("image/jpeg");
    expect(result?.byteSize).toBeLessThanOrEqual(maxBytes);
    expect(result?.base64.length).toBeLessThan(base64.length);
  });
});
