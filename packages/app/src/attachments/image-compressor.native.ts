import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as FileSystem from "expo-file-system/legacy";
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
import { generateAttachmentId, parseDataUrl, pathToFileUri } from "@/attachments/utils";

async function getFileByteSize(uri: string): Promise<number | null> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) {
      return null;
    }
    const size = (info as { size?: number }).size;
    return typeof size === "number" ? size : null;
  } catch {
    return null;
  }
}

async function deleteTempFile(uri: string): Promise<void> {
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // Best-effort cache cleanup.
  }
}

interface NativeCompressionOutput {
  uri: string;
  base64?: string;
  byteSize: number;
}

async function compressFileUriNative(input: {
  uri: string;
  mimeType: string;
  maxBytes: number;
  width?: number | null;
  height?: number | null;
  includeBase64?: boolean;
}): Promise<NativeCompressionOutput | null> {
  const normalizedUri = pathToFileUri(input.uri);
  const originalByteSize = await getFileByteSize(normalizedUri);

  if (
    !shouldCompressImage({
      mimeType: input.mimeType,
      byteSize: originalByteSize,
      width: input.width,
      height: input.height,
      maxBytes: input.maxBytes,
    })
  ) {
    return null;
  }

  const context = ImageManipulator.manipulate(normalizedUri);
  let sourceImage: Awaited<ReturnType<typeof context.renderAsync>> | null = null;

  try {
    sourceImage = await context.renderAsync();
    const sourceWidth = sourceImage.width;
    const sourceHeight = sourceImage.height;
    const isPassthrough = isPassthroughImageMimeType(input.mimeType);
    const exceedsDimension = Math.max(sourceWidth, sourceHeight) > PASSTHROUGH_MAX_IMAGE_DIMENSION;

    if (
      isPassthrough &&
      originalByteSize !== null &&
      originalByteSize <= input.maxBytes &&
      !exceedsDimension
    ) {
      return null;
    }

    const activeSourceImage = sourceImage;
    const compressed = await compressWithSteps<{ uri: string; base64?: string }>({
      maxBytes: input.maxBytes,
      render: async (attempt) => {
        const target = computeResizeDimensions(sourceWidth, sourceHeight, attempt.maxDimension);
        let saved: Awaited<ReturnType<typeof activeSourceImage.saveAsync>>;
        if (target) {
          const resizeContext = ImageManipulator.manipulate(activeSourceImage).resize({
            width: target.width,
            height: target.height,
          });
          let resizedImage: Awaited<ReturnType<typeof resizeContext.renderAsync>> | null = null;
          try {
            resizedImage = await resizeContext.renderAsync();
            saved = await resizedImage.saveAsync({
              format: SaveFormat.JPEG,
              compress: attempt.quality,
              base64: input.includeBase64,
            });
          } finally {
            resizedImage?.release();
            resizeContext.release();
          }
        } else {
          saved = await activeSourceImage.saveAsync({
            format: SaveFormat.JPEG,
            compress: attempt.quality,
            base64: input.includeBase64,
          });
        }

        const byteSize =
          input.includeBase64 && saved.base64
            ? estimateBase64DecodedBytes(saved.base64)
            : await getFileByteSize(saved.uri);
        if (byteSize === null) {
          await deleteTempFile(saved.uri);
          return null;
        }
        return {
          value: { uri: saved.uri, base64: saved.base64 },
          byteSize,
        };
      },
      dispose: async (candidate) => {
        await deleteTempFile(candidate.uri);
      },
    });

    if (!compressed) {
      return null;
    }

    if (
      isPassthrough &&
      !exceedsDimension &&
      originalByteSize !== null &&
      compressed.byteSize >= originalByteSize
    ) {
      await deleteTempFile(compressed.value.uri);
      return null;
    }

    return {
      uri: compressed.value.uri,
      base64: compressed.value.base64,
      byteSize: compressed.byteSize,
    };
  } finally {
    sourceImage?.release();
    context.release();
  }
}

export function createNativeImageCompressor(): ImageCompressor {
  return {
    // Avoid destructuring in async object-method parameters (Hermes minifier bug).
    async compressSource(input: CompressSourceInput): Promise<CompressedAttachmentSource | null> {
      if (input.source.kind === "file_uri") {
        const compressed = await compressFileUriNative({
          uri: input.source.uri,
          mimeType: input.mimeType,
          maxBytes: input.maxBytes,
          width: input.width,
          height: input.height,
        });
        if (!compressed) {
          return null;
        }
        return {
          source: { kind: "file_uri", uri: compressed.uri },
          mimeType: "image/jpeg",
          fileName: replaceFileNameExtension(input.fileName, "jpg"),
          byteSize: compressed.byteSize,
          cleanup: () => deleteTempFile(compressed.uri),
        };
      }

      if (input.source.kind === "data_url") {
        if (!FileSystem.cacheDirectory) {
          return null;
        }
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

        const tempInputUri = `${FileSystem.cacheDirectory}paseo-img-in-${generateAttachmentId()}.img`;
        try {
          await FileSystem.writeAsStringAsync(tempInputUri, parsed.base64, {
            encoding: FileSystem.EncodingType.Base64,
          });
          const compressed = await compressFileUriNative({
            uri: tempInputUri,
            mimeType,
            maxBytes: input.maxBytes,
            width: input.width,
            height: input.height,
          });
          if (!compressed) {
            return null;
          }
          return {
            source: { kind: "file_uri", uri: compressed.uri },
            mimeType: "image/jpeg",
            fileName: replaceFileNameExtension(input.fileName, "jpg"),
            byteSize: compressed.byteSize,
            cleanup: () => deleteTempFile(compressed.uri),
          };
        } finally {
          await deleteTempFile(tempInputUri);
        }
      }

      return null;
    },

    async compressBase64(input: CompressBase64Input): Promise<CompressedBase64Image | null> {
      if (!FileSystem.cacheDirectory) {
        return null;
      }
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

      const tempInputUri = `${FileSystem.cacheDirectory}paseo-img-send-${generateAttachmentId()}.img`;
      let outputUri: string | null = null;
      try {
        await FileSystem.writeAsStringAsync(tempInputUri, input.base64, {
          encoding: FileSystem.EncodingType.Base64,
        });
        const compressed = await compressFileUriNative({
          uri: tempInputUri,
          mimeType: input.mimeType,
          maxBytes: input.maxBytes,
          includeBase64: true,
        });
        if (!compressed?.base64) {
          outputUri = compressed?.uri ?? null;
          return null;
        }
        outputUri = compressed.uri;
        return {
          base64: compressed.base64,
          mimeType: "image/jpeg",
          byteSize: compressed.byteSize,
        };
      } finally {
        await deleteTempFile(tempInputUri);
        if (outputUri) {
          await deleteTempFile(outputUri);
        }
      }
    },
  };
}

let defaultCompressor: ImageCompressor | null = null;

export function getImageCompressor(): ImageCompressor {
  if (!defaultCompressor) {
    defaultCompressor = createNativeImageCompressor();
  }
  return defaultCompressor;
}
