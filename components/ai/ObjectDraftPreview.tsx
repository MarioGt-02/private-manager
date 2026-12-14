"use client";

import { useState, type ClipboardEvent, type ReactNode } from "react";
import type { CreateObjectDraft, DraftChecklistItem } from "@/lib/ai/types";
import type { CategoryOption } from "@/lib/categories/suggestion";
import { formInputToDraftRecurrence, recurrenceToFormInput } from "@/lib/ai/draft";
import { formatEstimatedDuration, parseEstimatedDuration, validateEstimatedMinutes } from "@/lib/estimates/time";
import { hasRichHtmlStructure, htmlToMarkdown, REFERENCE_NOTE_MAX_LENGTH } from "@/lib/notes/markdown";
import { MarkdownContent } from "@/components/notes/MarkdownContent";
import { DraftRecurrenceEditor } from "./DraftRecurrenceEditor";
import { DraftTableEditor } from "./DraftTableEditor";

interface ObjectDraftPreviewProps {
  categories?: CategoryOption[];
  draft: CreateObjectDraft;
  isCreating: boolean;
  onChange: (draft: CreateObjectDraft) => void;
  onKeepDiscussing: () => void;
  keepLabel?: string;
  onCreate: () => void;
}

export function ObjectDraftPreview({
  categories = [],
  draft,
  isCreating,
  onChange,
  onKeepDiscussing,
  onCreate,
  keepLabel = "Keep Discussing",
}: ObjectDraftPreviewProps) {
  const [refTab, setRefTab] = useState<"preview" | "write">(draft.referenceNote?.trim() ? "preview" : "write");

  function handleReferencePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const html = event.clipboardData.getData("text/html");
    const plain = event.clipboardData.getData("text/plain");
    if (!html || !hasRichHtmlStructure(html)) return;
    const converted = htmlToMarkdown(html);
    if (!converted || converted === plain.replace(/\r\n?/g, "\n").trim()) return;
    event.preventDefault();
    const current = draft.referenceNote ?? "";
    const start = event.currentTarget.selectionStart ?? current.length;
    const end = event.currentTarget.selectionEnd ?? current.length;
    updateField("referenceNote", (current.slice(0, start) + converted + current.slice(end)).slice(0, REFERENCE_NOTE_MAX_LENGTH));
  }

  function updateField<K extends keyof CreateObjectDraft>(key: K, value: CreateObjectDraft[K]) {
    onChange({ ...draft, [key]: value });
  }

  function updateChecklist(checklist: DraftChecklistItem[]) {
    onChange({ ...draft, checklist });
  }

  function updateTop(index: number, patch: Partial<Omit<DraftChecklistItem, "children">>) {
    updateChecklist(draft.checklist.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function updateChild(parentIndex: number, childIndex: number, patch: Partial<DraftChecklistItem["children"][number]>) {
    updateChecklist(
      draft.checklist.map((item, i) =>
        i === parentIndex
          ? { ...item, children: item.children.map((child, ci) => (ci === childIndex ? { ...child, ...patch } : child)) }
          : item,
      ),
    );
  }

  function addTop() {
    updateChecklist([...draft.checklist, { title: "", completed: false, children: [] }]);
  }

  function addChild(parentIndex: number) {
    updateChecklist(
      draft.checklist.map((item, i) =>
        i === parentIndex
          ? { ...item, estimatedMinutes: null, children: [...item.children, { title: "", completed: false, estimatedMinutes: null }] }
          : item,
      ),
    );
  }

  function removeTop(index: number) {
    updateChecklist(draft.checklist.filter((_, i) => i !== index));
  }

  function removeChild(parentIndex: number, childIndex: number) {
    updateChecklist(
      draft.checklist.map((item, i) =>
        i === parentIndex ? { ...item, children: item.children.filter((_, ci) => ci !== childIndex) } : item,
      ),
    );
  }

  const recurrenceInput = recurrenceToFormInput(draft.recurrence);
  const recurrenceIncomplete = !!draft.recurrence && !recurrenceInput;
  const recurrenceValid = !draft.recurrence || (!!recurrenceInput && (recurrenceInput.basis !== "scheduled_date" || !!recurrenceInput.nextDate));

  const canCreate =
    [draft.title, draft.goal, draft.currentState, draft.nextAction].every((value) => value.trim()) &&
    recurrenceValid;

  const estimatedTotal = draft.checklist.reduce((sum, item) => {
    if (item.children.length > 0) {
      return sum + item.children.reduce((childSum, child) => childSum + (child.estimatedMinutes ?? 0), 0);
    }
    return sum + (item.estimatedMinutes ?? 0);
  }, 0);

  return (
    <fieldset disabled={isCreating} className="flex min-w-0 flex-col gap-5">
      <div>
        <p className="mb-2 text-sm font-medium text-slate-500">Review and edit the proposal before creating.</p>
      </div>

      <Field label="Title">
        <input maxLength={120} value={draft.title} onChange={(event) => updateField("title", event.target.value)} className={inputClass} />
      </Field>

      <Field label="Category">
        <select aria-label="Category" className={inputClass} value={draft.categoryId ?? ""} onChange={(event) => updateField("categoryId", event.target.value || null)}>
          <option value="">No category</option>
          {draft.categoryId && !categories.some((category) => category.id === draft.categoryId) && <option value={draft.categoryId} disabled>Unavailable category — choose another</option>}
          {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
        <span className="mt-1 block text-xs text-slate-500">AI suggestion only. You can change or clear it before creating.</span>
      </Field>

      <Field label="Goal">
        <textarea maxLength={1000} value={draft.goal} onChange={(event) => updateField("goal", event.target.value)} rows={2} className={inputClass} />
      </Field>

      <Field label="Current State">
        <textarea maxLength={1000} value={draft.currentState} onChange={(event) => updateField("currentState", event.target.value)} rows={2} className={inputClass} />
      </Field>

      <Field label="Next Action">
        <input maxLength={500} value={draft.nextAction} onChange={(event) => updateField("nextAction", event.target.value)} className={inputClass} />
      </Field>

      <Field label="Recurring">
        {recurrenceIncomplete ? (
          <p className="text-sm text-slate-500">Recurrence needs clarification (basis or scheduled date).</p>
        ) : (
          <DraftRecurrenceEditor
            value={recurrenceInput}
            disabled={isCreating}
            onChange={(value) => updateField("recurrence", formInputToDraftRecurrence(value))}
          />
        )}
      </Field>

      <Field label="Table">
        {draft.table ? (
          <DraftTableEditor
            table={draft.table}
            recurring={!!draft.recurrence}
            disabled={isCreating}
            onChange={(table) => updateField("table", table)}
            onRemove={() => updateField("table", null)}
          />
        ) : (
          <button type="button" className="btn-tertiary" disabled={isCreating}
            onClick={() => updateField("table", { title: "", columns: [{ name: "Item", type: "text", currency: null, carryForward: false }], rows: [] })}>+ Add table</button>
        )}
      </Field>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Reference Note</span>
          {draft.referenceNote != null && (
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
                <button type="button" onClick={() => setRefTab("preview")}
                  className={`rounded px-2 py-0.5 font-medium ${refTab === "preview" ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"}`}>
                  预览
                </button>
                <button type="button" onClick={() => setRefTab("write")}
                  className={`rounded px-2 py-0.5 font-medium ${refTab === "write" ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"}`}>
                  编辑
                </button>
              </div>
              <button type="button" disabled={isCreating} onClick={() => updateField("referenceNote", null)}
                className="text-xs font-medium text-slate-400 hover:text-slate-600 disabled:opacity-40">
                Clear
              </button>
            </div>
          )}
        </div>
        {draft.referenceNote != null ? (
          refTab === "preview" && draft.referenceNote.trim() ? (
            <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-3">
              <MarkdownContent content={draft.referenceNote} />
            </div>
          ) : (
            <textarea
              aria-label="Draft reference note"
              maxLength={REFERENCE_NOTE_MAX_LENGTH}
              rows={8}
              value={draft.referenceNote}
              onPaste={handleReferencePaste}
              onChange={(event) => updateField("referenceNote", event.target.value)}
              placeholder="Markdown 教程、参数、比例、注意事项…"
              className="input font-mono text-[13px] leading-6"
            />
          )
        ) : (
          <button type="button" className="btn-tertiary" disabled={isCreating}
            onClick={() => { updateField("referenceNote", ""); setRefTab("write"); }}>
            + Add reference note
          </button>
        )}
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Checklist</span>
            {estimatedTotal > 0 && (
              <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-blue-700">
                ⏱ {formatEstimatedDuration(estimatedTotal)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            {draft.checklist.length > 0 && (
              <button type="button" disabled={isCreating} onClick={() => updateChecklist([])} className="text-xs font-medium text-slate-400 hover:text-slate-600 disabled:opacity-40">
                Clear
              </button>
            )}
            <button type="button" disabled={draft.checklist.length >= 20 || isCreating} onClick={addTop} className="text-xs font-medium text-indigo-600 hover:text-indigo-700 disabled:opacity-40">
              + Add item
            </button>
          </div>
        </div>

        {draft.checklist.length === 0 ? (
          <p className="text-xs text-slate-400">Optional — leave empty for a simple single-session Object.</p>
        ) : (
        <ul className="space-y-1">
          {draft.checklist.map((item, index) => (
            <li key={index}>
              <div className="flex items-center gap-2">
                <input
                  aria-label={`Complete draft item ${index + 1}`}
                  type="checkbox"
                  checked={item.completed}
                  disabled={item.children.length > 0 || isCreating}
                  onChange={(event) => updateTop(index, { completed: event.target.checked })}
                  className="h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:cursor-default"
                />
                <input
                  maxLength={300}
                  value={item.title}
                  onChange={(event) => updateTop(index, { title: event.target.value })}
                  aria-label={`Draft checklist item ${index + 1}`}
                  placeholder="Checklist item"
                  className="min-w-0 flex-1 rounded-md border border-slate-200 px-2 py-1 text-sm text-slate-700 outline-none focus:border-indigo-400"
                />
                {item.children.length === 0 && (
                  <DraftEstimateInput
                    ariaLabel={`Estimated duration for item ${index + 1}`}
                    minutes={item.estimatedMinutes ?? null}
                    disabled={isCreating}
                    onChange={(estimatedMinutes) => updateTop(index, { estimatedMinutes })}
                  />
                )}
                <button type="button" disabled={isCreating} onClick={() => addChild(index)} aria-label={`Add sub-item to ${item.title || "item"}`} className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-600">↳</button>
                <button type="button" onClick={() => removeTop(index)} aria-label="Remove checklist item" className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-600">×</button>
              </div>

              {item.children.length > 0 && (
                <ul className="ml-6 space-y-1">
                  {item.children.map((child, childIndex) => (
                    <li key={childIndex} className="flex items-center gap-2">
                      <input
                        aria-label={`Complete draft sub-item ${childIndex + 1}`}
                        type="checkbox"
                        checked={child.completed}
                        onChange={(event) => updateChild(index, childIndex, { completed: event.target.checked })}
                        className="h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <input
                        maxLength={300}
                        value={child.title}
                        onChange={(event) => updateChild(index, childIndex, { title: event.target.value })}
                        aria-label={`Draft sub-item ${childIndex + 1}`}
                        placeholder="Sub-item"
                        className="min-w-0 flex-1 rounded-md border border-slate-200 px-2 py-1 text-sm text-slate-700 outline-none focus:border-indigo-400"
                      />
                      <DraftEstimateInput
                        ariaLabel={`Estimated duration for sub-item ${childIndex + 1}`}
                        minutes={child.estimatedMinutes ?? null}
                        disabled={isCreating}
                        onChange={(estimatedMinutes) => updateChild(index, childIndex, { estimatedMinutes })}
                      />
                      <button type="button" onClick={() => removeChild(index, childIndex)} aria-label="Remove sub-item" className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-600">×</button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        )}
      </div>

      <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white py-3">
        <button type="button" onClick={onKeepDiscussing} disabled={isCreating} className="btn-secondary">{keepLabel}</button>
        <button type="button" onClick={onCreate} disabled={isCreating || !canCreate} className="btn-primary">{isCreating ? "Creating…" : "Create Object"}</button>
      </div>
    </fieldset>
  );
}

const inputClass = "input";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      {children}
    </label>
  );
}

function DraftEstimateInput({
  minutes,
  disabled,
  ariaLabel,
  onChange,
}: {
  minutes: number | null;
  disabled: boolean;
  ariaLabel: string;
  onChange: (minutes: number | null) => void;
}) {
  const formatted = minutes != null ? formatEstimatedDuration(minutes) : "";
  const [text, setText] = useState(formatted);
  const [focused, setFocused] = useState(false);

  function commit(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) {
      onChange(null);
      setText("");
      return;
    }
    try {
      const next = /^\d+$/.test(trimmed)
        ? validateEstimatedMinutes(Number(trimmed))
        : parseEstimatedDuration(trimmed, { allowClear: true });
      onChange(next);
      setText(next != null ? formatEstimatedDuration(next) : "");
    } catch {
      setText(formatted);
    }
  }

  return (
    <input
      type="text"
      aria-label={ariaLabel}
      disabled={disabled}
      placeholder="Est."
      title="Estimated work time (e.g. 15m, 2h, 1h 30m)"
      value={focused ? text : formatted}
      onFocus={() => { setText(formatted); setFocused(true); }}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => { setFocused(false); commit(text); }}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); commit(text); event.currentTarget.blur(); }
        if (event.key === "Escape") { setText(formatted); setFocused(false); event.currentTarget.blur(); }
      }}
      className="w-16 shrink-0 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-1 text-right text-xs tabular-nums text-slate-600 placeholder:text-slate-300 outline-none focus:border-indigo-400 focus:bg-white"
    />
  );
}
