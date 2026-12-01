import { useWorkspace, useFileUrl, type PluginFilePanelProps } from "@getpaseo/plugin/client";
import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Download } from "lucide-react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { ZoomableImage } from "@/components/zoomable-viewport/image";
import { resolveFilePreviewReadTarget } from "@/file-explorer/preview-target";
import { useAppActivelyVisible } from "@/hooks/use-app-visible";
import { useFileDownload } from "@/hooks/use-file-download";
import { usePaneContext } from "@/panels/pane-context";
import { useSessionStore } from "@/stores/session-store";
import { formatFileSize } from "@/utils/format-file-size";
import { useHasWideVerticalBarRail } from "@/vertical-bar/has-rail";
import { FileHtmlPreview } from "./html-preview";
import { FilePanelLoading } from "./loading";
import { FileMarkdownPreview } from "./markdown-preview";
import { TextFilePanel, type TextFilePreviewProps } from "./source/panel";
import { FileVideoPreview } from "./video-preview";
import type { RenderingFilePanel, SourceFilePanel } from "./catalog";

/** Avoid transferring very large videos into memory just to play inline. */
const MAX_VIDEO_PREVIEW_BYTES = 100 * 1024 * 1024;

/** Source: the text file panel with no Preview, for text files no other built-in panel claims. */
function SourcePanel(props: PluginFilePanelProps) {
  return <TextFilePanel {...props} />;
}

/** Markdown: the text file panel with the rendered document as its Preview. */
function MarkdownPanel(props: PluginFilePanelProps) {
  return <TextFilePanel {...props} preview={MarkdownPreview} />;
}

/** HTML: the text file panel with the sandboxed page as its Preview. */
function HtmlPanel(props: PluginFilePanelProps) {
  return <TextFilePanel {...props} preview={HtmlPreview} />;
}

/** Shows Loading until the rendered Markdown has laid out once; later edits keep the content. */
function MarkdownPreview({ text, params, workspaceId, host }: TextFilePreviewProps) {
  const client = useSessionStore((state) => state.sessions[host.id]?.client ?? null);
  const workspaceRoot = useWorkspace(workspaceId, (workspace) => workspace.directory);
  const [rendered, setRendered] = useState(false);
  const handleLayout = useCallback(() => setRendered(true), []);
  return (
    <View style={styles.container}>
      <ScrollView style={styles.container} showsVerticalScrollIndicator>
        <View onLayout={handleLayout}>
          <FileMarkdownPreview
            source={text}
            filePath={params.path}
            workspaceRoot={workspaceRoot ?? ""}
            client={client}
            serverId={host.id}
          />
        </View>
      </ScrollView>
      {rendered ? null : <FilePanelLoading />}
    </View>
  );
}

/** The page owns its scrolling, so there is no ScrollView around it. */
function HtmlPreview({ text }: TextFilePreviewProps) {
  return (
    <View style={styles.container}>
      <FileHtmlPreview html={text} testID="file-html-preview" />
    </View>
  );
}

function ImagePanel({ file }: PluginFilePanelProps) {
  const url = useFileUrl(file);
  const { closeCurrentTab } = usePaneContext();
  // With no tab strip (the iPhone Duo's inner screen), a tap beside the image dismisses it.
  const dismissible = useHasWideVerticalBarRail(false);
  if (url.status === "loading") return <FilePanelLoading />;
  if (url.status === "error") return <FilePanelError message={url.error.message} />;
  return (
    <ZoomableImage
      uri={url.url}
      onPressOutsideContent={dismissible ? closeCurrentTab : undefined}
      testID="image-file-preview"
    />
  );
}

function VideoPanel({ file, params, workspaceId, host }: PluginFilePanelProps) {
  const { t } = useTranslation();
  const workspaceRoot = useWorkspace(workspaceId, (workspace) => workspace.directory) ?? "";
  const target = useMemo(
    () => resolveFilePreviewReadTarget({ path: params.path, workspaceRoot }),
    [params.path, workspaceRoot],
  );
  const downloadFile = useFileDownload({
    serverId: host.id,
    workspaceId,
    workspaceRoot: target?.cwd ?? workspaceRoot,
  });
  const handleDownload = useCallback(() => {
    if (target) {
      downloadFile({ fileName: file.name, path: target.path });
    }
  }, [downloadFile, file.name, target]);

  if (file.size > MAX_VIDEO_PREVIEW_BYTES) {
    return (
      <VideoPanelFallback
        message={t("panels.file.tooLargeToDisplay")}
        size={file.size}
        onDownload={target ? handleDownload : undefined}
      />
    );
  }
  return <VideoPreviewLoader file={file} onDownload={target ? handleDownload : undefined} />;
}

function VideoPreviewLoader({
  file,
  onDownload,
}: {
  file: PluginFilePanelProps["file"];
  onDownload?: () => void;
}) {
  const { t } = useTranslation();
  const url = useFileUrl(file);
  const isActive = useRetainedPanelActive();
  const isAppVisible = useAppActivelyVisible();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const handleError = useCallback(() => {
    if (url.status === "ready") {
      setFailedUrl(url.url);
    }
  }, [url]);

  if (url.status === "loading") return <FilePanelLoading />;
  if (url.status === "error") {
    return (
      <VideoPanelFallback
        message={url.error.message}
        size={file.size}
        onDownload={onDownload}
        isError
      />
    );
  }
  if (failedUrl === url.url) {
    return (
      <VideoPanelFallback
        message={t("panels.file.videoPreviewUnavailable")}
        size={file.size}
        onDownload={onDownload}
      />
    );
  }
  return (
    <FileVideoPreview
      url={url.url}
      title={file.name}
      active={isActive && isAppVisible}
      onError={handleError}
      testID="video-file-preview"
    />
  );
}

function VideoPanelFallback({
  message,
  size,
  onDownload,
  isError = false,
}: {
  message: string;
  size: number;
  onDownload?: () => void;
  isError?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.centerState}>
      <Text style={isError ? styles.errorText : styles.mutedText}>{message}</Text>
      <Text style={styles.mutedText}>{formatFileSize(size)}</Text>
      {onDownload ? (
        <Button variant="outline" leftIcon={Download} onPress={onDownload}>
          {t("workspace.fileActions.download")}
        </Button>
      ) : null}
    </View>
  );
}

function FilePanelError({ message }: { message: string }) {
  return (
    <View style={styles.centerState}>
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

const components = {
  "builtin:markdown": MarkdownPanel,
  "builtin:html": HtmlPanel,
  "builtin:image": ImagePanel,
  "builtin:video": VideoPanel,
  "builtin:source": SourcePanel,
};

export function BuiltinFilePanelView({
  panel,
  ...props
}: PluginFilePanelProps & { panel: RenderingFilePanel | SourceFilePanel }) {
  const Component = components[panel.id];
  return <Component {...props} />;
}

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  centerState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    padding: theme.spacing[4],
  },
  errorText: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
  mutedText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
}));
