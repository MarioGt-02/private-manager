"use client";

import { useContext, useEffect, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { deriveNextAction, withDerivedCompletion } from "@/lib/objects/next-action";
import { removeChecklistSubtree } from "@/lib/objects/checklist";
import { COLUMNS, isStatus } from "@/lib/types/object";
import type { ManagedObject, RecurrenceConfig } from "@/lib/types/object";
import type { RecurrenceFormInput } from "@/components/recurrence/RecurrenceControls";
import { Column } from "./Column";
import { ObjectCardOverlay } from "./ObjectCard";
import { MobileBoard } from "./MobileBoard";
import { CancelDropZone, CANCEL_DROP_ID, ARCHIVE_DROP_ID, OBJECT_DROP_PREFIX, boardCollisionDetection } from "./CancelDropZone";
import { CancelObjectDialog } from "./CancelObjectDialog";
import { ArchiveAllDialog } from "./ArchiveAllDialog";
import { ObjectDrawer } from "./ObjectDrawer";
import { ManualCreateDialog } from "./ManualCreateDialog";
import {
  reorderObjectsAction,
  setChecklistItemCompleted,
  updateObjectFieldsAction,
  addChecklistItemAction,
  renameChecklistItemAction,
  deleteChecklistItemAction,
  reorderChecklistItemsAction,
  updateObjectRecurrenceAction,
  updateOccurrenceNoteAction,
  updateReferenceNoteAction,
} from "@/lib/actions/object-actions";
import { ArchiveDrawer } from "@/components/archive/ArchiveDrawer";
import { DataExport } from "@/components/data/DataExport";
import type { LifecycleAction } from "@/lib/archive/schemas";
import type { ObjectStatus } from "@/lib/types/object";
import { AICreateDialog } from "@/components/ai/AICreateDialog";
import { QuickCreateDialog } from "@/components/ai/QuickCreateDialog";
import { reorderBoardObjects } from "@/lib/objects/board-order";
import { ApiError, parseErrorDetail } from "@/lib/errors/client";
import { CategoryContext, CategoryProvider, mutateCategory } from "@/components/categories/CategoryContext";
import { CategoryManager } from "@/components/categories/CategoryManager";
import { CategoryFilter } from "./CategoryFilter";
import { CategoryQuickFilterBar } from "./CategoryQuickFilterBar";
import { ObjectSearch } from "./ObjectSearch";
import { UpcomingOccurrencesDialog } from "./UpcomingOccurrencesDialog";
import {
  CATEGORY_FILTER_STORAGE_KEY,
  allCategoryFilter,
  filterObjectsByCategory,
  parseStoredCategoryFilter,
  sanitizeCategoryFilter,
  type CategoryFilterValue,
} from "@/lib/categories/filter";
import { filterObjectsBySearch } from "@/lib/objects/search";

interface BoardProps {
  initialObjects: ManagedObject[];
  initialError?: string | null;
}

export function Board({ initialObjects, initialError = null }: BoardProps) {
  return <CategoryProvider><BoardContent initialObjects={initialObjects} initialError={initialError} /></CategoryProvider>;
}

function BoardContent({ initialObjects, initialError = null }: BoardProps) {
  const { categories, loading: categoriesLoading } = useContext(CategoryContext);
  const [managingCategories, setManagingCategories] = useState(false);
  const [activityVersions, setActivityVersions] = useState<Record<string, number>>({});
  function toggleMinimized(id: string) {
    setMinimizedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function refreshActivity(objectId: string) {
    setActivityVersions((versions) => ({ ...versions, [objectId]: (versions[objectId] ?? 0) + 1 }));
  }
  function handleEstimateApplied(saved: ManagedObject) {
    setObjects((items) => items.map((item) => item.id === saved.id ? saved : item));
    refreshActivity(saved.id);
  }
  const [objects, setObjects] = useState<ManagedObject[]>(initialObjects.filter((object) => !object.archivedAt));
  const [error, setError] = useState<string | null>(initialError);
  const [archiveStatus, setArchiveStatus] = useState<ObjectStatus | null>(null);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [upcomingOccurrences, setUpcomingOccurrences] = useState<import("@/lib/db/queries").UpcomingOccurrenceSummary[] | null>(null);
  const [upcomingLoading, setUpcomingLoading] = useState(false);
  const [upcomingError, setUpcomingError] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [historicalObject, setHistoricalObject] = useState<ManagedObject | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Pick<ManagedObject, "id" | "title"> | null>(null);
  const [archiveAllOpen, setArchiveAllOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isAICreateOpen, setIsAICreateOpen] = useState(false);
  const [isManualCreateOpen, setIsManualCreateOpen] = useState(false);
  const [isQuickCreateOpen, setIsQuickCreateOpen] = useState(false);
  const [minimizedIds, setMinimizedIds] = useState<Set<string>>(() => new Set(initialObjects.filter((object) => object.status === "idea" || object.status === "done").map((object) => object.id)));
  const [pendingCompleteIds, setPendingCompleteIds] = useState<Set<string>>(new Set());
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilterValue>(allCategoryFilter);
  const [categoryFilterHydrated, setCategoryFilterHydrated] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileStatus, setMobileStatus] = useState<ObjectStatus>(() => initialObjects.some((object) => object.status === "doing") ? "doing" : initialObjects.some((object) => object.status === "ready") ? "ready" : "idea");
  const [mobileCreateOpen, setMobileCreateOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const [boardScrollEdges, setBoardScrollEdges] = useState({ left: false, right: false });

  function updateBoardScrollEdges() {
    const element = boardScrollRef.current;
    if (!element) return;
    const maxScroll = element.scrollWidth - element.clientWidth;
    setBoardScrollEdges({
      left: element.scrollLeft > 2,
      right: maxScroll - element.scrollLeft > 2,
    });
  }

  function scrollBoard(direction: -1 | 1) {
    const element = boardScrollRef.current;
    if (!element) return;
    element.scrollBy({ left: direction * element.clientWidth * 0.75, behavior: "smooth" });
  }

  useEffect(() => {
    const element = boardScrollRef.current;
    if (!element) return;
    updateBoardScrollEdges();
    const observer = new ResizeObserver(updateBoardScrollEdges);
    observer.observe(element);
    window.addEventListener("resize", updateBoardScrollEdges);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateBoardScrollEdges);
    };
  }, []);

  useEffect(() => {
    if (categoriesLoading || categoryFilterHydrated) return;
    try {
      // Hydration restores a browser-only preference after the first client render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCategoryFilter(parseStoredCategoryFilter(window.localStorage.getItem(CATEGORY_FILTER_STORAGE_KEY), categories));
    } catch {
      setCategoryFilter(allCategoryFilter());
    }
    setCategoryFilterHydrated(true);
  }, [categories, categoriesLoading, categoryFilterHydrated]);

  const effectiveCategoryFilter = categoriesLoading
    ? categoryFilter
    : sanitizeCategoryFilter(categoryFilter, categories);
  const visibleObjects = filterObjectsBySearch(filterObjectsByCategory(objects, effectiveCategoryFilter), searchQuery);

  useEffect(() => {
    if (!categoryFilterHydrated) return;
    try { window.localStorage.setItem(CATEGORY_FILTER_STORAGE_KEY, JSON.stringify(effectiveCategoryFilter)); } catch { /* Filtering remains usable without storage. */ }
  }, [effectiveCategoryFilter, categoryFilterHydrated]);

  // Distinguishes a real drag from a plain click so dragging a card does not
  // accidentally open the drawer afterwards.
  const didDrag = useRef(false);
  const cancelDialogTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (cancelDialogTimer.current) clearTimeout(cancelDialogTimer.current); }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const selectedObject = historicalObject ?? objects.find((o) => o.id === selectedId) ?? null;
  const activeObject = objects.find((o) => o.id === activeId) ?? null;
  function handleSelect(id: string) {
    if (didDrag.current) {
      didDrag.current = false;
      return;
    }
    setSelectedId(id);
  }

  function handleDragStart(event: DragStartEvent) {
    if (cancelDialogTimer.current) clearTimeout(cancelDialogTimer.current);
    didDrag.current = true;
    setActiveId(String(event.active.id));
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setActiveId(null);
    window.setTimeout(() => { didDrag.current = false; }, 0);

    if (!over) return;

    const objectId = String(active.id);
    if (over.id === CANCEL_DROP_ID) {
      const object = objects.find((item) => item.id === objectId);
      if (object) {
        // PointerSensor suppresses clicks for 50ms after drop. Open after it
        // detaches so the first confirmation/keep click is not swallowed.
        if (cancelDialogTimer.current) clearTimeout(cancelDialogTimer.current);
        cancelDialogTimer.current = setTimeout(() => { setCancelTarget({ id: object.id, title: object.title }); cancelDialogTimer.current = null; }, 60);
      }
      return; // Drop only requests confirmation; no status/DB mutation yet.
    }

    if (over.id === ARCHIVE_DROP_ID) {
      const object = objects.find((item) => item.id === objectId);
      if (object) {
        const previousObjects = objects;
        setObjects((items) => items.filter((item) => item.id !== objectId));
        setError(null);
        try {
          await handleLifecycle(objectId, "archive");
        } catch {
          setObjects(previousObjects);
          setError("Could not archive the Object. Please try again.");
        }
      }
      return;
    }
    const overId = String(over.id);
    const targetObjectId = overId.startsWith(OBJECT_DROP_PREFIX)
      ? String(over.data.current?.objectId ?? "") || null
      : null;
    const newStatus = targetObjectId
      ? String(over.data.current?.status ?? "")
      : overId;
    if (!isStatus(newStatus)) return;

    const previousObjects = objects;
    const translated = active.rect.current.translated;
    const insertAfter = targetObjectId && translated
      ? translated.top + translated.height / 2 > over.rect.top + over.rect.height / 2
      : false;
    const visibleObjectIds = !searchQuery.trim() && effectiveCategoryFilter.mode === "all"
      ? undefined
      : new Set(visibleObjects.map((object) => object.id));
    const reordered = reorderBoardObjects(objects, objectId, newStatus, targetObjectId, insertAfter, visibleObjectIds);
    if (!reordered) return;
    const currentTargetIds = objects.filter((object) => object.status === newStatus).map((object) => object.id);
    if (currentTargetIds.length === reordered.orderedObjectIds.length && currentTargetIds.every((id, index) => id === reordered.orderedObjectIds[index])) return;

    setObjects(reordered.objects);
    const wasMinimized = minimizedIds.has(objectId);
    if (newStatus === "done") setMinimizedIds((current) => new Set(current).add(objectId));
    setError(null);

    try {
      const savedObjects = await reorderObjectsAction({ objectId, targetStatus: newStatus, orderedObjectIds: reordered.orderedObjectIds });
      setObjects(savedObjects);
      refreshActivity(objectId);
    } catch {
      setObjects(previousObjects);
      if (newStatus === "done" && !wasMinimized) setMinimizedIds((current) => { const next = new Set(current); next.delete(objectId); return next; });
      setError("Could not save the Object's position. Please try again.");
    }
  }

  function handleDragCancel() {
    didDrag.current = false;
    setActiveId(null);
  }

  async function handleMobileMoveStatus(objectId: string, targetStatus: ObjectStatus) {
    const object = objects.find((item) => item.id === objectId);
    if (!object || object.status === targetStatus) return;
    const previousObjects = objects;
    const reordered = reorderBoardObjects(objects, objectId, targetStatus, null, false, new Set(visibleObjects.map((item) => item.id)));
    if (!reordered) return;
    setObjects(reordered.objects);
    const wasMinimized = minimizedIds.has(objectId);
    if (targetStatus === "done") setMinimizedIds((current) => new Set(current).add(objectId));
    setError(null);
    try {
      const savedObjects = await reorderObjectsAction({ objectId, targetStatus, orderedObjectIds: reordered.orderedObjectIds });
      setObjects(savedObjects);
      refreshActivity(objectId);
    } catch {
      setObjects(previousObjects);
      if (targetStatus === "done" && !wasMinimized) setMinimizedIds((current) => { const next = new Set(current); next.delete(objectId); return next; });
      setError("Could not move the Object. Please try again.");
    }
  }

  async function openUpcomingOccurrences() {
    setShowUpcoming(true);
    setUpcomingLoading(true);
    setUpcomingError(false);
    try {
      const response = await fetch("/api/objects/upcoming", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load upcoming occurrences.");
      const data = await response.json();
      setUpcomingOccurrences(data.occurrences);
    } catch {
      setUpcomingError(true);
    } finally {
      setUpcomingLoading(false);
    }
  }

  async function handleToggleChecklist(objectId: string, itemId: string) {
    const object = objects.find((o) => o.id === objectId);
    const item = object?.checklist.find((i) => i.id === itemId);
    if (!object || !item) return;

    const nextCompleted = !item.completed;

    // Optimistic update for instant feedback.
    const updatedChecklist = withDerivedCompletion(object.checklist.map((i) => i.id === itemId ? { ...i, completed: nextCompleted } : i));
    setObjects((prev) => prev.map((o) => o.id === objectId ? { ...o, checklist: updatedChecklist, currentState: `${nextCompleted ? "已完成" : "已重新打开"}：${item.title}`, nextAction: deriveNextAction(updatedChecklist) } : o));
    setError(null);

    try {
      await setChecklistItemCompleted(itemId, nextCompleted); refreshActivity(objectId);
    } catch {
      // Revert on failure so the UI reflects the real database state.
      setObjects((prev) =>
        prev.map((o) =>
          o.id === objectId
              ? { ...o, checklist: withDerivedCompletion(o.checklist.map((i) => i.id === itemId ? { ...i, completed: item.completed } : i)), currentState: object.currentState, nextAction: object.nextAction }
            : o,
        ),
      );
      throw new Error("Could not save checklist changes.");
    }
  }

  async function handleCompleteNextAction(objectId: string, itemId: string) {
    const object = objects.find((o) => o.id === objectId);
    const item = object?.checklist.find((i) => i.id === itemId);
    if (!object || !item || item.completed) return;

    const updatedChecklist = withDerivedCompletion(object.checklist.map((i) => i.id === itemId ? { ...i, completed: true } : i));
    setPendingCompleteIds((current) => new Set(current).add(objectId));
    setObjects((prev) => prev.map((o) => o.id === objectId ? { ...o, checklist: updatedChecklist, currentState: `已完成：${item.title}`, nextAction: deriveNextAction(updatedChecklist) } : o));
    setError(null);

    try {
      await setChecklistItemCompleted(itemId, true);
      refreshActivity(objectId);
    } catch {
      setObjects((prev) => prev.map((o) => o.id === objectId ? object : o));
      setError("Could not complete the checklist item. Please try again.");
    } finally {
      setPendingCompleteIds((current) => { const next = new Set(current); next.delete(objectId); return next; });
    }
  }

  async function handleEditField(objectId: string, field: "title" | "goal" | "currentState" | "nextAction", value: string) {
    const previous = objects.find((item) => item.id === objectId);
    if (!previous) return;
    setObjects((items) => items.map((item) => item.id === objectId ? { ...item, [field]: value } : item));
    try { const saved = await updateObjectFieldsAction({ objectId, field, value }); setObjects((items) => items.map((item) => item.id === objectId ? { ...item, [field]: saved[field] } : item)); refreshActivity(objectId); } catch { setObjects((items) => items.map((item) => item.id === objectId ? { ...item, [field]: previous[field] } : item)); throw new Error("Could not save changes."); }
  }
  async function handleUpdateRecurrence(objectId: string, config: RecurrenceFormInput | null) {
    const previous = objects.find((item) => item.id === objectId);
    if (!previous) return;
    const optimisticRecurrence: RecurrenceConfig | null = config ? { seriesId: previous.recurrence?.seriesId ?? objectId, frequency: config.frequency, interval: config.interval, basis: config.basis, nextDate: config.nextDate, previousOccurrenceId: previous.recurrence?.previousOccurrenceId ?? null, nextOccurrenceId: previous.recurrence?.nextOccurrenceId ?? null } : null;
    setObjects((items) => items.map((item) => item.id === objectId ? { ...item, recurrence: optimisticRecurrence } : item));
    try {
      const saved = await updateObjectRecurrenceAction(objectId, config ? { frequency: config.frequency, interval: config.interval, basis: config.basis, nextDate: config.nextDate } : null);
      setObjects((items) => items.map((item) => item.id === objectId ? saved : item));
      refreshActivity(objectId);
    } catch {
      setObjects((items) => items.map((item) => item.id === objectId ? previous : item));
      throw new Error("Could not save recurrence.");
    }
  }

  async function handleUpdateNote(objectId: string, note: string) {
    const previous = objects.find((item) => item.id === objectId);
    if (!previous) return;
    setObjects((items) => items.map((item) => item.id === objectId ? { ...item, occurrenceNote: note } : item));
    try {
      const saved = await updateOccurrenceNoteAction(objectId, note);
      setObjects((items) => items.map((item) => item.id === objectId ? saved : item));
      refreshActivity(objectId);
    } catch {
      setObjects((items) => items.map((item) => item.id === objectId ? previous : item));
      throw new Error("Could not save note.");
    }
  }

  async function handleUpdateReferenceNote(objectId: string, note: string) {
    const previous = objects.find((item) => item.id === objectId);
    if (!previous) return;
    const optimistic = note.trim() ? note : null;
    setObjects((items) => items.map((item) => item.id === objectId ? { ...item, referenceNote: optimistic } : item));
    try {
      const saved = await updateReferenceNoteAction(objectId, note);
      setObjects((items) => items.map((item) => item.id === objectId ? saved : item));
      refreshActivity(objectId);
    } catch {
      setObjects((items) => items.map((item) => item.id === objectId ? previous : item));
      throw new Error("Could not save reference note.");
    }
  }

  async function handleAddChecklist(objectId: string, title: string, parentId?: string | null) {
    try { const item = await addChecklistItemAction(objectId, title, parentId); refreshActivity(objectId); setObjects((items) => items.map((object) => object.id === objectId ? { ...object, checklist: withDerivedCompletion([...object.checklist, item]), nextAction: deriveNextAction([...object.checklist, item]) } : object)); } catch { throw new Error("Could not add the checklist item."); }
  }

  async function handleRenameChecklist(objectId: string, itemId: string, title: string) {
    const previous = objects.find((object) => object.id === objectId);
    if (!previous) return;
    setObjects((items) => items.map((object) => object.id === objectId ? { ...object, checklist: object.checklist.map((item) => item.id === itemId ? { ...item, title } : item) } : object));
    try { const saved = await renameChecklistItemAction({ objectId, itemId, title }); setObjects((items) => items.map((object) => { if (object.id !== objectId) return object; const checklist = object.checklist.map((item) => item.id === itemId ? saved : item); return { ...object, checklist, nextAction: deriveNextAction(checklist) }; })); refreshActivity(objectId); } catch { setObjects((items) => items.map((object) => object.id === objectId ? previous : object)); throw new Error("Could not rename the checklist item."); }
  }

  async function handleDeleteChecklist(objectId: string, itemId: string) {
    const previous = objects.find((object) => object.id === objectId);
    if (!previous) return;
    setObjects((items) => items.map((object) => {
      if (object.id !== objectId) return object;
      const checklist = removeChecklistSubtree(object.checklist, itemId);
      return { ...object, checklist, nextAction: deriveNextAction(checklist) };
    }));
    try { await deleteChecklistItemAction({ objectId, itemId }); setObjects((items) => items.map((object) => object.id === objectId ? { ...object, nextAction: deriveNextAction(object.checklist) } : object)); refreshActivity(objectId); } catch { setObjects((items) => items.map((object) => object.id === objectId ? previous : object)); throw new Error("Could not delete the checklist item."); }
  }

  async function handleReorderChecklist(objectId: string, parentId: string | null, ids: string[]) {
    const previous = objects.find((object) => object.id === objectId);
    if (!previous) return;
    const updatedChecklist = withDerivedCompletion(previous.checklist.map((item) => { const index = ids.indexOf(item.id); return index >= 0 ? { ...item, parentId, position: index } : item; }));
    setObjects((items) => items.map((object) => object.id === objectId ? { ...object, checklist: updatedChecklist, nextAction: deriveNextAction(updatedChecklist) } : object));
    try { await reorderChecklistItemsAction({ objectId, parentId, orderedItemIds: ids }); refreshActivity(objectId); } catch { setObjects((items) => items.map((object) => object.id === objectId ? previous : object)); throw new Error("Could not reorder the checklist."); }
  }
  async function handleApplyProgress(objectId: string, update: unknown) {
    const response = await fetch(`/api/ai/objects/${objectId}/progress/apply`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ update }) });
    const data = await response.json(); if (!response.ok) throw new ApiError(parseErrorDetail(data, "Could not apply update."));
    setObjects((items) => items.map((item) => item.id === objectId ? data.object : item)); refreshActivity(objectId);
  }
  async function handleApplyReplan(objectId: string, proposal: unknown) { const response = await fetch(`/api/ai/objects/${objectId}/replan/apply`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ proposal }) }); const data = await response.json(); if (!response.ok) throw new ApiError(parseErrorDetail(data, "Could not apply replan.")); setObjects((items) => items.map((item) => item.id === objectId ? data.object : item)); refreshActivity(objectId); }

  async function openArchivedObject(id: string) {
    const response = await fetch(`/api/objects/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load archived Object.");
    const data = await response.json(); setHistoricalObject(data.object); setSelectedId(null);
  }
  function openDependencyObject(id: string) {
    if (objects.some((item) => item.id === id)) { setHistoricalObject(null); setSelectedId(id); }
    else { void openArchivedObject(id).catch(() => {}); }
  }
  async function handleLifecycle(id: string, action: LifecycleAction) {
    const response = await fetch(`/api/objects/${encodeURIComponent(id)}/lifecycle`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...(action === "cancel" ? { confirmed: true } : {}) }) });
    if (!response.ok) throw new Error("Could not save Object action.");
    const { object }: { object: ManagedObject } = await response.json();
    setObjects((items) => object.archivedAt ? items.filter((item) => item.id !== id) : items.some((item) => item.id === id) ? items.map((item) => item.id === id ? object : item) : [...items, object]);
    setHistoricalObject(null); setHistoryVersion((version) => version + 1); refreshActivity(id);
    if (object.archivedAt) { setSelectedId(null); setArchiveStatus(object.status); }
    else if (selectedObject?.id === id) setSelectedId(id);
  }
  async function handleArchiveAll() {
    const targets = visibleObjects.filter((object) => object.status === "done");
    if (!targets.length) return;
    const previousObjects = objects;
    const ids = new Set(targets.map((object) => object.id));
    setObjects((items) => items.filter((item) => !ids.has(item.id)));
    setError(null);
    try {
      await Promise.all(targets.map(async (object) => {
        const response = await fetch(`/api/objects/${encodeURIComponent(object.id)}/lifecycle`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "archive" }) });
        if (!response.ok) throw new Error("Could not archive Object.");
      }));
      setHistoryVersion((version) => version + 1);
    } catch {
      setObjects(previousObjects);
      throw new Error("Could not archive all Done Objects.");
    }
  }
  function handleObjectCreated(object: ManagedObject) {
    setObjects((prev) => [...prev, object]);
    setHistoricalObject(null);
    setSelectedId(object.id);
    setIsAICreateOpen(false);
    setIsManualCreateOpen(false);
  }

  async function handleDeleteObject(id: string) {
    const response = await fetch(`/api/objects/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmed: true }),
    });
    if (!response.ok) throw new Error("Could not delete Object.");
    setObjects((items) => items.filter((item) => item.id !== id));
    setSelectedId(null);
    setHistoricalObject(null);
    setHistoryVersion((version) => version + 1);
  }

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-white">
      <header className="hidden min-h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6 md:flex">
        <div>
          <h1 className="text-base font-semibold text-slate-900">
            Private Manager
          </h1>
          <p className="hidden text-xs text-slate-500 sm:block">
            One object, one complete thing.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <ObjectSearch value={searchQuery} onChange={setSearchQuery} resultCount={visibleObjects.length} />
          <CategoryFilter categories={categories} value={effectiveCategoryFilter} onChange={setCategoryFilter} />
          <button className="btn-secondary" onClick={() => setManagingCategories(true)}>Categories</button>
          <DataExport />
          <form action="/api/auth/logout" method="post">
            <button type="submit" className="btn-secondary">Logout</button>
          </form>
          <button type="button" className="btn-secondary" onClick={() => setIsQuickCreateOpen(true)}>⚡ Quick Create</button>
          <button type="button" className="btn-secondary" onClick={() => setIsManualCreateOpen(true)}>＋ 手动添加</button>
          <button
            type="button"
            onClick={() => setIsAICreateOpen(true)}
            className="btn-primary"
          >
            ✨ AI Create
          </button>
        </div>
      </header>

      <header className="flex shrink-0 flex-col gap-2 border-b border-slate-200 bg-white px-3 py-2 md:hidden">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1"><h1 className="truncate text-base font-semibold text-slate-900">Private Manager</h1><p className="truncate text-[11px] text-slate-500">One object. One complete thing.</p></div>
          <div className="relative">
            <button type="button" aria-label="Create Object" aria-expanded={mobileCreateOpen} className="grid h-10 w-10 place-items-center rounded-lg bg-blue-600 text-xl text-white" onClick={() => { setMobileCreateOpen((value) => !value); setMobileMoreOpen(false); }}>+</button>
            {mobileCreateOpen && <div role="menu" className="absolute right-0 top-11 z-40 min-w-44 rounded-lg border border-slate-200 bg-white p-1.5 shadow-xl"><p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Create Object</p><button type="button" className="mobile-menu-item" onClick={() => { setIsAICreateOpen(true); setMobileCreateOpen(false); }}>✨ AI Create</button><button type="button" className="mobile-menu-item" onClick={() => { setIsQuickCreateOpen(true); setMobileCreateOpen(false); }}>⚡ Quick Create</button><button type="button" className="mobile-menu-item" onClick={() => { setIsManualCreateOpen(true); setMobileCreateOpen(false); }}>＋ Manual Create</button></div>}
          </div>
          <div className="relative">
            <button type="button" aria-label="More Board actions" aria-expanded={mobileMoreOpen} className="grid h-10 w-10 place-items-center rounded-lg border border-slate-200 text-xl text-slate-600" onClick={() => { setMobileMoreOpen((value) => !value); setMobileCreateOpen(false); }}>⋮</button>
            {mobileMoreOpen && <div role="menu" className="absolute right-0 top-11 z-40 min-w-44 rounded-lg border border-slate-200 bg-white p-1.5 shadow-xl"><button type="button" className="mobile-menu-item" onClick={() => { setManagingCategories(true); setMobileMoreOpen(false); }}>Categories</button><DataExport buttonClassName="mobile-menu-item w-full text-left" /><form action="/api/auth/logout" method="post"><button type="submit" className="mobile-menu-item w-full">Logout</button></form></div>}
          </div>
        </div>
        <ObjectSearch value={searchQuery} onChange={setSearchQuery} resultCount={visibleObjects.length} wide />
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {error && (
          <div
            role="alert"
            className="fixed left-1/2 top-4 z-[60] -translate-x-1/2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white shadow-lg"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="ml-3 text-red-100 transition-colors hover:text-white"
            >
              ×
            </button>
          </div>
        )}

        <DndContext id="private-manager-board"
          sensors={sensors}
          collisionDetection={boardCollisionDetection}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <MobileBoard objects={visibleObjects} activeStatus={mobileStatus} onStatusChange={setMobileStatus} onSelect={handleSelect} selectedId={selectedId} minimizedIds={minimizedIds} pendingIds={pendingCompleteIds} onToggleMinimize={toggleMinimized} onCompleteNextAction={handleCompleteNextAction} onMoveStatus={handleMobileMoveStatus} onEstimateApplied={handleEstimateApplied} />
          <div ref={boardScrollRef} onScroll={updateBoardScrollEdges} className="hidden h-full items-start gap-3 overflow-x-auto overflow-y-auto bg-slate-50 p-4 pb-20 sm:gap-4 sm:p-5 sm:pb-20 md:flex">
            {COLUMNS.map((column) => (
              <Column
                key={column.id}
                column={column}
                objects={visibleObjects.filter((o) => o.status === column.id)}
                onSelect={handleSelect}
                selectedId={selectedId}
                minimizedIds={minimizedIds}
                pendingIds={pendingCompleteIds}
                onToggleMinimize={toggleMinimized}
                onCompleteNextAction={handleCompleteNextAction}
                onEstimateApplied={handleEstimateApplied}
                onArchive={() => { setArchiveStatus(column.id); setSelectedId(null); setHistoricalObject(null); }}
                onArchiveAll={column.id === "done" ? () => setArchiveAllOpen(true) : undefined}
                onUpcoming={column.id === "idea" ? () => void openUpcomingOccurrences() : undefined}
              />
            ))}
            {searchQuery.trim() && visibleObjects.length === 0 && <p role="status" className="pointer-events-none fixed left-1/2 top-20 z-10 -translate-x-1/2 rounded-md border border-slate-200 bg-white/90 px-3 py-1.5 text-xs text-slate-500 shadow-sm">No objects match this search</p>}
          </div>

          <CancelDropZone active={activeId !== null} />
          <DragOverlay zIndex={30} style={{ pointerEvents: "none" }}>
            {activeObject ? <ObjectCardOverlay object={activeObject} minimized={minimizedIds.has(activeObject.id)} /> : null}
          </DragOverlay>
        </DndContext>
        <button
          type="button"
          aria-label="Scroll Board left"
          title="Scroll Board left"
          disabled={!boardScrollEdges.left}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => scrollBoard(-1)}
          className="absolute left-2 top-1/2 z-20 hidden h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-slate-200 bg-white/95 text-xl text-slate-700 shadow-md transition hover:bg-white disabled:pointer-events-none disabled:opacity-0 md:grid"
        >‹</button>
        <button
          type="button"
          aria-label="Scroll Board right"
          title="Scroll Board right"
          disabled={!boardScrollEdges.right}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => scrollBoard(1)}
          className="absolute right-2 top-1/2 z-20 hidden h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-slate-200 bg-white/95 text-xl text-slate-700 shadow-md transition hover:bg-white disabled:pointer-events-none disabled:opacity-0 md:grid"
        >›</button>
      </div>

      <CategoryQuickFilterBar categories={categories} value={effectiveCategoryFilter} onChange={setCategoryFilter} />

      {archiveStatus && <ArchiveDrawer key={archiveStatus} status={archiveStatus} version={historyVersion} onClose={() => setArchiveStatus(null)} onOpen={openArchivedObject} onRestore={(id) => handleLifecycle(id, "restore")} onDelete={handleDeleteObject} />}
      {showUpcoming && <UpcomingOccurrencesDialog occurrences={upcomingOccurrences} loading={upcomingLoading} error={upcomingError} onClose={() => setShowUpcoming(false)} />}
      <ObjectDrawer
        onObjectUpdated={(saved) => { setObjects((items) => items.map((item) => item.id === saved.id ? saved : item)); if (historicalObject?.id === saved.id) setHistoricalObject(saved); }}
        onDeleteObject={handleDeleteObject}
        onCategoryChange={async (objectId, categoryId) => {
          await mutateCategory({ action: "assign", objectId, categoryId });
          setObjects((items) => items.map((item) => item.id === objectId ? { ...item, categoryId } : item));
          refreshActivity(objectId);
        }}
        object={selectedObject}
        activityVersion={selectedObject ? activityVersions[selectedObject.id] ?? 0 : 0}
        onClose={() => { setSelectedId(null); setHistoricalObject(null); }}
        onToggleChecklist={handleToggleChecklist}
        onEditField={handleEditField}
        onAddChecklist={handleAddChecklist}
        onRenameChecklist={handleRenameChecklist}
        onDeleteChecklist={handleDeleteChecklist}
        onReorderChecklist={handleReorderChecklist}
        onApplyProgress={handleApplyProgress}
        onApplyReplan={handleApplyReplan}
        onLifecycle={handleLifecycle}
        onOpenObject={openDependencyObject}
        onUpdateRecurrence={handleUpdateRecurrence}
        onUpdateNote={handleUpdateNote}
        onUpdateReferenceNote={handleUpdateReferenceNote}
        onRefreshActivity={refreshActivity}
      />

      {cancelTarget && <CancelObjectDialog key={cancelTarget.id} object={cancelTarget} onClose={() => setCancelTarget(null)} onConfirm={() => handleLifecycle(cancelTarget.id, "cancel")} />}
      {archiveAllOpen && <ArchiveAllDialog count={visibleObjects.filter((o) => o.status === "done").length} onClose={() => setArchiveAllOpen(false)} onConfirm={handleArchiveAll} />}

      {isManualCreateOpen && <ManualCreateDialog onClose={() => setIsManualCreateOpen(false)} onCreated={handleObjectCreated} />}
      <AICreateDialog
        open={isAICreateOpen}
        onClose={() => setIsAICreateOpen(false)}
        onCreated={handleObjectCreated}
      />
      <QuickCreateDialog
        open={isQuickCreateOpen}
        onClose={() => setIsQuickCreateOpen(false)}
        onCreated={handleObjectCreated}
      />
      {managingCategories && <CategoryManager onClose={() => setManagingCategories(false)} />}
    </main>
  );
}

