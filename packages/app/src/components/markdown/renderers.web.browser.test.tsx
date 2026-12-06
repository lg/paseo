import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EnrichedMarkdownText } from "react-native-enriched-markdown";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import { lightTheme } from "@/styles/theme";
import { WEB_RENDERERS } from "./renderers.web";
import { prepareMarkdownSource } from "./source";
import { createMarkdownStyles } from "./styles";

const Link = WEB_RENDERERS.link;
const LINK_TEXT = "src/index.ts";
const TEST_MD4C_FLAGS = { latexMath: true, hardSoftBreaks: true, admonitions: true };

let root: Root;
let container: HTMLDivElement;

beforeEach(async () => {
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
