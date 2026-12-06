import { describe, expect, it } from "vitest";
import type { DesktopDialogBridge, DesktopDialogOpenOptions } from "@/desktop/host";
import {
  captureCameraAssets,
  capturePhotoWithCamera,
  normalizePickedImageAssets,
  pickImagesWithDesktopDialog,
  type CameraImagePickerApi,
  type ImagePickerLaunchResultLike,
} from "./image-attachment-picker";

function fakeDialogReturning(selection: string | string[] | null): {
  dialog: DesktopDialogBridge;
  recordedOptions: DesktopDialogOpenOptions[];
} {
  const recordedOptions: DesktopDialogOpenOptions[] = [];
  return {
    dialog: {
      open: async (options?: DesktopDialogOpenOptions) => {
        if (options) {
          recordedOptions.push(options);
        }
        return selection;
      },
    },
    recordedOptions,
  };
}

describe("image-attachment-picker", () => {
  it("normalizes a picked File into a blob source", async () => {
    const file = new File(["hello"], "picked.png", { type: "image/png" });

    const result = await normalizePickedImageAssets([
      {
        uri: "blob:test",
        mimeType: "image/png",
        fileName: null,
        file,
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]?.source.kind).toBe("blob");
    expect(result[0]?.fileName).toBe("picked.png");
    expect(result[0]?.mimeType).toBe("image/png");
  });

  it("derives the type of a type-less picked File from its name", async () => {
    const file = new File(["image"], "picked.png");

    const result = await normalizePickedImageAssets([
      {
        uri: "blob:test",
        mimeType: null,
        fileName: null,
        file,
      },
    ]);

    expect(result).toEqual([
      {
        source: { kind: "blob", blob: file },
        mimeType: "image/png",
        fileName: "picked.png",
      },
    ]);
  });

  it("keeps filesystem picker results as file uris", async () => {
    const result = await normalizePickedImageAssets([
      {
        uri: "file:///tmp/picked.png",
        mimeType: "image/png",
        fileName: "picked.png",
      },
    ]);

    expect(result).toEqual([
      {
        source: { kind: "file_uri", uri: "file:///tmp/picked.png" },
        mimeType: "image/png",
        fileName: "picked.png",
      },
    ]);
  });

  it("converts data urls into blob sources when no file path exists", async () => {
    const result = await normalizePickedImageAssets([
      {
        uri: "data:image/png;base64,AAEC",
        mimeType: "image/png",
        fileName: "inline.png",
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]?.source.kind).toBe("blob");
    expect(result[0]?.fileName).toBe("inline.png");
    expect(result[0]?.mimeType).toBe("image/png");
  });

  it("uses the desktop dialog api when available", async () => {
    const { dialog, recordedOptions } = fakeDialogReturning(["/tmp/one.png", "/tmp/two.jpg"]);

    const result = await pickImagesWithDesktopDialog(dialog);

    expect(recordedOptions).toHaveLength(1);
    expect(recordedOptions[0]).toMatchObject({
      multiple: true,
      directory: false,
      title: "Attach images",
    });
    expect(result).toEqual([
      {
        source: { kind: "file_uri", uri: "/tmp/one.png" },
        mimeType: "image/png",
        fileName: "one.png",
      },
      {
        source: { kind: "file_uri", uri: "/tmp/two.jpg" },
        mimeType: "image/jpeg",
        fileName: "two.jpg",
      },
    ]);
  });

  it("throws when desktop dialog API is not available", async () => {
    await expect(pickImagesWithDesktopDialog(null)).rejects.toThrow(
      "Desktop dialog API is not available.",
    );
    await expect(pickImagesWithDesktopDialog({})).rejects.toThrow(
      "Desktop dialog API is not available.",
    );
  });
});

interface FakeCameraPickerOptions {
  initialGranted: boolean;
  requestedGranted?: boolean;
  pendingResult?: ImagePickerLaunchResultLike | { code: string; message: string } | null;
  launchResult?: ImagePickerLaunchResultLike;
}

function createFakeCameraPicker(options: FakeCameraPickerOptions): {
  api: CameraImagePickerApi;
  calls: {
    requestPermission: number;
    launchOptions: Array<{ mediaTypes: string[]; quality: number }>;
  };
} {
  const calls = {
    requestPermission: 0,
    launchOptions: [] as Array<{ mediaTypes: string[]; quality: number }>,
  };

  return {
    api: {
      getCameraPermissionsAsync: async () => ({ granted: options.initialGranted }),
      requestCameraPermissionsAsync: async () => {
        calls.requestPermission += 1;
        return { granted: options.requestedGranted ?? false };
      },
      getPendingResultAsync: async () => options.pendingResult ?? null,
      launchCameraAsync: async (launchOptions) => {
        calls.launchOptions.push(launchOptions);
        return options.launchResult ?? { canceled: true, assets: null };
      },
    },
    calls,
  };
}

describe("capturePhotoWithCamera", () => {
  it("captures and normalizes a photo when camera permission is already granted", async () => {
    const { api, calls } = createFakeCameraPicker({
      initialGranted: true,
      launchResult: {
        canceled: false,
        assets: [
          {
            uri: "file:///tmp/camera-photo.jpg",
            mimeType: "image/jpeg",
            fileName: null,
          },
        ],
      },
    });

    const result = await capturePhotoWithCamera(api);

    expect(calls.requestPermission).toBe(0);
    expect(calls.launchOptions).toEqual([{ mediaTypes: ["images"], quality: 1 }]);
    expect(result).toEqual({
      status: "captured",
      assets: [
        {
          source: { kind: "file_uri", uri: "file:///tmp/camera-photo.jpg" },
          mimeType: "image/jpeg",
          fileName: null,
        },
      ],
    });
  });

  it("requests permission before launching the camera when not yet granted", async () => {
    const { api, calls } = createFakeCameraPicker({
      initialGranted: false,
      requestedGranted: true,
      launchResult: {
        canceled: false,
        assets: [
          {
            uri: "file:///tmp/camera-after-grant.jpg",
            mimeType: "image/jpeg",
            fileName: "IMG_0001.JPG",
          },
        ],
      },
    });

    const result = await capturePhotoWithCamera(api);

    expect(calls.requestPermission).toBe(1);
    expect(calls.launchOptions).toHaveLength(1);
    expect(result).toEqual({
      status: "captured",
      assets: [
        {
          source: { kind: "file_uri", uri: "file:///tmp/camera-after-grant.jpg" },
          mimeType: "image/jpeg",
          fileName: "IMG_0001.JPG",
        },
      ],
    });
  });

  it("returns permission_denied without launching the camera when permission is denied", async () => {
    const { api, calls } = createFakeCameraPicker({
      initialGranted: false,
      requestedGranted: false,
    });

    const result = await capturePhotoWithCamera(api);

    expect(calls.requestPermission).toBe(1);
    expect(calls.launchOptions).toHaveLength(0);
    expect(result).toEqual({ status: "permission_denied" });
  });

  it("returns canceled when the user dismisses the camera", async () => {
    const { api } = createFakeCameraPicker({
      initialGranted: true,
      launchResult: { canceled: true, assets: null },
    });

    expect(await capturePhotoWithCamera(api)).toEqual({ status: "canceled" });
  });

  it("recovers a pending camera result without launching a second capture", async () => {
    const { api, calls } = createFakeCameraPicker({
      initialGranted: true,
      pendingResult: {
        canceled: false,
        assets: [
          {
            uri: "file:///tmp/recovered.jpg",
            mimeType: "image/jpeg",
            fileName: null,
          },
        ],
      },
    });

    const result = await capturePhotoWithCamera(api);

    expect(calls.launchOptions).toHaveLength(0);
    expect(result).toEqual({
      status: "captured",
      assets: [
        {
          source: { kind: "file_uri", uri: "file:///tmp/recovered.jpg" },
          mimeType: "image/jpeg",
          fileName: null,
        },
      ],
    });
  });

  it("returns raw camera assets from captureCameraAssets before normalization", async () => {
    const rawAsset = {
      uri: "file:///tmp/camera-photo.heic",
      mimeType: "image/heic",
      fileName: "IMG_0002.HEIC",
      width: 4032,
      height: 3024,
    };
    const { api } = createFakeCameraPicker({
      initialGranted: true,
      launchResult: { canceled: false, assets: [rawAsset] },
    });

    const result = await captureCameraAssets(api);

    expect(result).toEqual({
      status: "captured",
      assets: [rawAsset],
    });
  });
});
