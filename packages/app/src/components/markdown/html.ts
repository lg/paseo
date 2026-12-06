import { Parser } from "htmlparser2";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";
import { decodeString } from "micromark-util-decode-string";
import type { Nodes } from "mdast";

// U+2028 breaks a table cell into lines without inserting a literal newline that would split the
// GFM row; surrounding ASCII spaces keep flanking emphasis, autolinks and path patterns intact.
export const TABLE_LINE_BREAK = " \u2028 ";

const ATTRIBUTE = String.raw`\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>\x60]+|'[^']*'|"[^"]*"))?`;
const TAG = String.raw`<(?:[A-Za-z][A-Za-z0-9-]*(?:${ATTRIBUTE})*\s*\/?|\/[A-Za-z][A-Za-z0-9-]*\s*)>`;
const HTML = new RegExp(
  String.raw`(?<!\\)(?:<!--[\s\S]*?-->|<code\b[^>]*>[\s\S]*?<\/code\s*>|<summary\b[^>]*>[\s\S]*?<\/summary\s*>|${TAG})`,
  "gi",
);
const BLOCK_TAGS = new Set([
  "div",
  "p",
  "table",
  "tr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "section",
  "article",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
]);
const EMPHASIS: Readonly<Record<string, string>> = { b: "**", strong: "**", i: "*", em: "*" };

/** Convert comment HTML to Markdown while preserving the original spelling of code. */
export function normalizeMarkdownHtml(source: string, inTableCell = false): string {
  if (!source.includes("<")) return source;
  const htmlRanges: { start: number; end: number; cellStart?: number; cellEnd?: number }[] = [];
  function tableCellBounds(start: number, end: number): { start: number; end: number } {
    const innerStart = source[start] === "|" ? start + 1 : start;
    const innerEnd =
      end > innerStart && source[end - 1] === "|" && source[end - 2] !== "\\" ? end - 1 : end;
    return { start: innerStart, end: innerEnd };
  }
  function findHtml(node: Nodes, cell?: { start: number; end: number }) {
    if (node.type === "html" && node.position) {
      htmlRanges.push({
        start: node.position.start.offset!,
        end: node.position.end.offset!,
        cellStart: cell?.start,
        cellEnd: cell?.end,
      });
    } else if ("children" in node) {
      const nextCell =
        node.type === "tableCell" &&
        node.position?.start.offset !== undefined &&
        node.position?.end.offset !== undefined
          ? tableCellBounds(node.position.start.offset, node.position.end.offset)
          : cell;
      node.children.forEach((child) => findHtml(child, nextCell));
    }
  }
  findHtml(
    fromMarkdown(source, {
      extensions: [gfmTable()],
      mdastExtensions: [gfmTableFromMarkdown()],
    }),
    inTableCell ? { start: 0, end: source.length } : undefined,
  );
  const codeRanges: { start: number; end: number }[] = [];
  // Disable HTML parsing so code inside <details> remains visible to the Markdown parser.
  const tree = fromMarkdown(source, {
    extensions: [gfmTable(), { disable: { null: ["htmlFlow", "htmlText"] } }],
    mdastExtensions: [gfmTableFromMarkdown()],
  });
  function protectCode(node: Nodes) {
    if (node.type === "code" || node.type === "inlineCode") {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined) codeRanges.push({ start, end });
    } else if ("children" in node) node.children.forEach(protectCode);
  }
  protectCode(tree);
  const links: (string | undefined)[] = [];
  let previousTag: { name: string; end: number } | null = null;
  const convert = (raw: string, offset: number, cellStart?: number, cellEnd?: number): string => {
    if (codeRanges.some(({ start, end }) => offset >= start && offset < end)) return raw;
    if (raw.startsWith("<!--")) return "";
    const isTableCell = cellEnd !== undefined;
    const scopeStart = cellStart ?? 0;
    const scopeEnd = cellEnd ?? source.length;
    const summary = /^<summary\b[^>]*>([\s\S]*?)<\/summary\s*>$/i.exec(raw);
    if (summary) {
      return markdownSummary(summary[1], source.slice(offset + raw.length, scopeEnd), isTableCell);
    }
    const code = /^<code\b[^>]*>([\s\S]*?)<\/code\s*>$/i.exec(raw);
    if (code) return markdownCode(code[1], isTableCell);
    const closing = raw.startsWith("</");
    const name = /^<\/?([\w-]+)/.exec(raw)?.[1].toLowerCase() ?? "";
    // Each gap is inspected once, rather than searching the complete prefix
    // for a preceding tag on every table row or nested block.
    const startsAfterBoundary =
      previousTag && previousTag.end >= scopeStart
        ? BLOCK_TAGS.has(previousTag.name) && /^\s*$/.test(source.slice(previousTag.end, offset))
        : /^\s*$/.test(source.slice(scopeStart, offset));
    previousTag = { name, end: offset + raw.length };
    if (EMPHASIS[name]) return EMPHASIS[name];
    const boundary = layoutBoundary(
      name,
      source,
      raw,
      offset,
      closing,
      startsAfterBoundary,
      scopeStart,
      scopeEnd,
      isTableCell,
    );
    if (boundary !== null) return boundary;
    if (name === "a") return markdownAnchor(raw, closing, links, isTableCell);
    if (name === "img" && !closing) return markdownImage(raw, isTableCell);
    return "";
  };
  let result = "";
  let cursor = 0;
  for (const range of htmlRanges) {
    if (range.start < cursor) continue;
    result += source.slice(cursor, range.start);
    const scopeEnd = range.cellEnd ?? source.length;
    // Inline HTML code has separate opening/closing AST nodes. Convert the pair
    // together so its contents keep backslashes and get a safe backtick delimiter.
    const paired = /^<(code|summary)\b[^>]*>[\s\S]*?<\/\1\s*>/i.exec(
      source.slice(range.start, scopeEnd),
    );
    const end = paired ? Math.max(range.end, range.start + paired[0].length) : range.end;
    result += source
      .slice(range.start, end)
      .replace(HTML, (raw, offset) =>
        convert(raw, range.start + offset, range.cellStart, range.cellEnd),
      );
    cursor = end;
  }
  return result + source.slice(cursor);
}

function attributes(tag: string): Record<string, string> {
  let result: Record<string, string> = {};
  const parser = new Parser({
    onopentag: (_name, value) => {
      result = value;
    },
  });
  parser.end(tag);
  return result;
}

function markdownUrl(url: string, inTableCell = false): string {
  return url.replace(inTableCell ? /[<>|\r\n]/g : /[<>\r\n]/g, (character) =>
    encodeURIComponent(character),
  );
}

function inlineCode(content: string): string {
  const runs = content.match(/`+/g) ?? [];
  const marker = "`".repeat(Math.max(0, ...runs.map((run) => run.length)) + 1);
  const padding = content.startsWith("`") || content.endsWith("`") ? " " : "";
  return `${marker}${padding}${content}${padding}${marker}`;
}

function markdownAnchor(
  raw: string,
  closing: boolean,
  links: (string | undefined)[],
  inTableCell: boolean,
): string {
  if (closing) {
    const href = links.pop();
    return href === undefined ? "" : `](<${markdownUrl(href, inTableCell)}>)`;
  }
  const { href } = attributes(raw);
  links.push(href);
  return href === undefined ? "" : "[";
}

function blockBoundary(
  source: string,
  raw: string,
  offset: number,
  closing: boolean,
  startsAfterBoundary: boolean,
  scopeEnd: number,
  inTableCell: boolean,
): string {
  const following = source.slice(offset + raw.length, scopeEnd);
  if (closing) {
    if (/^\s*$/.test(following) || (!inTableCell && following.startsWith("\n\n"))) return "";
    const nextClosingTag = /^\s*<\/([\w-]+)/.exec(following);
    if (nextClosingTag && BLOCK_TAGS.has(nextClosingTag[1].toLowerCase())) return "";
  } else if (startsAfterBoundary) {
    return "";
  }
  return inTableCell ? TABLE_LINE_BREAK : "\n\n";
}

function markdownSummary(innerHtml: string, following: string, inTableCell: boolean): string {
  const title = normalizeMarkdownHtml(innerHtml, inTableCell).trim();
  // A summary is one bold paragraph, even when its HTML title uses headings
  // or several block wrappers. Slice AST blocks so inline code stays literal.
  const inline = fromMarkdown(title)
    .children.map(({ position }) => title.slice(position!.start.offset!, position!.end.offset!))
    .join(" ");
  if (inTableCell) {
    return /^\s*$/.test(following) ? `**${inline}**` : `**${inline}**${TABLE_LINE_BREAK}`;
  }
  return `**${inline}**\n\n`;
}

function markdownCode(innerHtml: string, inTableCell: boolean): string {
  let content = innerHtml.replace(/&(?:#(?:[xX][\da-fA-F]+|\d+)|[a-zA-Z][a-zA-Z\d]+);/g, (entity) =>
    decodeString(entity),
  );
  if (inTableCell) {
    content = content.replace(/[\r\n]+/g, " ");
  }
  return inlineCode(content);
}

function markdownImage(raw: string, inTableCell: boolean): string {
  const { src, alt = "" } = attributes(raw);
  const escapedAlt = alt.replace(inTableCell ? /[[\]\\|]/g : /[[\]\\]/g, "\\$&");
  return src ? `![${escapedAlt}](<${markdownUrl(src, inTableCell)}>)` : escapedAlt;
}

function layoutBoundary(
  name: string,
  source: string,
  raw: string,
  offset: number,
  closing: boolean,
  startsAfterBoundary: boolean,
  scopeStart: number,
  scopeEnd: number,
  inTableCell: boolean,
): string | null {
  if (name === "br") {
    if (closing) return "";
    return inTableCell ? TABLE_LINE_BREAK : "  \n";
  }
  if (name === "summary") {
    if (!closing) return "**";
    return inTableCell ? `**${TABLE_LINE_BREAK}` : "**\n\n";
  }
  if (name === "details") {
    const atEdge = closing
      ? /^\s*$/.test(source.slice(offset + raw.length, scopeEnd))
      : /^\s*$/.test(source.slice(scopeStart, offset));
    if (atEdge) return "";
    return inTableCell ? TABLE_LINE_BREAK : "\n\n";
  }
  if (BLOCK_TAGS.has(name)) {
    return blockBoundary(source, raw, offset, closing, startsAfterBoundary, scopeEnd, inTableCell);
  }
  if ((name === "td" || name === "th") && closing)
    return /^<t[dh]\b/i.test(source.slice(offset + raw.length, scopeEnd)) ? " " : "";
  return null;
}
