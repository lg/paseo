import { MAX_ATTACHMENT_IMAGE_BYTES } from "@/attachments/image-compression";
import { getImageCompressor } from "@/attachments/image-compressor";
import {
  normalizePickedImageAssetsWith,
  type CompressPickedImage,
  type ExpoImagePickerAssetLike,
  type PickedImageAttachmentInput,
} from "./picked-image-normalizer";

export {
  captureCameraAssets,
  type CameraImagePickerApi,
  type CameraPermissionResponseLike,
  type CaptureCameraAssetsResult,
  type CompressPickedImage,
  type CompressedPickedImage,
  type ExpoImagePickerAssetLike,
  type ImagePickerLaunchResultLike,
  type PickedImageAttachmentInput,
  type PickedImageSource,
} from "./picked-image-normalizer";

const compressPickedImageNative: CompressPickedImage = async (input) => {
  const compressed = await getImageCompressor().compressSource({
    source: { kind: "file_uri", uri: input.uri },
    mimeType: input.forceTranscode ? "image/heic" : input.mimeType,
    fileName: input.fileName,
    maxBytes: MAX_ATTACHMENT_IMAGE_BYTES,
    width: input.width,
    height: input.height,
  });

  if (!compressed || compressed.source.kind !== "file_uri") {
    return null;
  }

  return {
    uri: compressed.source.uri,
    mimeType: "image/jpeg",
    extension: "jpg",
  };
};

export async function normalizePickedImageAssets(
  assets: readonly ExpoImagePickerAssetLike[],
): Promise<PickedImageAttachmentInput[]> {
  return normalizePickedImageAssetsWith(assets, compressPickedImageNative);
}

export async function pickImagesWithDesktopDialog(
  _dialog?: unknown,
): Promise<PickedImageAttachmentInput[]> {
  throw new Error("Desktop dialog API is not available on native.");
}
