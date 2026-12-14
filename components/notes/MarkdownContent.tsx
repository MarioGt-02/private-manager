"use client";

import { Fragment, type ReactNode } from "react";
import { parseInlineTokens, parseMarkdownBlocks, type MarkdownBlock, type MarkdownListItem } from "@/lib/notes/markdown";

function renderInline(text: string): ReactNode[] {
  return parseInlineTokens(text).map((token, idx) => {
    switch (token.type) {
      case "strong":
        return <strong key={idx} className="font-semibold text-slate-900">{token.text}</strong>;
      case "em":
        return <em key={idx} className="italic">{token.text}</em>;
      case "strike":
        return <del key={idx} className="text-slate-400 line-through">{token.text}</del>;
      case "code":
        return <code key={idx} className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[0.85em] text-slate-800">{token.text}</code>;
      case "link":
        return (
          <a key={idx} href={token.href} target="_blank" rel="noopener noreferrer"
            className="font-medium text-blue-600 underline decoration-blue-300 underline-offset-2 hover:text-blue-700">
            {token.label}
          </a>
        );
      default:
        return <Fragment key={idx}>{token.text}</Fragment>;
    }
  });
}

function renderLines(lines: string[]) {
  return lines.map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {renderInline(line)}
    </Fragment>
  ));
}

function renderListItems(items: MarkdownListItem[], ordered: boolean) {
  return items.map((item, idx) => (
    <li key={idx} className="leading-relaxed">
      <span>{renderInline(item.text)}</span>
      {item.children.length > 0 && (
        ordered
          ? <ol className="mt-1 list-decimal space-y-1 pl-5">{renderListItems(item.children, true)}</ol>
          : <ul className="mt-1 list-disc space-y-1 pl-5">{renderListItems(item.children, false)}</ul>
      )}
    </li>
  ));
}

function renderBlock(block: MarkdownBlock, key: number, comfortable: boolean): ReactNode {
  switch (block.type) {
    case "heading": {
      const sizes: Record<number, string> = comfortable
        ? { 1: "text-xl font-bold", 2: "text-lg font-semibold", 3: "text-base font-semibold", 4: "text-sm font-semibold", 5: "text-sm font-medium", 6: "text-xs font-semibold uppercase tracking-wide" }
        : { 1: "text-base font-bold", 2: "text-[15px] font-semibold", 3: "text-sm font-semibold", 4: "text-sm font-medium", 5: "text-xs font-semibold", 6: "text-xs font-semibold uppercase tracking-wide" };
      const cls = `${sizes[block.level]} mt-3 first:mt-0 text-slate-900`;
      if (block.level === 1) return <h1 key={key} className={cls}>{renderInline(block.text)}</h1>;
      if (block.level === 2) return <h2 key={key} className={cls}>{renderInline(block.text)}</h2>;
      if (block.level === 3) return <h3 key={key} className={cls}>{renderInline(block.text)}</h3>;
      return <h4 key={key} className={cls}>{renderInline(block.text)}</h4>;
    }
    case "paragraph":
      return <p key={key} className="leading-relaxed text-slate-700">{renderLines(block.lines)}</p>;
    case "list":
      return block.ordered
        ? <ol key={key} className="list-decimal space-y-1.5 pl-5 text-slate-700">{renderListItems(block.items, true)}</ol>
        : <ul key={key} className="list-disc space-y-1.5 pl-5 text-slate-700">{renderListItems(block.items, false)}</ul>;
    case "blockquote":
      return (
        <blockquote key={key} className="rounded-r-lg border-l-3 border-amber-400 bg-amber-50/70 px-3 py-2 text-slate-700">
          {renderLines(block.lines)}
        </blockquote>
      );
    case "code":
      return (
        <pre key={key} className="whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-900 px-3 py-2.5 font-mono text-xs leading-5 text-slate-100">
          <code>{block.content}</code>
        </pre>
      );
    case "table":
      return (
        <div key={key} className="rounded-lg border border-slate-200 bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50">
                {block.headers.map((header, idx) => (
                  <th key={idx} className="px-2.5 py-1.5 font-semibold text-slate-700">{renderInline(header)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIdx) => (
                <tr key={rowIdx} className="border-b border-slate-100 last:border-b-0">
                  {block.headers.map((_, colIdx) => (
                    <td key={colIdx} className="px-2.5 py-1.5 text-slate-700">{renderInline(row[colIdx] ?? "")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "hr":
      return <hr key={key} className="border-slate-200" />;
  }
}

export function MarkdownContent({ content, comfortable = false }: { content: string; comfortable?: boolean }) {
  const blocks = parseMarkdownBlocks(content);
  if (blocks.length === 0) return null;
  return (
    <div className={`content-wrap space-y-2.5 ${comfortable ? "text-[15px] leading-7" : "text-sm leading-6"}`}>
      {blocks.map((block, idx) => renderBlock(block, idx, comfortable))}
    </div>
  );
}
