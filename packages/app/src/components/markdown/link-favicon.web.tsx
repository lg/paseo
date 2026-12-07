import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  useCallback,
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { withUnistyles } from "react-native-unistyles";
import { MARKDOWN_COPY_IGNORE_ATTRIBUTE } from "@/assistant-selection-copy/markup";
import type { Theme } from "@/styles/theme";

type FaviconStatus = "loading" | "loaded" | "error";

const MAX_CACHE_ENTRIES = 512;
const faviconStatusCache = new Map<string, Exclude<FaviconStatus, "loading">>();

function rememberFaviconStatus(url: string, status: Exclude<FaviconStatus, "loading">): void {
  if (faviconStatusCache.size >= MAX_CACHE_ENTRIES && !faviconStatusCache.has(url)) {
    const oldest = faviconStatusCache.keys().next().value;
    if (oldest !== undefined) faviconStatusCache.delete(oldest);
  }
  faviconStatusCache.set(url, status);
}

/** Test-only helper to clear the in-memory favicon load cache. */
export function resetWebsiteFaviconCacheForTests(): void {
  faviconStatusCache.clear();
}

const WRAPPER_STYLE: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "0.82em",
  height: "0.82em",
  marginLeft: "0.1em",
  marginRight: "0.2em",
  verticalAlign: "-0.01em",
  flexShrink: 0,
  position: "relative",
  borderRadius: "2.5px",
  overflow: "hidden",
  userSelect: "none",
  WebkitUserSelect: "none",
};

const ICON_IMAGE_STYLE: CSSProperties = {
  position: "absolute",
  inset: 0,
  margin: "auto",
  width: "100%",
  height: "100%",
  objectFit: "contain",
  objectPosition: "center",
  display: "block",
  borderRadius: "2px",
};

const HIDDEN_IMAGE_STYLE: CSSProperties = {
  ...ICON_IMAGE_STYLE,
  opacity: 0,
};

const GLOBE_SVG_STYLE: CSSProperties = {
  width: "100%",
  height: "100%",
  display: "block",
};

function FallbackGlobeSvg({ color }: { color: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={GLOBE_SVG_STYLE}
      data-paseo-link-favicon-fallback="true"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
      <path d="M2 12h20" />
    </svg>
  );
}

const ThemedFallbackGlobe = withUnistyles(FallbackGlobeSvg);
const globeColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

/**
 * Inline favicon rendered at the leading edge of a website Markdown link.
 * Shows a theme-matched fallback globe while loading, on load failure, or for
 * non-public/local hosts where `faviconUrl` is null.
 */
export function WebsiteLinkFavicon({ faviconUrl }: { faviconUrl: string | null }) {
  const [status, setStatus] = useState<FaviconStatus>(() => {
    if (!faviconUrl) return "error";
    return faviconStatusCache.get(faviconUrl) ?? "loading";
  });

  useEffect(() => {
    if (!faviconUrl) {
      setStatus("error");
      return;
    }
    setStatus(faviconStatusCache.get(faviconUrl) ?? "loading");
  }, [faviconUrl]);

  const handleLoad = useCallback(
    (event: SyntheticEvent<HTMLImageElement>) => {
      if (!faviconUrl) return;
      const loaded = event.currentTarget.naturalWidth > 0 && event.currentTarget.naturalHeight > 0;
      const next = loaded ? "loaded" : "error";
      rememberFaviconStatus(faviconUrl, next);
      setStatus(next);
    },
    [faviconUrl],
  );

  const handleError = useCallback(() => {
    if (!faviconUrl) return;
    rememberFaviconStatus(faviconUrl, "error");
    setStatus("error");
  }, [faviconUrl]);

  const showImage = Boolean(faviconUrl) && status !== "error";
  const showFallback = !showImage || status !== "loaded";

  return (
    <span
      {...{ [MARKDOWN_COPY_IGNORE_ATTRIBUTE]: "true" }}
      data-paseo-link-favicon="true"
      aria-hidden="true"
      style={WRAPPER_STYLE}
    >
      {showFallback ? <ThemedFallbackGlobe uniProps={globeColor} /> : null}
      {showImage && faviconUrl ? (
        <img
          src={faviconUrl}
          alt=""
          decoding="async"
          loading="eager"
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={handleLoad}
          onError={handleError}
          style={status === "loaded" ? ICON_IMAGE_STYLE : HIDDEN_IMAGE_STYLE}
        />
      ) : null}
    </span>
  );
}

const GLUE_STYLE: CSSProperties = { whiteSpace: "nowrap" };
const MAX_GLUED_PREFIX = 12;

function splitGluedPrefix(text: string): [string, string] | null {
  const match = text.match(/^\s*\S+/);
  if (!match) return null;
  const prefix = match[0].slice(0, MAX_GLUED_PREFIX);
  return [prefix, text.slice(prefix.length)];
}

interface MarkdownAstLikeNode {
  type?: string;
  content?: string;
  children?: MarkdownAstLikeNode[];
}

/**
 * Keeps the leading favicon attached to the start of the link text so browsers
 * never strand the icon alone at the end of a line before wrapping the link.
 */
export function renderLinkChildrenWithFavicon(
  faviconUrl: string | null,
  children: ReactNode,
): ReactNode {
  const favicon = <WebsiteLinkFavicon faviconUrl={faviconUrl} />;
  const list = Children.toArray(children);
  if (list.length === 0) return favicon;

  const first = list[0];
  const tail = list.slice(1);

  if (typeof first === "string") {
    const split = splitGluedPrefix(first);
    if (split) {
      const [prefix, rest] = split;
      return (
        <>
          <span style={GLUE_STYLE}>
            {favicon}
            {prefix}
          </span>
          {rest}
          {tail}
        </>
      );
    }
  }

  if (isValidElement(first)) {
    const element = first as ReactElement<{ node?: MarkdownAstLikeNode }>;
    const node = element.props?.node;
    if (node?.type === "Text" && typeof node.content === "string") {
      const split = splitGluedPrefix(node.content);
      if (split) {
        const [prefix, rest] = split;
        return (
          <>
            <span style={GLUE_STYLE}>
              {favicon}
              {cloneElement(element, { node: { ...node, content: prefix } })}
            </span>
            {rest ? (
              <Fragment>{cloneElement(element, { node: { ...node, content: rest } })}</Fragment>
            ) : null}
            {tail}
          </>
        );
      }
    }
    if (
      node?.type === "Code" &&
      typeof node.content === "string" &&
      node.content.length <= 28 &&
      !/\s/.test(node.content)
    ) {
      return (
        <>
          <span style={GLUE_STYLE}>
            {favicon}
            {first}
          </span>
          {tail}
        </>
      );
    }
  }

  return (
    <>
      {favicon}
      {children}
    </>
  );
}

function astContainsImage(node: MarkdownAstLikeNode | undefined): boolean {
  if (!node) return false;
  if (node.type === "Image") return true;
  return Boolean(node.children?.some((child) => astContainsImage(child)));
}

/**
 * Returns true if the rendered link children include an image (e.g. a review badge
 * `[![CI](badge.svg)](https://...)`), in which case a leading favicon would be redundant.
 */
export function linkChildrenContainImage(children: ReactNode): boolean {
  let found = false;
  Children.forEach(children, (child) => {
    if (found || !isValidElement(child)) return;
    if (child.type === "img") {
      found = true;
      return;
    }
    const props = child.props as { node?: MarkdownAstLikeNode; children?: ReactNode };
    if (astContainsImage(props.node)) {
      found = true;
      return;
    }
    if (props.children !== undefined && linkChildrenContainImage(props.children)) {
      found = true;
    }
  });
  return found;
}
