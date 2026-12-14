import { describe, expect, it } from "vitest";
import { CREATE_OBJECT_SYSTEM_PROMPT, QUICK_CREATE_SYSTEM_PROMPT } from "@/lib/ai/prompts";
import { REPLAN_PROMPT } from "@/lib/ai/replan";

/**
 * Prompt-only regression tests. These pin the behavioural guidance the AI
 * relies on so future edits cannot silently remove or weaken the Table,
 * candidate-row, carry-forward, over-generation or clarification rules.
 */
describe("AI create system prompt — Table behavior", () => {
  const prompt = CREATE_OBJECT_SYSTEM_PROMPT.toLowerCase();

  const contains = (phrase: string) => {
    expect(prompt).toContain(phrase.toLowerCase());
  };

  it("teaches proactive Table inference for structured recurring records", () => {
    contains("prefer a table when the object naturally manages multiple homogeneous structured records");
    contains("recurring maintenance");
    contains("recurring inspection");
    contains("inventory");
    contains("repeated measurements");
    contains("recurring expenses");
    contains("structured tracking");
  });

  it("guards against turning every recurring Object into a Table", () => {
    contains("do not turn every recurring object into a table");
    contains("recurrence alone is not a table signal");
    contains("pay car tax every year");
    contains("change my password every 6 months");
    contains("not merely whether it recurs");
  });

  it("teaches candidate tracking rows without claiming actions happened", () => {
    contains("populate useful candidate rows");
    contains("not that the item was already serviced");
  });

  it("teaches carry-forward semantics", () => {
    contains("stable item/category identity normally carries forward");
    contains("occurrence-specific results");
    contains("not a fixed template");
  });

  it("keeps the no-fabrication rule for factual cells", () => {
    contains("never invent whether an item was serviced");
    contains("exact service dates");
    contains("historical maintenance facts");
  });

  it("preserves the clarification rule for table population", () => {
    contains("do not ask extra questions merely to populate the table");
    contains("never ask for unknown mileage, costs, specifications or dates just to fill cells");
  });
});

describe("AI prompts — checklist checkpoint granularity", () => {
  it("guards against turning checklists into step-by-step tutorials or micro-motions in AI Create", () => {
    const prompt = CREATE_OBJECT_SYSTEM_PROMPT.toLowerCase();
    expect(prompt).toContain("not a how-to guide, tutorial, or step-by-step sop");
    expect(prompt).toContain("never turn techniques, precautions, tips, or warnings into checklist items");
    expect(prompt).toContain("never split one continuous hands-on activity into micro-steps");
    expect(prompt).toContain("0-3 short flat items");
    expect(prompt).toContain("never use children for simple or single-session objects");
  });

  it("keeps Quick Create and Replan aligned on checkpoint-level checklists", () => {
    const quick = QUICK_CREATE_SYSTEM_PROMPT.toLowerCase();
    expect(quick).toContain("not a step-by-step tutorial, sop, or how-to tips/warnings");
    expect(quick).toContain("0-3 short flat items");
    expect(quick).toContain("referencenote");
    expect(quick).toContain("do not throw them away");
    expect(quick).toContain("extract a table whenever the user's text contains a natural list");

    const create = CREATE_OBJECT_SYSTEM_PROMPT.toLowerCase();
    expect(create).toContain("reference note (optional)");
    expect(create).toContain("do not discard the user's rich details");

    const replan = REPLAN_PROMPT.toLowerCase();
    expect(replan).toContain("not a how-to guide, sop, tips/warnings, or micro-motions");
    expect(replan).toContain("never use children for simple objects");
  });
});
