import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EnrichedMarkdownText } from "react-native-enriched-markdown";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PENDING_MARKDOWN_LINK } from "@/agent-stream/text-reveal";
import { applyRootUiFont } from "@/appearance/apply-root-font";
import { i18n } from "@/i18n/i18next";
import { lightTheme } from "@/styles/theme";
import { resetWebsiteFaviconCacheForTests } from "./link-favicon.web";
import { WEB_RENDERERS } from "./renderers.web";
import { prepareMarkdownSource } from "./source";
import { createMarkdownStyles } from "./styles";

const Link = WEB_RENDERERS.link;
const LINK_TEXT = "src/index.ts";
const TEST_MD4C_FLAGS = { latexMath: true, hardSoftBreaks: true, admonitions: true };
const PENDING_TEST_LINK = { url: PENDING_MARKDOWN_LINK, sourceType: "markdown" as const };
const PENDING_TEST_ANCHOR_PROPS = {
  href: PENDING_MARKDOWN_LINK,
  style: { color: "rgb(21, 128, 61)" },
};

let root: Root;
let container: HTMLDivElement;

beforeEach(async () => {
  resetWebsiteFaviconCacheForTests();
  await i18n.changeLanguage("en");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function anchorPropsFor(url: string) {
  return { href: url };
}

function renderAnchor(link: { url: string; sourceType?: "markdown" | "text" | "inline-code" }) {
  if (!Link) {
    throw new Error("Expected a web link renderer");
  }
  const anchorProps = anchorPropsFor(link.url);
  const client = new QueryClient();
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <Link link={link} anchorProps={anchorProps}>
          {LINK_TEXT}
        </Link>
      </QueryClientProvider>,
    ),
  );
  const anchor = container.querySelector("a");
  if (!anchor) {
    throw new Error("Expected a rendered link");
  }
  return anchor;
}

it("marks a link it recognized from a path for selection copy", () => {
  const anchor = renderAnchor({ url: LINK_TEXT, sourceType: "text" });
  expect(anchor.getAttribute("href")).toBe(LINK_TEXT);
  expect(anchor.getAttribute("data-paseo-markdown-recognized-link")).toBe("true");
});

it("leaves an authored link wrapped", () => {
  const anchor = renderAnchor({ url: "https://example.test/doc", sourceType: "markdown" });
  expect(anchor.hasAttribute("data-paseo-markdown-recognized-link")).toBe(false);
});

it("renders a pending streaming link with link styling and without an anchor", () => {
  if (!Link) {
    throw new Error("Expected a web link renderer");
  }
  const client = new QueryClient();
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <Link link={PENDING_TEST_LINK} anchorProps={PENDING_TEST_ANCHOR_PROPS}>
          Streaming label
        </Link>
      </QueryClientProvider>,
    ),
  );
  expect(container.querySelector("a")).toBeNull();
  const pending = container.querySelector<HTMLElement>('[data-paseo-pending-link="true"]');
  expect(pending?.textContent).toBe("Streaming label");
  expect(pending?.style.color).toBe("rgb(21, 128, 61)");
});

it("renders <br> inside GFM table cells as a line break without splitting the row", async () => {
  const source = [
    "| Model | Prefill | TTFT |",
    "| --- | ---: | ---: |",
    "| `dealignai` | **7,451 t/s** (`tp2a`)<br>1,799 t/s (`tp2b`) | **0.23–0.25 s** |",
  ].join("\n");
  const prepared = prepareMarkdownSource(source);
  const { markdownStyle } = createMarkdownStyles(lightTheme, { blockGap: 16 });
  act(() => {
    root.render(
      <EnrichedMarkdownText
        markdown={prepared.render()}
        markdownStyle={markdownStyle}
        flavor="github"
        md4cFlags={TEST_MD4C_FLAGS}
        linkRecognition={prepared.linkRecognition}
      />,
    );
  });
  await vi.waitFor(() => {
    expect(container.querySelectorAll("tbody tr")).toHaveLength(1);
  });
  const rows = container.querySelectorAll("tbody tr");
  const cells = rows[0]!.querySelectorAll("td");
  expect(cells).toHaveLength(3);
  expect(cells[1]!.querySelectorAll("br")).toHaveLength(1);
  expect(cells[1]!.textContent).toBe("7,451 t/s (tp2a)1,799 t/s (tp2b)");
  expect(cells[2]!.textContent).toBe("0.23–0.25 s");
});

it("renders piecewise cases with a tall left brace and left-aligned columns", async () => {
  const source =
    "$$p_{\\text{headrest}} = \\begin{cases} \\text{clamp}_{6..100}(\\text{round}(-3.17 + 146.27x + T)) & 210^\\circ \\le \\phi \\le 310^\\circ \\\\ 100 & \\text{otherwise} \\end{cases}$$";
  const prepared = prepareMarkdownSource(source);
  const { markdownStyle } = createMarkdownStyles(lightTheme, { blockGap: 16 });
  // Exercise the app's high-specificity #root UI font rule to confirm it never overrides KaTeX fonts.
  container.id = "root";
  applyRootUiFont(lightTheme.fontFamily.ui);
  try {
    act(() => {
      root.render(
        <EnrichedMarkdownText
          markdown={prepared.render()}
          markdownStyle={markdownStyle}
          flavor="github"
          md4cFlags={TEST_MD4C_FLAGS}
          linkRecognition={prepared.linkRecognition}
        />,
      );
    });
    await vi.waitFor(() => {
      expect(container.querySelector(".katex-display")).not.toBeNull();
    });
    await document.fonts.ready;

    expect(document.getElementById("enrm-katex-styles")).not.toBeNull();

    const katexRoot = container.querySelector<HTMLElement>(".katex");
    if (!katexRoot) {
      throw new Error("Expected rendered .katex container");
    }
    expect(getComputedStyle(katexRoot).fontFamily).toContain("KaTeX_Main");

    // KaTeX HTML renders the stretchy brace with a multi-size glyph taller than a single line.
    const brace = container.querySelector<HTMLElement>(
      ".delimsizing, .delim-size1, .delim-size2, .delim-size3, .delim-size4, .delimsizinginner",
    );
    const identifier = container.querySelector<HTMLElement>(".mathnormal");
    if (!brace || !identifier) {
      throw new Error("Expected rendered KaTeX brace and identifier");
    }
    expect(getComputedStyle(brace).fontFamily).toContain("KaTeX_Size");
    expect(brace.getBoundingClientRect().height).toBeGreaterThan(
      identifier.getBoundingClientRect().height * 1.5,
    );

    // Both columns of \begin{cases} stay left-aligned rather than centered.
    const colAlignLeft = container.querySelectorAll(".col-align-l");
    expect(colAlignLeft).toHaveLength(2);
    for (const col of colAlignLeft) {
      const rows = Array.from(col.querySelectorAll<HTMLElement>(".mord")).filter((el) =>
        ["100", "otherwise"].includes(el.textContent?.trim() ?? ""),
      );
      expect(rows.length).toBeGreaterThan(0);
      const colLeft = col.getBoundingClientRect().left;
      const rowLeft = rows[0]!.getBoundingClientRect().left;
      expect(Math.abs(rowLeft - colLeft)).toBeLessThan(2);
    }
  } finally {
    document.getElementById("paseo-ui-font")?.remove();
  }
});

it("renders an inline favicon for public website links and omits it for workspace paths", () => {
  const webAnchor = renderAnchor({
    url: "https://github.com/getpaseo/paseo",
    sourceType: "markdown",
  });
  const wrapper = webAnchor.querySelector('[data-paseo-link-favicon="true"]');
  expect(wrapper).not.toBeNull();
  expect(wrapper?.getAttribute("data-paseo-markdown-ignore")).toBe("true");
  expect(wrapper?.getAttribute("aria-hidden")).toBe("true");
  const img = wrapper?.querySelector("img");
  expect(img?.getAttribute("src")).toBe(
    "https://www.google.com/s2/favicons?domain=github.com&sz=64",
  );
  expect(webAnchor.textContent).toBe(LINK_TEXT);

  const pathAnchor = renderAnchor({ url: "src/index.ts", sourceType: "text" });
  expect(pathAnchor.querySelector('[data-paseo-link-favicon="true"]')).toBeNull();
});

it("renders the fallback globe for local hosts and on favicon load error", () => {
  const localAnchor = renderAnchor({
    url: "http://localhost:3000/dashboard",
    sourceType: "markdown",
  });
  const localWrapper = localAnchor.querySelector('[data-paseo-link-favicon="true"]');
  expect(localWrapper).not.toBeNull();
  expect(localWrapper?.querySelector("img")).toBeNull();
  expect(localWrapper?.querySelector('[data-paseo-link-favicon-fallback="true"]')).not.toBeNull();

  const publicAnchor = renderAnchor({ url: "https://example.com/guide", sourceType: "markdown" });
  const publicImg = publicAnchor.querySelector('[data-paseo-link-favicon="true"] img');
  expect(publicImg).not.toBeNull();
  act(() => {
    publicImg!.dispatchEvent(new Event("error"));
  });
  expect(publicAnchor.querySelector('[data-paseo-link-favicon="true"] img')).toBeNull();
  expect(publicAnchor.querySelector('[data-paseo-link-favicon-fallback="true"]')).not.toBeNull();
});

it("skips favicons on linked images such as review badges", async () => {
  const badge =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=";
  const source = `[![CI](${badge})](https://github.com/getpaseo/paseo) [Repo](https://github.com/getpaseo/paseo)`;
  const prepared = prepareMarkdownSource(source);
  const { markdownStyle } = createMarkdownStyles(lightTheme, { blockGap: 16 });
  const client = new QueryClient();
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <EnrichedMarkdownText
          markdown={prepared.render()}
          markdownStyle={markdownStyle}
          flavor="github"
          md4cFlags={TEST_MD4C_FLAGS}
          linkRecognition={prepared.linkRecognition}
          renderers={WEB_RENDERERS}
        />
      </QueryClientProvider>,
    );
  });
  await vi.waitFor(() => {
    expect(container.querySelectorAll("a")).toHaveLength(2);
  });
  const anchors = Array.from(container.querySelectorAll("a"));
  expect(anchors[0]!.querySelector('[data-paseo-link-favicon="true"]')).toBeNull();
  expect(anchors[1]!.querySelector('[data-paseo-link-favicon="true"]')).not.toBeNull();
});

it("keeps a website favicon on the same line as the start of its link text when wrapping", async () => {
  container.style.width = "340px";
  const source =
    "Check this long intro sentence before browsing https://news.ycombinator.com directly.";
  const prepared = prepareMarkdownSource(source);
  const { markdownStyle } = createMarkdownStyles(lightTheme, { blockGap: 16 });
  const client = new QueryClient();
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <EnrichedMarkdownText
          markdown={prepared.render()}
          markdownStyle={markdownStyle}
          flavor="github"
          md4cFlags={TEST_MD4C_FLAGS}
          linkRecognition={prepared.linkRecognition}
          renderers={WEB_RENDERERS}
        />
      </QueryClientProvider>,
    );
  });
  await vi.waitFor(() => {
    expect(container.querySelectorAll("a")).toHaveLength(1);
  });
  const anchor = container.querySelector("a")!;
  const favicon = anchor.querySelector<HTMLElement>('[data-paseo-link-favicon="true"]')!;
  const textNode = Array.from(anchor.querySelectorAll("span"))
    .flatMap((el) => Array.from(el.childNodes))
    .find(
      (node) => node.nodeType === Node.TEXT_NODE && (node.textContent?.trim().length ?? 0) > 0,
    )!;
  const range = document.createRange();
  range.setStart(textNode, 0);
  range.setEnd(textNode, 1);
  const firstCharRect = range.getBoundingClientRect();
  const faviconRect = favicon.getBoundingClientRect();
  expect(Math.abs(faviconRect.top - firstCharRect.top)).toBeLessThan(8);
});
