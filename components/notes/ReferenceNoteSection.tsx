"use client";

import { useEffect, useId, useRef, useState, type ClipboardEvent } from "react";
import {
  hasRichHtmlStructure,
  htmlToMarkdown,
  REFERENCE_NOTE_MAX_LENGTH,
  shouldCollapseReferenceNote,
} from "@/lib/notes/markdown";
import { MarkdownContent } from "./MarkdownContent";

interface ReferenceNoteSectionProps {
  title: string;
  value: string | null | undefined;
  recurring: boolean;
  disabled: boolean;
  revealEmpty?: boolean;
  onSave: (note: string) => Promise<void>;
  onCancelEmpty?: () => void;
}

export function ReferenceNoteSection({
  title,
  value,
  recurring,
  disabled,
  revealEmpty = false,
  onSave,
  onCancelEmpty,
}: ReferenceNoteSectionProps) {
  const savedText = value ?? "";
  const hasSaved = savedText.trim().length > 0;
  const textareaId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const readerRef = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);

  const [editing, setEditing] = useState(!hasSaved && revealEmpty);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [draft, setDraft] = useState(savedText);
  const [expanded, setExpanded] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [pasteUndo, setPasteUndo] = useState<{ before: string; plain: string; start: number; end: number } | null>(null);

  useEffect(() => {
    const dialog = readerRef.current;
    if (!dialog) return;
    if (readerOpen && !dialog.open) dialog.showModal();
    if (!readerOpen && dialog.open) dialog.close();
  }, [readerOpen]);

  if (!hasSaved && !revealEmpty && !editing) return null;

  const collapsible = shouldCollapseReferenceNote(savedText);

  function startEdit() {
    setDraft(savedText);
    setTab("write");
    setError("");
    setPasteUndo(null);
    setEditing(true);
  }

  function cancelEdit() {
    if (saving) return;
    setEditing(false);
    setError("");
    setPasteUndo(null);
    if (!hasSaved) onCancelEmpty?.();
  }

  async function persist(nextValue: string) {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(nextValue);
      setEditing(false);
      setPasteUndo(null);
      if (!nextValue.trim()) onCancelEmpty?.();
    } catch {
      setError("Could not save reference note. Please try again.");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const html = event.clipboardData.getData("text/html");
    const plain = event.clipboardData.getData("text/plain");
    if (!html || !hasRichHtmlStructure(html)) return;

    const converted = htmlToMarkdown(html);
    if (!converted || converted === plain.replace(/\r\n?/g, "\n").trim()) return;

    event.preventDefault();
    const target = event.currentTarget;
    const start = target.selectionStart ?? draft.length;
    const end = target.selectionEnd ?? draft.length;
    const next = (draft.slice(0, start) + converted + draft.slice(end)).slice(0, REFERENCE_NOTE_MAX_LENGTH);

    setPasteUndo({ before: draft, plain, start, end });
    setDraft(next);
    const cursor = Math.min(start + converted.length, next.length);
    requestAnimationFrame(() => {
      textareaRef.current?.setSelectionRange(cursor, cursor);
    });
  }

  function revertToPlainPaste() {
    if (!pasteUndo) return;
    const { before, plain, start, end } = pasteUndo;
    const normalized = plain.replace(/\r\n?/g, "\n");
    setDraft((before.slice(0, start) + normalized + before.slice(end)).slice(0, REFERENCE_NOTE_MAX_LENGTH));
    setPasteUndo(null);
  }

  return (
    <section aria-label="Reference" className="mt-4 border-t border-slate-200 pt-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="section-label">Reference</h3>
          {recurring && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500" title="Carried forward to the next recurring occurrence">
              ↻ 保留至下次循环
            </span>
          )}
        </div>
        {!editing && hasSaved && (
          <div className="flex items-center gap-1">
            <button type="button" className="btn-tertiary" onClick={() => setReaderOpen(true)}>
              专注阅读
            </button>
            <button type="button" disabled={disabled} className="btn-tertiary" aria-label="Edit Reference" onClick={startEdit}>
              Edit
            </button>
          </div>
        )}
      </div>

      {editing ? (
        <div
          className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3"
          onKeyDown={(event) => {
            if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelEdit(); }
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void persist(draft); }
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
              <button type="button" onClick={() => setTab("write")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${tab === "write" ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"}`}>
                编辑
              </button>
              <button type="button" onClick={() => setTab("preview")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${tab === "preview" ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"}`}>
                预览
              </button>
            </div>
            <span className="text-[11px] text-slate-400">
              直接粘贴教程自动保留排版 · {draft.length.toLocaleString()} / {REFERENCE_NOTE_MAX_LENGTH.toLocaleString()}
            </span>
          </div>

          {pasteUndo && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">
              <span>已自动保留粘贴排版（Markdown）</span>
              <button type="button" onClick={revertToPlainPaste} className="font-medium underline hover:text-emerald-950">
                改用纯文本
              </button>
            </div>
          )}

          {tab === "write" ? (
            <>
              <label htmlFor={textareaId} className="sr-only">Reference note</label>
              <textarea
                ref={textareaRef}
                id={textareaId}
                rows={10}
                maxLength={REFERENCE_NOTE_MAX_LENGTH}
                autoFocus
                disabled={saving}
                value={draft}
                onPaste={handlePaste}
                onChange={(event) => { setDraft(event.target.value); setPasteUndo(null); }}
                placeholder="直接粘贴网页 / AI 教程（自动保留标题、加粗、列表与提示框），或使用 Markdown 编写…"
                className="input font-mono text-[13px] leading-6"
              />
            </>
          ) : (
            <div className="min-h-[12rem] rounded-lg border border-slate-200 bg-white px-4 py-3">
              {draft.trim()
                ? <MarkdownContent content={draft} />
                : <p className="text-sm text-slate-400">暂无内容可预览。</p>}
            </div>
          )}

          {error && <p role="alert" className="error-note">{error}</p>}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary" disabled={saving || (!draft.trim() && !hasSaved)} onClick={() => void persist(draft)}>
              {saving ? "Saving…" : "Save"}
            </button>
            <button type="button" className="btn-secondary" disabled={saving} onClick={cancelEdit}>
              Cancel
            </button>
            {hasSaved && (
              <button type="button" className="btn-danger ml-auto" disabled={saving} onClick={() => void persist("")}>
                清空参考笔记
              </button>
            )}
            <span className="text-xs text-slate-400">Ctrl / ⌘ + Enter 保存</span>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3.5">
          <div className={collapsible && !expanded ? "relative max-h-56 overflow-hidden" : ""}>
            <MarkdownContent content={savedText} />
            {collapsible && !expanded && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-50 to-transparent" />
            )}
          </div>
          {collapsible && (
            <div className="mt-2.5 flex items-center gap-3 border-t border-slate-200/70 pt-2">
              <button type="button" className="text-xs font-medium text-blue-600 hover:text-blue-700" onClick={() => setExpanded((v) => !v)}>
                {expanded ? "收起内容" : "展开完整内容"}
              </button>
              <button type="button" className="text-xs font-medium text-slate-500 hover:text-slate-700" onClick={() => setReaderOpen(true)}>
                专注阅读
              </button>
            </div>
          )}
        </div>
      )}

      {readerOpen && (
        <dialog
          ref={readerRef}
          aria-label={`Reference reader: ${title}`}
          onCancel={(event) => { event.preventDefault(); setReaderOpen(false); }}
          onClick={(event) => { if (event.target === event.currentTarget) setReaderOpen(false); }}
          className="fixed inset-0 m-auto max-h-[90dvh] w-[min(760px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/40"
        >
          <div className="flex max-h-[90dvh] flex-col">
            <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
              <div className="min-w-0">
                <p className="section-label">Reference · 专注阅读</p>
                <h2 className="truncate text-base font-semibold text-slate-900">{title}</h2>
              </div>
              <button type="button" className="btn-secondary" onClick={() => setReaderOpen(false)}>
                关闭 ×
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7">
              <MarkdownContent content={savedText} comfortable />
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
