import {
  PASSTHROUGH_MAX_IMAGE_DIMENSION,
  compressWithSteps,
  computeResizeDimensions,
  estimateBase64DecodedBytes,
  isPassthroughImageMimeType,
  replaceFileNameExtension,
  shouldCompressImage,
  type CompressBase64Input,
  type CompressSourceInput,
  type CompressedAttachmentSource,
  type CompressedBase64Image,
  type ImageCompressor,
} from "@/attachments/image-compression";
import { blobToBase64, parseDataUrl } from "@/attachments/utils";

interface DecodedBitmap {
  source: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

async function decodeImageBlob(blob: Blob): Promise<DecodedBitmap | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          close: () => bitmap.close(),
        };
      }
      bitmap.close();
    } catch {
      // Fall through to HTMLImageElement or graceful fallback.
    }
  }

  if (
    typeof Image === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return null;
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.addEventListener("load", () => resolve(element), { once: true });
      element.addEventListener("error", () => reject(new Error("Failed to decode image blob.")), {
        once: true,
      });
      element.src = objectUrl;
    });
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      URL.revokeObjectURL(objectUrl);
      return null;
    }
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(objectUrl),
    };
  } catch {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
}

async function renderCanvasToJpegBlob(
  source: CanvasImageSource,
  width: number,
  height: number,
  quality: number,
): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== "undefined") {
    try {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(source, 0, 0, width, height);
        return await canvas.convertToBlob({ type: "image/jpeg", quality });
      }
    } catch {
      // Fall through to HTMLCanvasElement.
    }
  }

  if (typeof document === "undefined") {
    return null;
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);

  return await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), "image/jpeg", quality);
  });
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

async function compressImageBlob(input: {
  blob: Blob;
  mimeType: string;
  fileName?: string | null;
  maxBytes: number;
  width?: number | null;
  height?: number | null;
}): Promise<{
  blob: Blob;
  mimeType: "image/jpeg";
  fileName: string | null;
  byteSize: number;
} | null> {
  if (
    !shouldCompressImage({
      mimeType: input.mimeType,
      byteSize: input.blob.size,
      width: input.width,
      height: input.height,
      maxBytes: input.maxBytes,
    })
  ) {
    return null;
  }

  const decoded = await decodeImageBlob(input.blob);
  if (!decoded) {
    return null;
  }

  try {
    const isPassthrough = isPassthroughImageMimeType(input.mimeType);
    const exceedsDimension =
      Math.max(decoded.width, decoded.height) > PASSTHROUGH_MAX_IMAGE_DIMENSION;
    if (isPassthrough && input.blob.size <= input.maxBytes && !exceedsDimension) {
      return null;
    }

    const compressed = await compressWithSteps({
      maxBytes: input.maxBytes,
      render: async (attempt) => {
        const resized = computeResizeDimensions(
          decoded.width,
          decoded.height,
          attempt.maxDimension,
        );
        const targetWidth = resized?.width ?? decoded.width;
        const targetHeight = resized?.height ?? decoded.height;
        const jpegBlob = await renderCanvasToJpegBlob(
          decoded.source,
          targetWidth,
          targetHeight,
          attempt.quality,
        );
        if (!jpegBlob) {
          return null;
        }
        return { value: jpegBlob, byteSize: jpegBlob.size };
      },
    });

    if (!compressed) {
      return null;
    }

    if (isPassthrough && !exceedsDimension && compressed.byteSize >= input.blob.size) {
      return null;
    }

    return {
      blob: compressed.value,
      mimeType: "image/jpeg",
      fileName: replaceFileNameExtension(input.fileName, "jpg"),
      byteSize: compressed.byteSize,
    };
  } finally {
    decoded.close();
  }
}

export function createWebImageCompressor(): ImageCompressor {
  return {
    async compressSource(input: CompressSourceInput): Promise<CompressedAttachmentSource | null> {
      if (input.source.kind === "blob") {
        const compressed = await compressImageBlob({
          blob: input.source.blob,
          mimeType: input.mimeType,
          fileName: input.fileName,
          maxBytes: input.maxBytes,
          width: input.width,
          height: input.height,
        });
        if (!compressed) {
          return null;
        }
        return {
          source: { kind: "blob", blob: compressed.blob },
          mimeType: compressed.mimeType,
          fileName: compressed.fileName,
          byteSize: compressed.byteSize,
        };
      }

      if (input.source.kind === "data_url") {
        let parsed: { mimeType: string; base64: string };
        try {
          parsed = parseDataUrl(input.source.dataUrl);
        } catch {
          return null;
        }
        const mimeType = input.mimeType || parsed.mimeType;
        const estimatedBytes = estimateBase64DecodedBytes(parsed.base64);
        if (
          !shouldCompressImage({
            mimeType,
            byteSize: estimatedBytes,
            width: input.width,
            height: input.height,
            maxBytes: input.maxBytes,
          })
        ) {
          return null;
        }
        const blob = base64ToBlob(parsed.base64, mimeType);
        const compressed = await compressImageBlob({
          blob,
          mimeType,
          fileName: input.fileName,
          maxBytes: input.maxBytes,
          width: input.width,
          height: input.height,
        });
        if (!compressed) {
          return null;
        }
        return {
          source: { kind: "blob", blob: compressed.blob },
          mimeType: compressed.mimeType,
          fileName: compressed.fileName,
          byteSize: compressed.byteSize,
        };
      }

      // Desktop file_uri paths are persisted by Electron main and checked at send time.
      return null;
    },

    async compressBase64(input: CompressBase64Input): Promise<CompressedBase64Image | null> {
      const originalBytes = estimateBase64DecodedBytes(input.base64);
      if (
        !shouldCompressImage({
          mimeType: input.mimeType,
          byteSize: originalBytes,
          maxBytes: input.maxBytes,
        })
      ) {
        return null;
      }

      const blob = base64ToBlob(input.base64, input.mimeType);
      const compressed = await compressImageBlob({
        blob,
        mimeType: input.mimeType,
        maxBytes: input.maxBytes,
      });
      if (!compressed) {
        return null;
      }

      const base64 = await blobToBase64(compressed.blob);
      return {
        base64,
        mimeType: compressed.mimeType,
        byteSize: compressed.byteSize,
      };
    },
  };
}

let defaultCompressor: ImageCompressor | null = null;

export function getImageCompressor(): ImageCompressor {
  if (!defaultCompressor) {
    defaultCompressor = createWebImageCompressor();
  }
  return defaultCompressor;
}
