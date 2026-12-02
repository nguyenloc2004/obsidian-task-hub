import { setIcon } from "obsidian";
import { addDays, shortDate, todayStr } from "./dates";
import { describeRepeat } from "./recurrence";
import { SORTERS, SortMode, byCompletedDesc } from "./sorting";
import type { TaskStore } from "./taskStore";
import { PRIORITIES, STATUSES, Task, TaskStatus } from "./types";

export interface BoardOptions {
  selected: string | null;
  /** Cột "Đã xong" chỉ hiện task xong trong N ngày gần nhất. */
  doneVisibleDays: number;
  showAllDone: boolean;
  sortMode: SortMode;
}

export interface BoardHandlers {
  onSelect(path: string): void;
  onOpen(path: string): void;
  onCreate(status: TaskStatus): void;
  /** `columnPaths`: thứ tự card trong cột đích sau khi thả. */
  onDrop(path: string, status: TaskStatus, columnPaths: string[]): void;
  onContextMenu(evt: MouseEvent, path: string): void;
  onToggleShowAllDone(): void;
  onArchiveOldDone(tasks: Task[]): void;
}

const DRAG_TYPE = "text/x-task-hub-path";

/** Board kiểu Linear: 3 cột trạng thái, kéo card giữa các cột / trong cột. */
export function renderBoard(
  el: HTMLElement,
  tasks: Task[],
  store: TaskStore,
  opts: BoardOptions,
  h: BoardHandlers,
): void {
  el.empty();
  el.addClass("th-board");
  const today = todayStr();
  const doneCutoff = addDays(today, -opts.doneVisibleDays);

  // Vạch báo vị trí thả khi sắp xếp thủ công (dùng chung cho cả board).
  const indicator = createDiv({ cls: "th-drop-indicator" });
  const clearIndicator = () => indicator.detach();

  for (const s of STATUSES) {
    const isDone = s.id === "done";
    const manual = opts.sortMode === "manual" && !isDone;
    const all = tasks.filter((t) => t.status === s.id).sort(isDone ? byCompletedDesc : SORTERS[opts.sortMode]);
    const hidden = isDone ? all.filter((t) => (t.completed ?? "") < doneCutoff) : [];
    const items = isDone && !opts.showAllDone ? all.filter((t) => (t.completed ?? "") >= doneCutoff) : all;

    const col = el.createDiv({ cls: `th-column th-status-${s.id}` });

    const head = col.createDiv({ cls: "th-column-head" });
    head.createSpan({ cls: "th-status-dot" });
    head.createSpan({ cls: "th-column-title", text: s.label });
    head.createSpan({ cls: "th-column-count", text: String(items.length) });
    const add = head.createEl("button", {
      cls: "clickable-icon th-column-add",
      attr: { "aria-label": "Thêm task" },
    });
    setIcon(add, "plus");
    add.addEventListener("click", () => h.onCreate(s.id));

    const list = col.createDiv({ cls: "th-column-list" });

    col.addEventListener("dragover", (e) => {
      if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      col.addClass("is-drag-over");
      if (!manual) {
        clearIndicator();
        return;
      }
      const after = cardAfter(list, e.clientY);
      if (after) {
        if (indicator.nextSibling !== after) list.insertBefore(indicator, after);
      } else if (list.lastChild !== indicator) {
        list.appendChild(indicator);
      }
    });
    col.addEventListener("dragleave", (e) => {
      if (col.contains(e.relatedTarget as Node | null)) return;
      col.removeClass("is-drag-over");
      if (indicator.parentElement === list) clearIndicator();
    });
    col.addEventListener("drop", (e) => {
      const path = e.dataTransfer?.getData(DRAG_TYPE);
      col.removeClass("is-drag-over");
      if (!path) return;
      e.preventDefault();
      // Cập nhật giao diện ngay (optimistic), file được ghi sau.
      const card = el.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);
      if (card) {
        if (manual && indicator.parentElement === list) list.insertBefore(card, indicator);
        else if (card.parentElement !== list) list.prepend(card);
      }
      clearIndicator();
      list.querySelector(".th-empty")?.remove();
      const columnPaths = Array.from(list.querySelectorAll<HTMLElement>(".th-card"))
        .map((c) => c.dataset.path ?? "")
        .filter(Boolean);
      h.onDrop(path, s.id, columnPaths);
    });

    for (const t of items) {
      renderCard(list, t, store, today, opts.selected, h).addEventListener("dragend", clearIndicator);
    }
    if (items.length === 0) list.createDiv({ cls: "th-empty", text: "Kéo task vào đây" });

    if (isDone && hidden.length > 0) {
      const foot = col.createDiv({ cls: "th-column-foot" });
      const toggle = foot.createEl("button", {
        cls: "th-link-btn",
        text: opts.showAllDone
          ? `Chỉ hiện ${opts.doneVisibleDays} ngày gần nhất`
          : `Xem tất cả (${hidden.length} task cũ hơn ${opts.doneVisibleDays} ngày)`,
      });
      toggle.addEventListener("click", () => h.onToggleShowAllDone());
      const archive = foot.createEl("button", { cls: "th-link-btn" });
      setIcon(archive.createSpan({ cls: "th-btn-icon" }), "archive");
      archive.createSpan({ text: `Lưu trữ ${hidden.length} task cũ` });
      archive.addEventListener("click", () => h.onArchiveOldDone(hidden));
    }
  }
}

/** Card đầu tiên nằm dưới con trỏ chuột (để chèn vạch báo phía trước nó). */
function cardAfter(list: HTMLElement, y: number): HTMLElement | null {
  for (const c of Array.from(list.querySelectorAll<HTMLElement>(".th-card:not(.is-dragging)"))) {
    const r = c.getBoundingClientRect();
    if (y < r.top + r.height / 2) return c;
  }
  return null;
}

function badge(meta: HTMLElement, icon: string, text: string, cls = "", label?: string): HTMLElement {
  const b = meta.createSpan({ cls: `th-badge ${cls}`.trim(), attr: label ? { "aria-label": label } : {} });
  setIcon(b.createSpan({ cls: "th-badge-icon" }), icon);
  b.createSpan({ text });
  return b;
}

function renderCard(
  list: HTMLElement,
  t: Task,
  store: TaskStore,
  today: string,
  selected: string | null,
  h: BoardHandlers,
): HTMLElement {
  const card = list.createDiv({
    cls: `th-card th-priority-${t.priority}`,
    attr: { draggable: "true", "data-path": t.file.path },
  });
  if (t.file.path === selected) card.addClass("is-selected");
  if (t.color) card.addClasses(["has-color", `th-color-${t.color}`]);

  const parent = t.parent ? store.getTask(t.parent) : undefined;
  if (parent) {
    const p = card.createDiv({ cls: "th-card-parent" });
    setIcon(p.createSpan({ cls: "th-badge-icon" }), "corner-down-right");
    p.createSpan({ text: parent.title });
  }
  card.createDiv({ cls: "th-card-title", text: t.title });
  const meta = card.createDiv({ cls: "th-card-meta" });

  if (t.status === "done" && t.completed) {
    badge(meta, "check", shortDate(t.completed), "th-completed", "Ngày xong");
  } else {
    if (t.priority !== "none") {
      const label = PRIORITIES.find((p) => p.id === t.priority)?.label ?? t.priority;
      meta.createSpan({ cls: `th-badge th-badge-priority-${t.priority}`, text: label });
    }
    if (t.due) {
      const due = badge(meta, "calendar", shortDate(t.due), "th-due", "Hạn");
      if (t.due < today) due.addClass("is-overdue");
    }
  }

  const kids = store.getChildren(t.file.path);
  if (kids.length > 0) {
    const done = kids.filter((k) => k.status === "done").length;
    badge(meta, "list-tree", `${done}/${kids.length}`, done === kids.length ? "th-complete" : "", "Task con đã xong");
  }
  if (t.checklist) {
    const { done, total } = t.checklist;
    badge(meta, "list-checks", `${done}/${total}`, done === total ? "th-complete" : "", "Checklist đã tick");
  }
  if (t.repeat) badge(meta, "repeat", "", "th-repeat", `Lặp lại: ${describeRepeat(t.repeat)}`);
  const related = store.getRelated(t.file.path).filter((r) => !r.isTask).length;
  if (related > 0) badge(meta, "file-text", String(related), "", `${related} note liên quan`);
  if (t.project) meta.createSpan({ cls: "th-badge th-project", text: t.project });

  card.addEventListener("dragstart", (e) => {
    e.dataTransfer?.setData(DRAG_TYPE, t.file.path);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    card.addClass("is-dragging");
  });
  card.addEventListener("dragend", () => card.removeClass("is-dragging"));
  card.addEventListener("click", () => h.onSelect(t.file.path));
  card.addEventListener("dblclick", () => h.onOpen(t.file.path));
  card.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    h.onContextMenu(e, t.file.path);
  });
  return card;
}
