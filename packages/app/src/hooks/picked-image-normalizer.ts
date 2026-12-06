import type * as ImagePicker from "expo-image-picker";

export type PickedImageSource = { kind: "file_uri"; uri: string } | { kind: "blob"; blob: Blob };

export interface CameraPermissionResponseLike {
  granted: boolean;
}

export type ImagePickerLaunchResultLike =
  | { canceled: true; assets: null }
  | { canceled: false; assets: readonly ExpoImagePickerAssetLike[] };

export interface CameraImagePickerApi {
  getCameraPermissionsAsync: () => Promise<CameraPermissionResponseLike>;
  requestCameraPermissionsAsync: () => Promise<CameraPermissionResponseLike>;
  getPendingResultAsync: () => Promise<
    ImagePickerLaunchResultLike | { code: string; message: string } | null
  >;
  launchCameraAsync: (options: {
    mediaTypes: ImagePicker.MediaType[];
    quality: number;
  }) => Promise<ImagePickerLaunchResultLike>;
}

export type CaptureCameraAssetsResult =
  | { status: "captured"; assets: readonly ExpoImagePickerAssetLike[] }
  | { status: "canceled" }
  | { status: "permission_denied" };

export async function captureCameraAssets(
  api: CameraImagePickerApi,
): Promise<CaptureCameraAssetsResult> {
  let permission = await api.getCameraPermissionsAsync();
  if (!permission.granted) {
    permission = await api.requestCameraPermissionsAsync();
  }
  if (!permission.granted) {
    return { status: "permission_denied" };
  }

  const pendingResult = await api.getPendingResultAsync();
  if (
    pendingResult &&
    "canceled" in pendingResult &&
    !pendingResult.canceled &&
    pendingResult.assets.length > 0
  ) {
    return { status: "captured", assets: pendingResult.assets };
  }

  const result = await api.launchCameraAsync({
    mediaTypes: ["images"],
    quality: 1,
  });

  if (result.canceled || result.assets.length === 0) {
    return { status: "canceled" };
  }

  return { status: "captured", assets: result.assets };
}

export interface PickedImageAttachmentInput {
  source: PickedImageSource;
  mimeType: string;
  fileName?: string | null;
}

export interface ExpoImagePickerAssetLike {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
  file?: File | null;
  width?: number | null;
  height?: number | null;
  fileSize?: number | null;
}

export interface CompressedPickedImage {
  uri: string;
  mimeType: "image/jpeg" | "image/png";
  extension: "jpg" | "png";
}

export type CompressPickedImage = (input: {
  uri: string;
  mimeType: string;
  fileName?: string | null;
  width?: number | null;
  height?: number | null;
  fileSize?: number | null;
  forceTranscode: boolean;
}) => Promise<CompressedPickedImage | null>;

interface SupportedPickedImageFormat {
  mimeType: "image/jpeg" | "image/png";
  extension: "jpg" | "png";
}

const JPEG_FORMAT: SupportedPickedImageFormat = {
  mimeType: "image/jpeg",
  extension: "jpg",
};

const PNG_FORMAT: SupportedPickedImageFormat = {
  mimeType: "image/png",
  extension: "png",
};

function extensionFromPath(path: string | null | undefined): string | null {
  const match = path?.match(/\.([a-z0-9]+)(?:[?#].*)?$/i);
  return match?.[1]?.toLowerCase() ?? null;
}

function supportedFormatForExtension(extension: string | null): SupportedPickedImageFormat | null {
  if (extension === "jpg" || extension === "jpeg") {
    return JPEG_FORMAT;
  }
  if (extension === "png") {
    return PNG_FORMAT;
  }
  return null;
}

function supportedFormatForMimeType(
  mimeType: string | null | undefined,
): SupportedPickedImageFormat | null {
  const normalizedMimeType = mimeType?.toLowerCase();
  if (normalizedMimeType === "image/jpeg" || normalizedMimeType === "image/jpg") {
    return JPEG_FORMAT;
  }
  if (normalizedMimeType === "image/png") {
    return PNG_FORMAT;
  }
  return null;
}

function pickedAssetSupportedFormat(
  asset: ExpoImagePickerAssetLike,
): SupportedPickedImageFormat | null {
  const uriExtension = extensionFromPath(asset.uri);
  const uriFormat = supportedFormatForExtension(uriExtension);
  if (uriExtension && !uriFormat) {
    return null;
  }

  return (
    supportedFormatForMimeType(asset.mimeType) ??
    supportedFormatForExtension(extensionFromPath(asset.fileName)) ??
    uriFormat
  );
}

function replaceFileExtension(
  fileName: string | null | undefined,
  extension: SupportedPickedImageFormat["extension"],
): string | null {
  if (!fileName) {
    return null;
  }

  return fileName.replace(/\.[^./\\]+$/, "") + `.${extension}`;
}

export async function normalizePickedImageAssetsWith(
  assets: readonly ExpoImagePickerAssetLike[],
  compressPickedImage: CompressPickedImage,
): Promise<PickedImageAttachmentInput[]> {
  return await Promise.all(
    assets.map(async (asset) => {
      const supportedFormat = pickedAssetSupportedFormat(asset);
      const forceTranscode = supportedFormat === null;
      const compressed = await compressPickedImage({
        uri: asset.uri,
        mimeType: supportedFormat?.mimeType ?? "image/heic",
        fileName: asset.fileName,
        width: asset.width,
        height: asset.height,
        fileSize: asset.fileSize,
        forceTranscode,
      });

      if (compressed) {
        return {
          source: { kind: "file_uri", uri: compressed.uri },
          mimeType: compressed.mimeType,
          fileName: replaceFileExtension(asset.fileName, compressed.extension),
        };
      }

      if (supportedFormat) {
        return {
          source: { kind: "file_uri", uri: asset.uri },
          mimeType: supportedFormat.mimeType,
          fileName: replaceFileExtension(asset.fileName, supportedFormat.extension),
        };
      }

      throw new Error(`Failed to convert picked image '${asset.fileName ?? asset.uri}'.`);
    }),
  );
}
