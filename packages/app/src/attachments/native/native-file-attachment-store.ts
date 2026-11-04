import { createExpoAttachmentFileSystem } from "@/attachments/attachment-file-system";
import { createLocalFileAttachmentStore } from "@/attachments/local-file-attachment-store";

export function createNativeFileAttachmentStore() {
  return createLocalFileAttachmentStore({
    storageType: "native-file",
    baseDirectoryName: "paseo-native-attachments",
    fileSystem: createExpoAttachmentFileSystem(),
  });
}
