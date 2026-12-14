import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/lib/db/schema";

let pg: PGlite;
let db: ReturnType<typeof drizzle<typeof schema>>;
vi.mock("@/lib/db/index", () => ({ getDb: () => db }));
vi.mock("server-only", () => ({}));

import {
  hasRichHtmlStructure,
  htmlToMarkdown,
  parseInlineTokens,
  parseMarkdownBlocks,
  shouldCollapseReferenceNote,
} from "@/lib/notes/markdown";
import { MarkdownContent } from "@/components/notes/MarkdownContent";
import { ReferenceNoteSection } from "@/components/notes/ReferenceNoteSection";
import {
  createObject,
  getObject,
  updateObjectRecurrence,
  updateObjectStatus,
  updateOccurrenceNote,
  updateReferenceNote,
} from "@/lib/db/queries";
import { activityLabel } from "@/lib/activity/types";

beforeAll(async () => {
  pg = new PGlite();
  db = drizzle(pg, { schema });
  const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as {
    entries: { tag: string }[];
  };
  for (const entry of journal.entries) {
    await pg.exec(await readFile(`drizzle/${entry.tag}.sql`, "utf8"));
  }
}, 30000);

beforeEach(async () => {
  await pg.exec("TRUNCATE objects CASCADE");
});

afterAll(async () => {
  await pg.close();
});

describe("HTML to Markdown smart paste", () => {
  it("converts a typical AI tutorial with headings, bold, lists, warnings and tables", () => {
    const html = `
      <div>
        <h2>准备工作</h2>
        <ul>
          <li><strong>工具</strong>：热风枪、塑料刮板、超细纤维毛巾</li>
          <li><strong>药剂</strong>：柏油清洗剂或专用除胶剂</li>
        </ul>
        <blockquote><p><strong>防烫伤与车漆安全提示</strong>：保持出风口距离 15–20 cm 并持续移动。</p></blockquote>
        <h2>撕膜与除胶步骤</h2>
        <ol>
          <li><p><strong>清洁车顶表面</strong>：先用清水洗净灰尘。</p></li>
          <li><p><strong>加热软化边角</strong>：约 50–60°C，缓慢匀速撕扯。</p></li>
        </ol>
        <script>alert("xss")</script>
      </div>
    `;
    expect(hasRichHtmlStructure(html)).toBe(true);
    const md = htmlToMarkdown(html);
    expect(md).toContain("## 准备工作");
    expect(md).toContain("- **工具**：热风枪、塑料刮板、超细纤维毛巾");
    expect(md).toContain("> **防烫伤与车漆安全提示**：保持出风口距离 15–20 cm 并持续移动。");
    expect(md).toContain("1. **清洁车顶表面**：先用清水洗净灰尘。");
    expect(md).toContain("2. **加热软化边角**：约 50–60°C，缓慢匀速撕扯。");
    expect(md).not.toContain("alert");
  });

  it("drops unsafe javascript: links while keeping safe https links", () => {
    const html = `<p><a href="https://example.com/guide">参考教程</a> 与 <a href="javascript:alert(1)">危险链接</a></p>`;
    const md = htmlToMarkdown(html);
    expect(md).toBe("[参考教程](https://example.com/guide) 与 危险链接");
  });

  it("converts HTML tables and fenced code blocks cleanly", () => {
    const html = `
      <table>
        <thead><tr><th>温度</th><th>用途</th></tr></thead>
        <tbody><tr><td>50°C</td><td>软化背胶</td></tr></tbody>
      </table>
      <pre><code class="language-bash">echo "ok"</code></pre>
    `;
    const md = htmlToMarkdown(html);
    expect(md).toContain("| 温度 | 用途 |");
    expect(md).toContain("| --- | --- |");
    expect(md).toContain("| 50°C | 软化背胶 |");
    expect(md).toContain("```bash\necho \"ok\"\n```");
  });
});

describe("Safe Markdown AST & renderer", () => {
  it("parses headings, lists, blockquotes, tables, code and soft line breaks", () => {
    const md = [
      "## 步骤",
      "第一行",
      "第二行",
      "",
      "- **准备**：`热风枪`",
      "  - 子项提醒",
      "",
      "> 切勿定点烘烤",
      "",
      "[官方说明](https://example.com) [拦截](javascript:alert(1))",
    ].join("\n");

    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual(["heading", "paragraph", "list", "blockquote", "paragraph"]);
    expect(parseInlineTokens("[ok](https://a.com) [bad](javascript:alert(1))")).toEqual([
      { type: "link", label: "ok", href: "https://a.com" },
      { type: "text", text: " " },
      { type: "text", text: "bad" },
    ]);

    const markup = renderToStaticMarkup(createElement(MarkdownContent, { content: md }));
    expect(markup).toContain("<h2");
    expect(markup).toContain("<br/>");
    expect(markup).toContain("<blockquote");
    expect(markup).toContain('href="https://example.com"');
    expect(markup).not.toContain("javascript:");
  });

  it("decides collapse state by length and renders expand/reader controls for long guides", () => {
    const shortText = "## 简短备忘\n- 带上热风枪";
    const longText = Array.from({ length: 12 }, (_, i) => `${i + 1}. 第 ${i + 1} 步详细说明内容，用于验证长教程会自动折叠。`).join("\n");

    expect(shouldCollapseReferenceNote(shortText)).toBe(false);
    expect(shouldCollapseReferenceNote(longText)).toBe(true);

    const shortMarkup = renderToStaticMarkup(createElement(ReferenceNoteSection, {
      title: "撕掉车顶膜", value: shortText, recurring: false, disabled: false, onSave: async () => {},
    }));
    expect(shortMarkup).toContain("专注阅读");
    expect(shortMarkup).not.toContain("展开完整内容");

    const longMarkup = renderToStaticMarkup(createElement(ReferenceNoteSection, {
      title: "撕掉车顶膜", value: longText, recurring: true, disabled: false, onSave: async () => {},
    }));
    expect(longMarkup).toContain("展开完整内容");
    expect(longMarkup).toContain("保留至下次循环");
  });
});

describe("Reference note persistence and recurrence carry-forward", () => {
  it("saves, updates, clears referenceNote and logs Activity without touching occurrenceNote", async () => {
    const created = await createObject({ title: "撕掉车顶膜", goal: "安全撕掉车顶膜" });
    expect(created.referenceNote).toBeNull();

    const saved = await updateReferenceNote(created.id, "## 准备工作\n- 热风枪\n- 除胶剂");
    expect(saved.referenceNote).toBe("## 准备工作\n- 热风枪\n- 除胶剂");
    expect(saved.occurrenceNote).toBeNull();

    const cleared = await updateReferenceNote(created.id, "   ");
    expect(cleared.referenceNote).toBeNull();

    const updates = await db.select().from(schema.objectUpdates);
    const noteUpdates = updates.filter((u) => u.type === "reference_note_updated");
    expect(noteUpdates.map((u) => u.content)).toEqual(["Updated reference note.", "Cleared reference note."]);
    expect(activityLabel("reference_note_updated")).toBe("Reference note updated");
  });

  it("carries referenceNote forward to the next recurring occurrence while resetting occurrenceNote", async () => {
    const created = await createObject({
      title: "汽车年度保养",
      goal: "保持车辆状态良好",
      checklist: [{ title: "更换机油", completed: false }],
    });
    await updateReferenceNote(created.id, "## 机油规格\n- 5W-30 全合成，约 4.5L");
    await updateOccurrenceNote(created.id, "本次在 4S 店花了 €180");
    await updateObjectRecurrence(created.id, {
      frequency: "yearly",
      interval: 1,
      basis: "completion_date",
      nextDate: null,
    });

    const completed = await updateObjectStatus(created.id, "done");
    expect(completed.recurrence?.nextOccurrenceId).toBeTruthy();

    const next = await getObject(completed.recurrence!.nextOccurrenceId!);
    expect(next).not.toBeNull();
    expect(next!.referenceNote).toBe("## 机油规格\n- 5W-30 全合成，约 4.5L");
    expect(next!.occurrenceNote).toBeNull();
  });
});
