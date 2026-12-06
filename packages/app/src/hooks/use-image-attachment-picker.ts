import { useCallback, useRef } from "react";
import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { useTranslation } from "react-i18next";
import { getDesktopHost, isElectronRuntime } from "@/desktop/host";
import {
  captureCameraAssets,
  normalizePickedImageAssets,
  pickImagesWithDesktopDialog,
  type ExpoImagePickerAssetLike,
  type PickedImageAttachmentInput,
} from "@/hooks/image-attachment-picker";
import { isWeb } from "@/constants/platform";

export type PickedImagePreparation = () => Promise<PickedImageAttachmentInput>;

function buildPickedAssetPreparations(
  assets: readonly ExpoImagePickerAssetLike[],
): PickedImagePreparation[] {
  return assets.map((asset) => async () => {
    const [normalized] = await normalizePickedImageAssets([asset]);
    if (!normalized) {
      throw new Error(`Failed to prepare picked image '${asset.fileName ?? asset.uri}'.`);
    }
    return normalized;
  });
}

interface UseImageAttachmentPickerResult {
  pickImages: () => Promise<PickedImagePreparation[] | null>;
  takePhoto: () => Promise<PickedImagePreparation[] | null>;
}

export function useImageAttachmentPicker(): UseImageAttachmentPickerResult {
  const { t } = useTranslation();
  const [mediaPermission, requestMediaPermission] = ImagePicker.useMediaLibraryPermissions();
  const isPickingRef = useRef(false);

  const ensurePermission = useCallback(async () => {
    let currentPermission = mediaPermission;

    if (
      !currentPermission ||
      currentPermission.status === ImagePicker.PermissionStatus.UNDETERMINED
    ) {
      currentPermission = await requestMediaPermission();
    } else if (!currentPermission.granted) {
      currentPermission = await requestMediaPermission();
    }

    if (!currentPermission?.granted) {
      Alert.alert(
        t("imageAttachmentPicker.permissionTitle"),
        t("imageAttachmentPicker.permissionMessage"),
      );
      return false;
    }

    return true;
  }, [mediaPermission, requestMediaPermission, t]);

  const pickImages = useCallback(async () => {
    if (isPickingRef.current) {
      return null;
    }

    isPickingRef.current = true;

    try {
      if (isWeb && isElectronRuntime()) {
        const selectedImages = await pickImagesWithDesktopDialog(getDesktopHost()?.dialog);
        if (selectedImages.length === 0) {
          return null;
        }
        return selectedImages.map((image) => async () => image);
      }

      const hasPermission = await ensurePermission();
      if (!hasPermission) {
        return null;
      }

      const pendingResult = await ImagePicker.getPendingResultAsync();
      if (pendingResult && "canceled" in pendingResult && !pendingResult.canceled) {
        if (pendingResult.assets.length === 0) {
          return null;
        }
        return buildPickedAssetPreparations(pendingResult.assets);
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"] as ImagePicker.MediaType[],
        allowsMultipleSelection: true,
        quality: 1,
      });

      if (result.canceled || result.assets.length === 0) {
        return null;
      }

      return buildPickedAssetPreparations(result.assets);
    } catch (error) {
      console.error("[ImageAttachmentPicker] Failed to pick image:", error);
      Alert.alert(t("imageAttachmentPicker.errorTitle"), t("imageAttachmentPicker.failedToSelect"));
      return null;
    } finally {
      isPickingRef.current = false;
    }
  }, [ensurePermission, t]);

  const takePhoto = useCallback(async () => {
    if (isPickingRef.current) {
      return null;
    }

    isPickingRef.current = true;

    try {
      const outcome = await captureCameraAssets(ImagePicker);
      if (outcome.status === "permission_denied") {
        Alert.alert(
          t("imageAttachmentPicker.permissionTitle"),
          t("imageAttachmentPicker.cameraPermissionMessage"),
        );
        return null;
      }
      if (outcome.status === "canceled") {
        return null;
      }
      return buildPickedAssetPreparations(outcome.assets);
    } catch (error) {
      console.error("[ImageAttachmentPicker] Failed to take photo:", error);
      Alert.alert(
        t("imageAttachmentPicker.errorTitle"),
        t("imageAttachmentPicker.failedToCapture"),
      );
      return null;
    } finally {
      isPickingRef.current = false;
    }
  }, [t]);

  return { pickImages, takePhoto };
}
