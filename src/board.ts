import { setIcon } from "obsidian";
import { addDays, shortDate, todayStr } from "./dates";
import type { TaskStore } from "./taskStore";
import { PRIORITIES, Priority, STATUSES, Task, TaskStatus } from "./types";

export interface BoardOptions {
  selected: string | null;
  /** Cột "Đã xong" chỉ hiện task xong trong N ngày gần nhất. */
  doneVisibleDays: number;
  showAllDone: boolean;
}

export interface BoardHandlers {
  onSelect(path: string): void;
  onOpen(path: string): void;
  onCreate(status: TaskStatus): void;
  onMove(path: string, status: TaskStatus): void;
  onContextMenu(evt: MouseEvent, path: string): void;
  onToggleShowAllDone(): void;
  onArchiveOldDone(tasks: Task[]): void;
}

const DRAG_TYPE = "text/x-task-hub-path";
const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };

/** Ưu tiên cao trước, rồi hạn gần trước, rồi theo tên. */
export function sortTasks(a: Task, b: Task): number {
  return (
    PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
    (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
    a.title.localeCompare(b.title)
  );
}

/** Cột "Đã xong": xong gần nhất lên đầu. */
function sortDone(a: Task, b: Task): number {
  return (b.completed ?? "").localeCompare(a.completed ?? "") || a.title.localeCompare(b.title);
}

/** Board kiểu Linear: 3 cột trạng thái, kéo thả card giữa các cột để đổi status. */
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

  for (const s of STATUSES) {
    const all = tasks.filter((t) => t.status === s.id);
    let items = all;
    let hidden: Task[] = [];
    if (s.id === "done") {
      all.sort(sortDone);
      hidden = all.filter((t) => (t.completed ?? "") < doneCutoff);
      if (!opts.showAllDone) items = all.filter((t) => (t.completed ?? "") >= doneCutoff);
    } else {
      all.sort(sortTasks);
    }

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
    });
    col.addEventListener("dragleave", (e) => {
      if (!col.contains(e.relatedTarget as Node | null)) col.removeClass("is-drag-over");
    });
    col.addEventListener("drop", (e) => {
      const path = e.dataTransfer?.getData(DRAG_TYPE);
      col.removeClass("is-drag-over");
      if (!path) return;
      e.preventDefault();
      // Cập nhật giao diện ngay (optimistic), file được ghi sau.
      const card = el.querySelector(`[data-path="${CSS.escape(path)}"]`);
      if (card && card.parentElement !== list) list.prepend(card);
      h.onMove(path, s.id);
    });

    for (const t of items) renderCard(list, t, store, today, opts.selected, h);
    if (items.length === 0) list.createDiv({ cls: "th-empty", text: "Kéo task vào đây" });

    if (s.id === "done" && hidden.length > 0) {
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

function renderCard(
  list: HTMLElement,
  t: Task,
  store: TaskStore,
  today: string,
  selected: string | null,
  h: BoardHandlers,
): void {
  const card = list.createDiv({
    cls: `th-card th-priority-${t.priority}`,
    attr: { draggable: "true", "data-path": t.file.path },
  });
  if (t.file.path === selected) card.addClass("is-selected");
  if (t.color) card.addClasses(["has-color", `th-color-${t.color}`]);

  card.createDiv({ cls: "th-card-title", text: t.title });
  const meta = card.createDiv({ cls: "th-card-meta" });

  if (t.status === "done" && t.completed) {
    const done = meta.createSpan({ cls: "th-badge th-completed" });
    setIcon(done.createSpan({ cls: "th-badge-icon" }), "check");
    done.createSpan({ text: shortDate(t.completed) });
  } else {
    if (t.priority !== "none") {
      const label = PRIORITIES.find((p) => p.id === t.priority)?.label ?? t.priority;
      meta.createSpan({ cls: `th-badge th-badge-priority-${t.priority}`, text: label });
    }
    if (t.due) {
      const due = meta.createSpan({ cls: "th-badge th-due" });
      setIcon(due.createSpan({ cls: "th-badge-icon" }), "calendar");
      due.createSpan({ text: shortDate(t.due) });
      if (t.due < today) due.addClass("is-overdue");
    }
  }
  const related = store.getRelated(t.file.path).length;
  if (related > 0) {
    const r = meta.createSpan({ cls: "th-badge", attr: { "aria-label": `${related} note liên quan` } });
    setIcon(r.createSpan({ cls: "th-badge-icon" }), "file-text");
    r.createSpan({ text: String(related) });
  }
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
}
