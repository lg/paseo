import { describe, expect, it } from "vitest";
import {
  MAX_ATTACHMENT_IMAGE_BYTES,
  PASSTHROUGH_MAX_IMAGE_DIMENSION,
  compressWithSteps,
  computePerImageByteBudgets,
  computeResizeDimensions,
  estimateBase64DecodedBytes,
  isPassthroughImageMimeType,
  replaceFileNameExtension,
  shouldCompressImage,
} from "./image-compression";

describe("image-compression", () => {
  describe("isPassthroughImageMimeType", () => {
    it("allows jpeg, png, webp, and gif without transcoding", () => {
      expect(isPassthroughImageMimeType("image/jpeg")).toBe(true);
      expect(isPassthroughImageMimeType("image/jpg")).toBe(true);
      expect(isPassthroughImageMimeType("image/png")).toBe(true);
      expect(isPassthroughImageMimeType("image/webp")).toBe(true);
      expect(isPassthroughImageMimeType("image/gif")).toBe(true);
    });

    it("rejects heic, heif, tiff, bmp, avif, and non-raster types", () => {
      expect(isPassthroughImageMimeType("image/heic")).toBe(false);
      expect(isPassthroughImageMimeType("image/heif")).toBe(false);
      expect(isPassthroughImageMimeType("image/tiff")).toBe(false);
      expect(isPassthroughImageMimeType("image/bmp")).toBe(false);
      expect(isPassthroughImageMimeType("image/avif")).toBe(false);
      expect(isPassthroughImageMimeType("image/svg+xml")).toBe(false);
      expect(isPassthroughImageMimeType("application/pdf")).toBe(false);
    });
  });

  describe("shouldCompressImage", () => {
    it("skips small png, jpeg, webp, and gif within size and dimension limits", () => {
      expect(
        shouldCompressImage({
          mimeType: "image/png",
          byteSize: 600 * 1024,
          width: 1290,
          height: 2796,
        }),
      ).toBe(false);
      expect(
        shouldCompressImage({
          mimeType: "image/jpeg",
          byteSize: MAX_ATTACHMENT_IMAGE_BYTES,
          width: PASSTHROUGH_MAX_IMAGE_DIMENSION,
          height: 3024,
        }),
      ).toBe(false);
      expect(
        shouldCompressImage({
          mimeType: "image/gif",
          byteSize: 500 * 1024,
        }),
      ).toBe(false);
    });

    it("always compresses unsupported raster formats like heic even when small", () => {
      expect(
        shouldCompressImage({
          mimeType: "image/heic",
          byteSize: 300 * 1024,
          width: 1200,
          height: 900,
        }),
      ).toBe(true);
      expect(
        shouldCompressImage({
          mimeType: "image/tiff",
          byteSize: 100 * 1024,
        }),
      ).toBe(true);
    });

    it("compresses supported formats when byte size exceeds maxBytes", () => {
      expect(
        shouldCompressImage({
          mimeType: "image/png",
          byteSize: MAX_ATTACHMENT_IMAGE_BYTES + 1,
          width: 1200,
          height: 900,
        }),
      ).toBe(true);
    });

    it("compresses supported formats when pixel dimensions exceed passthrough limit", () => {
      expect(
        shouldCompressImage({
          mimeType: "image/jpeg",
          byteSize: 800 * 1024,
          width: 8064,
          height: 6048,
        }),
      ).toBe(true);
      expect(
        shouldCompressImage({
          mimeType: "image/png",
          byteSize: 500 * 1024,
          width: 1290,
          height: 9000,
        }),
      ).toBe(true);
    });

    it("never compresses non-raster mime types", () => {
      expect(
        shouldCompressImage({
          mimeType: "application/pdf",
          byteSize: 10 * 1024 * 1024,
        }),
      ).toBe(false);
      expect(
        shouldCompressImage({
          mimeType: "image/svg+xml",
          byteSize: 10 * 1024 * 1024,
        }),
      ).toBe(false);
    });
  });

  describe("computeResizeDimensions", () => {
    it("returns null when image already fits within maxDimension", () => {
      expect(computeResizeDimensions(2048, 1536, 2048)).toBeNull();
      expect(computeResizeDimensions(1200, 800, 2048)).toBeNull();
      expect(computeResizeDimensions(0, 1000, 2048)).toBeNull();
    });

    it("scales landscape images to maxDimension on width", () => {
      expect(computeResizeDimensions(4032, 3024, 2048)).toEqual({
        width: 2048,
        height: 1536,
      });
    });

    it("scales portrait images to maxDimension on height", () => {
      expect(computeResizeDimensions(3024, 4032, 2048)).toEqual({
        width: 1536,
        height: 2048,
      });
    });

    it("keeps extreme aspect ratios at least 1px on the short edge", () => {
      expect(computeResizeDimensions(10000, 1, 2048)).toEqual({
        width: 2048,
        height: 1,
      });
    });
  });

  describe("computePerImageByteBudgets", () => {
    it("keeps every image unchanged when total fits within maxTotalBytes", () => {
      expect(computePerImageByteBudgets([500_000, 1_500_000], 20_000_000)).toEqual([
        500_000, 1_500_000,
      ]);
    });

    it("water-fills budget so small images keep full size while large images share remainder", () => {
      // Total = 100 KB + 4 MB + 4 MB = 8.1 MB, budget = 4.1 MB -> small keeps 100 KB, large get 2 MB each
      expect(computePerImageByteBudgets([100_000, 4_000_000, 4_000_000], 4_100_000)).toEqual([
        100_000, 2_000_000, 2_000_000,
      ]);
    });

    it("splits evenly when every image exceeds fair share", () => {
      expect(computePerImageByteBudgets([5_000_000, 6_000_000, 7_000_000], 3_000_000)).toEqual([
        1_000_000, 1_000_000, 1_000_000,
      ]);
    });

    it("returns empty array for no images", () => {
      expect(computePerImageByteBudgets([], 20_000_000)).toEqual([]);
    });
  });

  describe("estimateBase64DecodedBytes", () => {
    it("computes exact decoded byte count for 0, 1, and 2 padding characters", () => {
      expect(estimateBase64DecodedBytes("")).toBe(0);
      expect(estimateBase64DecodedBytes("YWJj")).toBe(3);
      expect(estimateBase64DecodedBytes("YWI=")).toBe(2);
      expect(estimateBase64DecodedBytes("YQ==")).toBe(1);
    });
  });

  describe("replaceFileNameExtension", () => {
    it("replaces an existing extension or appends one", () => {
      expect(replaceFileNameExtension("IMG_0001.HEIC", "jpg")).toBe("IMG_0001.jpg");
      expect(replaceFileNameExtension("screenshot.png", ".jpg")).toBe("screenshot.jpg");
      expect(replaceFileNameExtension("photo", "jpg")).toBe("photo.jpg");
      expect(replaceFileNameExtension(null, "jpg")).toBeNull();
    });
  });

  describe("compressWithSteps", () => {
    it("stops on the first attempt that fits within maxBytes", async () => {
      const tried: Array<{ maxDimension: number; quality: number }> = [];
      const result = await compressWithSteps({
        maxBytes: 1_000_000,
        render: async (attempt) => {
          tried.push(attempt);
          return { value: "first", byteSize: 500_000 };
        },
      });

      expect(result).toEqual({ value: "first", byteSize: 500_000 });
      expect(tried).toHaveLength(1);
    });

    it("steps down until an attempt fits and disposes replaced candidates", async () => {
      const disposed: string[] = [];
      const sizes = [3_000_000, 2_200_000, 900_000];
      let call = 0;

      const result = await compressWithSteps({
        maxBytes: 1_000_000,
        render: async () => {
          const index = call;
          call += 1;
          return { value: `attempt-${index}`, byteSize: sizes[index]! };
        },
        dispose: (value) => {
          disposed.push(value);
        },
      });

      expect(result).toEqual({ value: "attempt-2", byteSize: 900_000 });
      expect(disposed).toEqual(["attempt-0", "attempt-1"]);
    });

    it("returns the smallest candidate if no attempt meets maxBytes", async () => {
      const disposed: string[] = [];
      const sizes = [5_000_000, 3_000_000, 3_500_000];
      let call = 0;

      const result = await compressWithSteps({
        maxBytes: 1_000_000,
        attempts: [
          { maxDimension: 2048, quality: 0.85 },
          { maxDimension: 1536, quality: 0.72 },
          { maxDimension: 1024, quality: 0.55 },
        ],
        render: async () => {
          const index = call;
          call += 1;
          return { value: `attempt-${index}`, byteSize: sizes[index]! };
        },
        dispose: (value) => {
          disposed.push(value);
        },
      });

      expect(result).toEqual({ value: "attempt-1", byteSize: 3_000_000 });
      expect(disposed).toEqual(["attempt-0", "attempt-2"]);
    });
  });
});
