import { File } from "expo-file-system";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Platform, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { WebView } from "react-native-webview";

const ORIGIN_WHITELIST = ["*"];
// Leave media-src/img-src/style-src unconstrained so WKWebView can load the sibling file://
// video and render its built-in shadow-DOM media controls, while blocking scripts and network.
const VIDEO_CSP =
  "script-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function buildVideoHtml(fileName: string): string {
  const src = escapeHtmlAttribute(fileName);
  return (
    "<!doctype html><html><head>" +
    '<meta charset="utf-8" />' +
    `<meta http-equiv="Content-Security-Policy" content="${VIDEO_CSP}" />` +
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />' +
    "<style>html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;display:flex;align-items:center;justify-content:center;overflow:hidden}video{max-width:100%;max-height:100%;width:100%;height:auto;display:block;object-fit:contain}</style>" +
    `</head><body><video controls playsinline webkit-playsinline preload="metadata" src="${src}#t=0.001"></video></body></html>`
  );
}

function splitFileUrl(url: string): { directoryUrl: string; fileName: string } | null {
  const lastSlash = url.lastIndexOf("/");
  if (lastSlash < "file://".length || lastSlash === url.length - 1) return null;
  return {
    directoryUrl: url.slice(0, lastSlash + 1),
    fileName: url.slice(lastSlash + 1),
  };
}

/**
 * Names the sibling HTML player after the attachment's id prefix so attachment GC removes it
 * alongside the video file.
 */
function buildPlayerHtmlUrl(parts: { directoryUrl: string; fileName: string }): string {
  const prefix = parts.fileName.split(".", 1)[0] || parts.fileName;
  return `${parts.directoryUrl}${prefix}.player.html`;
}

export function FileVideoPreview({
  url,
  active = true,
  onError,
  testID,
}: {
  url: string;
  title?: string;
  active?: boolean;
  onError?: () => void;
  testID?: string;
}) {
  const isIos = Platform.OS === "ios";
  const parts = useMemo(() => (url.startsWith("file:") ? splitFileUrl(url) : null), [url]);
  const html = useMemo(() => (parts ? buildVideoHtml(parts.fileName) : null), [parts]);
  const [iosPlayerUrl, setIosPlayerUrl] = useState<string | null>(null);

  // WKWebView only grants local file subresource access via loadFileURL, not loadHTMLString,
  // and loading a raw video file directly auto-enters fullscreen with an unscaled desktop viewport.
  useEffect(() => {
    if (!isIos || !parts || !html) {
      setIosPlayerUrl(null);
      return;
    }
    const playerUrl = buildPlayerHtmlUrl(parts);
    try {
      new File(playerUrl).write(html);
      setIosPlayerUrl(playerUrl);
    } catch {
      onError?.();
    }
  }, [html, isIos, onError, parts]);

  const source = useMemo(() => {
    if (!parts || !html) return null;
    if (isIos) return iosPlayerUrl ? { uri: iosPlayerUrl } : null;
    return { html, baseUrl: parts.directoryUrl };
  }, [html, iosPlayerUrl, isIos, parts]);

  const allowVideo = useCallback(
    (request: { url: string }) => {
      if (!parts) return false;
      if (isIos) return request.url === iosPlayerUrl || request.url === url;
      return (
        request.url === parts.directoryUrl || request.url === "about:blank" || request.url === url
      );
    },
    [iosPlayerUrl, isIos, parts, url],
  );

  if (!parts) return null;
  if (!active || !source) return <View style={styles.container} />;

  return (
    <View style={styles.container}>
      <WebView
        key={isIos ? iosPlayerUrl : url}
        testID={testID}
        style={styles.webview}
        source={source}
        originWhitelist={ORIGIN_WHITELIST}
        onShouldStartLoadWithRequest={allowVideo}
        onError={onError}
        onHttpError={onError}
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        scrollEnabled={false}
        bounces={false}
        // WebKit's built-in HTML5 <video controls> shadow DOM requires JS enabled; CSP blocks page scripts.
        javaScriptEnabled
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        domStorageEnabled={false}
        thirdPartyCookiesEnabled={false}
        cacheEnabled={false}
        incognito
        allowFileAccess
        allowFileAccessFromFileURLs
        allowUniversalAccessFromFileURLs={false}
        allowingReadAccessToURL={parts.directoryUrl}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    minHeight: 0,
    backgroundColor: theme.colors.surface0,
  },
  webview: {
    flex: 1,
    backgroundColor: "transparent",
  },
}));
