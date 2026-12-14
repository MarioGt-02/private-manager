/**
 * Lightweight, zero-dependency Markdown utilities for Object Reference Notes:
 *   1. htmlToMarkdown — turns pasted rich HTML (ChatGPT/Gemini/webpages) into clean Markdown.
 *   2. parseMarkdownBlocks / parseInlineTokens — safe AST parser (no raw HTML injection).
 */

export const REFERENCE_NOTE_MAX_LENGTH = 20000;

export function isSafeLinkUrl(url: string): boolean {
  const trimmed = url.trim();
  return /^(?:https?:\/\/|mailto:)/i.test(trimmed);
}

export function shouldCollapseReferenceNote(markdown: string): boolean {
  const trimmed = markdown.trim();
  if (!trimmed) return false;
  return trimmed.length > 360 || trimmed.split("\n").length > 8;
}

export function hasRichHtmlStructure(html: string): boolean {
  return /<(?:h[1-6]|ul|ol|li|strong|b|em|i|blockquote|pre|code|table|hr|p|br|a|div|section|article)\b/i.test(html);
}

/* -------------------------------------------------------------------------- */
/* HTML -> Markdown (pure TypeScript tokenizer + tree builder, browser & Node) */
/* -------------------------------------------------------------------------- */

type HtmlNode =
  | { kind: "text"; text: string }
  | { kind: "element"; tag: string; attrs: Record<string, string>; children: HtmlNode[] };

const VOID_TAGS = new Set(["br", "hr", "img", "input", "meta", "link", "area", "base", "col", "embed", "param", "source", "track", "wbr"]);
const IGNORED_TAGS = new Set(["script", "style", "noscript", "svg", "head", "title", "meta", "link", "iframe", "object", "embed", "button"]);
const BLOCK_CONTAINERS = new Set(["div", "section", "article", "main", "header", "footer", "aside", "nav", "figure", "figcaption"]);

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    nbsp: " ",
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    mdash: "—",
    ndash: "–",
    hellip: "…",
    bull: "•",
    middot: "·",
    lsquo: "‘",
    rsquo: "’",
    ldquo: "“",
    rdquo: "”",
  };
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return named[entity.toLowerCase()] ?? full;
  });
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

function parseHtmlTree(html: string): HtmlNode[] {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!DOCTYPE[^>]*>/gi, "");

  const root: HtmlNode & { kind: "element" } = { kind: "element", tag: "root", attrs: {}, children: [] };
  const stack: (HtmlNode & { kind: "element" })[] = [root];

  const tokenRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>|([^<]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(cleaned)) !== null) {
    const current = stack[stack.length - 1];
    if (match[3] !== undefined) {
      current.children.push({ kind: "text", text: decodeHtmlEntities(match[3]) });
      continue;
    }
    const rawToken = match[0];
    const tag = match[1].toLowerCase();
    const isClosing = rawToken.startsWith("</");
    const isSelfClosing = rawToken.endsWith("/>") || VOID_TAGS.has(tag);

    if (isClosing) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    // Auto-close implicit list items when a sibling <li> starts.
    if (tag === "li" && current.tag === "li") {
      stack.pop();
    }
    if (tag === "p" && current.tag === "p") {
      stack.pop();
    }

    const node: HtmlNode & { kind: "element" } = {
      kind: "element",
      tag,
      attrs: parseAttributes(match[2] ?? ""),
      children: [],
    };
    stack[stack.length - 1].children.push(node);
    if (!isSelfClosing) {
      stack.push(node);
    }
  }

  return root.children;
}

function rawText(nodes: HtmlNode[]): string {
  return nodes
    .map((node) => {
      if (node.kind === "text") return node.text;
      if (IGNORED_TAGS.has(node.tag)) return "";
      if (node.tag === "br") return "\n";
      return rawText(node.children);
    })
    .join("");
}

function wrapInline(content: string, marker: string): string {
  if (!content.trim()) return content;
  const leading = content.match(/^\s*/)?.[0] ?? "";
  const trailing = content.match(/\s*$/)?.[0] ?? "";
  const core = content.slice(leading.length, content.length - trailing.length);
  if (!core) return content;
  return `${leading}${marker}${core}${marker}${trailing}`;
}

interface ConvertContext {
  listDepth: number;
  inPre: boolean;
}

function convertNodes(nodes: HtmlNode[], ctx: ConvertContext): string {
  return nodes.map((node) => convertNode(node, ctx)).join("");
}

function convertList(node: HtmlNode & { kind: "element" }, ordered: boolean, ctx: ConvertContext): string {
  const indent = "  ".repeat(ctx.listDepth);
  let index = Number.parseInt(node.attrs.start ?? "1", 10);
  if (!Number.isFinite(index) || index < 1) index = 1;

  const lines: string[] = [];
  for (const child of node.children) {
    if (child.kind !== "element" || child.tag !== "li") continue;
    const prefix = ordered ? `${index++}. ` : "- ";
    const parts: string[] = [];
    const nestedLists: string[] = [];

    for (const itemChild of child.children) {
      if (itemChild.kind === "element" && (itemChild.tag === "ul" || itemChild.tag === "ol")) {
        nestedLists.push(convertList(itemChild, itemChild.tag === "ol", { ...ctx, listDepth: ctx.listDepth + 1 }));
      } else {
        parts.push(convertNode(itemChild, ctx));
      }
    }

    const body = parts
      .join("")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .split("\n")
      .map((line, i) => (i === 0 ? line : `${indent}  ${line}`))
      .join("\n");

    if (body) lines.push(`${indent}${prefix}${body}`);
    for (const nested of nestedLists) {
      if (nested.trim()) lines.push(nested.replace(/^\n+|\n+$/g, ""));
    }
  }

  const block = lines.join("\n");
  return ctx.listDepth === 0 ? `\n\n${block}\n\n` : `\n${block}\n`;
}

function convertTable(node: HtmlNode & { kind: "element" }, ctx: ConvertContext): string {
  const rows: string[][] = [];
  function collectRows(children: HtmlNode[]) {
    for (const child of children) {
      if (child.kind !== "element") continue;
      if (child.tag === "tr") {
        const cells: string[] = [];
        for (const cell of child.children) {
          if (cell.kind === "element" && (cell.tag === "th" || cell.tag === "td")) {
            const text = convertNodes(cell.children, ctx).replace(/\s*\n+\s*/g, " ").trim().replace(/\|/g, "\\|");
            cells.push(text);
          }
        }
        if (cells.length) rows.push(cells);
      } else if (child.tag === "thead" || child.tag === "tbody" || child.tag === "tfoot") {
        collectRows(child.children);
      }
    }
  }
  collectRows(node.children);
  if (rows.length === 0) return "";
  const colCount = Math.max(...rows.map((r) => r.length));
  const normalizeRow = (r: string[]) => Array.from({ length: colCount }, (_, i) => r[i] ?? "");
  const header = normalizeRow(rows[0]);
  const separator = Array.from({ length: colCount }, () => "---");
  const body = rows.slice(1).map(normalizeRow);
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
    ...body.map((r) => `| ${r.join(" | ")} |`),
  ];
  return `\n\n${lines.join("\n")}\n\n`;
}

function convertNode(node: HtmlNode, ctx: ConvertContext): string {
  if (node.kind === "text") {
    if (ctx.inPre) return node.text;
    return node.text.replace(/\s+/g, " ");
  }

  const { tag, attrs, children } = node;
  if (IGNORED_TAGS.has(tag)) return "";

  if (tag === "br") return "\n";
  if (tag === "hr") return "\n\n---\n\n";

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    const text = convertNodes(children, ctx).replace(/\s*\n+\s*/g, " ").trim();
    return text ? `\n\n${"#".repeat(level)} ${text}\n\n` : "";
  }

  if (tag === "strong" || tag === "b") {
    return wrapInline(convertNodes(children, ctx), "**");
  }
  if (tag === "em" || tag === "i") {
    return wrapInline(convertNodes(children, ctx), "*");
  }
  if (tag === "del" || tag === "s" || tag === "strike") {
    return wrapInline(convertNodes(children, ctx), "~~");
  }
  if (tag === "code") {
    if (ctx.inPre) return rawText(children);
    const text = rawText(children).replace(/\s+/g, " ").trim();
    return text ? `\`${text.replace(/`/g, "\\`")}\`` : "";
  }
  if (tag === "pre") {
    const codeChild = children.find((c): c is HtmlNode & { kind: "element" } => c.kind === "element" && c.tag === "code");
    const className = codeChild?.attrs.class ?? attrs.class ?? "";
    const langMatch = className.match(/language-([a-zA-Z0-9_+-]+)/);
    const lang = langMatch?.[1] ?? "";
    const content = rawText(codeChild ? codeChild.children : children).replace(/^\n+|\n+$/g, "");
    return content ? `\n\n\`\`\`${lang}\n${content}\n\`\`\`\n\n` : "";
  }
  if (tag === "blockquote") {
    const inner = convertNodes(children, ctx).replace(/\n{3,}/g, "\n\n").trim();
    if (!inner) return "";
    const quoted = inner
      .split("\n")
      .map((line) => (line.trim() ? `> ${line}` : ">"))
      .join("\n");
    return `\n\n${quoted}\n\n`;
  }
  if (tag === "a") {
    const label = convertNodes(children, ctx).trim();
    const href = (attrs.href ?? "").trim();
    if (!label) return "";
    if (!href || !isSafeLinkUrl(href)) return label;
    if (label === href) return href;
    return `[${label}](${href})`;
  }
  if (tag === "ul") return convertList(node, false, ctx);
  if (tag === "ol") return convertList(node, true, ctx);
  if (tag === "table") return convertTable(node, ctx);

  if (tag === "p") {
    const text = convertNodes(children, ctx).trim();
    return text ? `\n\n${text}\n\n` : "";
  }
  if (BLOCK_CONTAINERS.has(tag)) {
    const text = convertNodes(children, ctx).trim();
    return text ? `\n\n${text}\n\n` : "";
  }

  return convertNodes(children, ctx);
}

export function htmlToMarkdown(html: string): string {
  const tree = parseHtmlTree(html);
  const raw = convertNodes(tree, { listDepth: 0, inPre: false });
  return raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, "").replace(/^ (?![-*+ ]|\d+\. )/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* -------------------------------------------------------------------------- */
/* Safe Markdown AST Parser (zero raw HTML, structurally XSS-safe)            */
/* -------------------------------------------------------------------------- */

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "em"; text: string }
  | { type: "strike"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; label: string; href: string };

export interface MarkdownListItem {
  text: string;
  children: MarkdownListItem[];
}

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { type: "paragraph"; lines: string[] }
  | { type: "list"; ordered: boolean; items: MarkdownListItem[] }
  | { type: "blockquote"; lines: string[] }
  | { type: "code"; lang: string; content: string }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "hr" };

export function parseInlineTokens(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern = /`([^`]+)`|\[([^\]]+)\]\(((?:\([^)\s]*\)|[^)\s])+)\)|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*\n]+)\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      tokens.push({ type: "code", text: match[1] });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      if (isSafeLinkUrl(match[3])) {
        tokens.push({ type: "link", label: match[2], href: match[3] });
      } else {
        tokens.push({ type: "text", text: match[2] });
      }
    } else if (match[4] !== undefined || match[5] !== undefined) {
      tokens.push({ type: "strong", text: match[4] ?? match[5] });
    } else if (match[6] !== undefined) {
      tokens.push({ type: "strike", text: match[6] });
    } else if (match[7] !== undefined) {
      tokens.push({ type: "em", text: match[7] });
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", text: text.slice(lastIndex) });
  }
  return tokens;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function matchListLine(line: string): { indent: number; ordered: boolean; text: string } | null {
  const match = line.match(/^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/);
  if (!match) return null;
  return {
    indent: match[1].replace(/\t/g, "  ").length,
    ordered: match[3] !== undefined,
    text: match[4],
  };
}

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fence = line.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fence) {
      const lang = fence[1] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", lang, content: codeLines.join("\n") });
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Heading
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3 | 4 | 5 | 6, text: heading[2].trim() });
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      blocks.push({ type: "blockquote", lines: quoteLines });
      continue;
    }

    // GFM Table
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // List (ordered or unordered, supporting 1 level of nested sub-items)
    const firstList = matchListLine(line);
    if (firstList) {
      const ordered = firstList.ordered;
      const baseIndent = firstList.indent;
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const current = matchListLine(lines[i]);
        if (!current) break;
        if (current.indent <= baseIndent && current.ordered !== ordered) break;
        if (current.indent > baseIndent && items.length > 0) {
          items[items.length - 1].children.push({ text: current.text, children: [] });
        } else {
          items.push({ text: current.text, children: [] });
        }
        i++;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    // Paragraph (preserve soft line breaks inside a paragraph block)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !matchListLine(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length) {
      blocks.push({ type: "paragraph", lines: paraLines });
    }
  }

  return blocks;
}
