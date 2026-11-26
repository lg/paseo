import { resolveRasterImageMimeType } from "@/attachments/file-types";
import type { AttachmentDataSource, SaveAttachmentInput } from "@/attachments/types";

/** Target maximum byte size for a single outgoing image attachment (2 MiB). */
export const MAX_ATTACHMENT_IMAGE_BYTES = 2 * 1024 * 1024;

/** Maximum long-edge pixel dimension when compressing or transcoding an image. */
export const MAX_ATTACHMENT_IMAGE_DIMENSION = 2048;

/**
 * Maximum pixel dimension allowed to pass through untouched when file size is
 * already within budget. Keeps crisp phone screenshots lossless while still
 * scaling down 48MP photos and ultra-tall captures that model APIs reject.
 */
export const PASSTHROUGH_MAX_IMAGE_DIMENSION = 4096;

/**
 * Target total raw byte budget across all images in one outgoing message (20 MiB).
 * Base64 expansion (~1.333x) produces ~26.7 MiB, leaving >5 MiB headroom for JSON,
 * text, and non-image attachments under the 32 MiB relay WebSocket limit.
 */
export const MAX_MESSAGE_IMAGES_BYTES = 20 * 1024 * 1024;

/** Floor for per-image byte budgets when a message carries many images. */
const MIN_PER_IMAGE_BUDGET_BYTES = 32 * 1024;

const PASSTHROUGH_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export interface CompressionAttempt {
  readonly maxDimension: number;
  readonly quality: number;
}

export const COMPRESSION_ATTEMPTS: readonly CompressionAttempt[] = [
  { maxDimension: MAX_ATTACHMENT_IMAGE_DIMENSION, quality: 0.85 },
  { maxDimension: MAX_ATTACHMENT_IMAGE_DIMENSION, quality: 0.72 },
  { maxDimension: MAX_ATTACHMENT_IMAGE_DIMENSION, quality: 0.58 },
  { maxDimension: 1536, quality: 0.72 },
  { maxDimension: 1536, quality: 0.55 },
  { maxDimension: 1024, quality: 0.65 },
  { maxDimension: 1024, quality: 0.45 },
  { maxDimension: 768, quality: 0.45 },
];

export interface CompressedAttachmentSource {
  source: AttachmentDataSource;
  mimeType: string;
  fileName?: string | null;
  byteSize: number;
  /** Optional cleanup hook for temporary files created during compression. */
  cleanup?: () => Promise<void> | void;
}

export interface CompressSourceInput {
  source: SaveAttachmentInput["source"];
  mimeType: string;
  fileName?: string | null;
  maxBytes: number;
  width?: number | null;
  height?: number | null;
}

export interface CompressBase64Input {
  base64: string;
  mimeType: string;
  maxBytes: number;
}

export interface CompressedBase64Image {
  base64: string;
  mimeType: string;
  byteSize: number;
}

export interface ImageCompressor {
  compressSource(input: CompressSourceInput): Promise<CompressedAttachmentSource | null>;
  compressBase64(input: CompressBase64Input): Promise<CompressedBase64Image | null>;
}

export function isPassthroughImageMimeType(mimeType: string | null | undefined): boolean {
  const resolved = resolveRasterImageMimeType({ mimeType });
  return resolved !== null && PASSTHROUGH_IMAGE_MIME_TYPES.has(resolved);
}

export function replaceFileNameExtension(
  fileName: string | null | undefined,
  extension: string,
): string | null {
  if (!fileName) {
    return null;
  }
  const normalizedExtension = extension.replace(/^\.+/, "");
  return `${fileName.replace(/\.[^./\\]+$/, "")}.${normalizedExtension}`;
}

export function shouldCompressImage(input: {
  mimeType?: string | null;
  byteSize?: number | null;
  width?: number | null;
  height?: number | null;
  maxBytes?: number;
  passthroughMaxDimension?: number;
}): boolean {
  const resolvedMime = resolveRasterImageMimeType({ mimeType: input.mimeType });
  if (!resolvedMime) {
    return false;
  }

  if (!PASSTHROUGH_IMAGE_MIME_TYPES.has(resolvedMime)) {
    return true;
  }

  const maxBytes = input.maxBytes ?? MAX_ATTACHMENT_IMAGE_BYTES;
  if (input.byteSize != null && input.byteSize > maxBytes) {
    return true;
  }

  const maxDim = input.passthroughMaxDimension ?? PASSTHROUGH_MAX_IMAGE_DIMENSION;
  if (input.width != null && input.width > maxDim) {
    return true;
  }
  if (input.height != null && input.height > maxDim) {
    return true;
  }

  return false;
}

export function computeResizeDimensions(
  width: number,
  height: number,
  maxDimension: number,
): { width: number; height: number } | null {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(maxDimension) ||
    width <= 0 ||
    height <= 0 ||
    maxDimension <= 0
  ) {
    return null;
  }

  const longestSide = Math.max(width, height);
  if (longestSide <= maxDimension) {
    return null;
  }

  const scale = maxDimension / longestSide;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Water-fills per-image byte budgets so small images keep their full size and
 * the remaining budget is split evenly among larger images.
 */
export function computePerImageByteBudgets(
  byteSizes: readonly number[],
  maxTotalBytes: number,
): number[] {
  const count = byteSizes.length;
  if (count === 0) {
    return [];
  }

  let total = 0;
  for (const size of byteSizes) {
    total += Math.max(0, size);
  }
  if (total <= maxTotalBytes) {
    return byteSizes.map((size) => Math.max(0, size));
  }

  const indexed = byteSizes
    .map((size, index) => ({ index, size: Math.max(0, size) }))
    .sort((a, b) => a.size - b.size);

  const budgets = Array.from<number>({ length: count });
  let remainingBytes = Math.max(0, maxTotalBytes);
  let remainingCount = count;

  for (let i = 0; i < indexed.length; i += 1) {
    const entry = indexed[i]!;
    const fairShare = Math.max(
      MIN_PER_IMAGE_BUDGET_BYTES,
      Math.floor(remainingBytes / remainingCount),
    );
    if (entry.size <= fairShare) {
      budgets[entry.index] = entry.size;
      remainingBytes = Math.max(0, remainingBytes - entry.size);
      remainingCount -= 1;
    } else {
      for (let j = i; j < indexed.length; j += 1) {
        budgets[indexed[j]!.index] = fairShare;
      }
      break;
    }
  }

  return budgets;
}

export function estimateBase64DecodedBytes(base64: string): number {
  const length = base64.length;
  if (length === 0) {
    return 0;
  }
  let padding = 0;
  if (base64.endsWith("==")) {
    padding = 2;
  } else if (base64.endsWith("=")) {
    padding = 1;
  }
  return Math.max(0, Math.floor((length * 3) / 4) - padding);
}

export async function compressWithSteps<T>(input: {
  maxBytes: number;
  attempts?: readonly CompressionAttempt[];
  render: (attempt: CompressionAttempt) => Promise<{ value: T; byteSize: number } | null>;
  dispose?: (value: T) => Promise<void> | void;
}): Promise<{ value: T; byteSize: number } | null> {
  const attempts = input.attempts ?? COMPRESSION_ATTEMPTS;
  let best: { value: T; byteSize: number } | null = null;

  for (const attempt of attempts) {
    const candidate = await input.render(attempt);
    if (!candidate) {
      break;
    }

    if (!best || candidate.byteSize < best.byteSize) {
      if (best && input.dispose) {
        await input.dispose(best.value);
      }
      best = candidate;
    } else if (input.dispose) {
      await input.dispose(candidate.value);
    }

    if (best.byteSize <= input.maxBytes) {
      return best;
    }
  }

  return best;
}
