import { App, Component, MarkdownRenderer, Notice, setIcon } from "obsidian";
import { shortDate, todayStr } from "./dates";
import { TextPromptModal } from "./modals";
import { REPEAT_PRESETS, parseRepeat } from "./recurrence";
import type { TaskStore } from "./taskStore";
import { LinkDirection, PRIORITIES, Priority, STATUSES, TASK_COLORS, Task, TaskStatus } from "./types";

export interface DetailHandlers {
  onClose(): void;
  onSelect(path: string): void;
  onOpenPath(path: string): void;
  onLinkExisting(task: Task): void;
  onCreateNote(task: Task): void;
  onCreateSubtask(task: Task): void;
}

const DIRECTION_ICON: Record<LinkDirection, { icon: string; label: string }> = {
  out: { icon: "arrow-right", label: "Task link tới note này" },
  in: { icon: "arrow-left", label: "Note này link tới task" },
  both: { icon: "arrow-left-right", label: "Link hai chiều" },
};

/** Mỗi lần vẽ lại panel thì huỷ component cũ (giải phóng phần markdown đã render). */
const renderComponents = new WeakMap<HTMLElement, Component>();

/** Panel chi tiết bên phải: thuộc tính, mô tả, task con, note liên quan. */
export function renderDetail(
  el: HTMLElement,
  task: Task | undefined,
  store: TaskStore,
  app: App,
  h: DetailHandlers,
): void {
  renderComponents.get(el)?.unload();
  el.empty();
  delete el.dataset.editing;
  el.toggleClass("is-hidden", !task);
  if (!task) {
    delete el.dataset.path;
    return;
  }
  el.dataset.path = task.file.path;
  const comp = new Component();
  comp.load();
  renderComponents.set(el, comp);

  const parent = task.parent ? store.getTask(task.parent) : undefined;
  if (parent) {
    const p = el.createDiv({ cls: "th-detail-parent" });
    setIcon(p.createSpan({ cls: "th-badge-icon" }), "corner-left-up");
    const a = p.createEl("a", { text: parent.title, attr: { "aria-label": "Mở task cha" } });
    a.addEventListener("click", () => h.onSelect(parent.file.path));
  }

  const head = el.createDiv({ cls: "th-detail-head" });
  const title = head.createEl("a", { cls: "th-detail-title", text: task.title });
  title.addEventListener("click", () => h.onOpenPath(task.file.path));
  const close = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Đóng" } });
  setIcon(close, "x");
  close.addEventListener("click", () => h.onClose());

  const fields = el.createDiv({ cls: "th-detail-fields" });
  const field = (label: string) => {
    const row = fields.createDiv({ cls: "th-field" });
    row.createSpan({ cls: "th-field-label", text: label });
    return row;
  };

  selectField(field("Trạng thái"), STATUSES, task.status, (v: TaskStatus) => store.setStatus(task, v));
  selectField(field("Ưu tiên"), PRIORITIES, task.priority, (v: Priority) => store.setPriority(task, v));
  colorField(field("Màu"), task, store);
  inputField(field("Hạn"), "date", task.due, (v) => store.setSchedule(task, { due: v }));
  inputField(field("Bắt đầu"), "datetime-local", task.start, (v) => store.setSchedule(task, { start: v }));
  inputField(field("Kết thúc"), "datetime-local", task.end, (v) => store.setSchedule(task, { end: v }));
  repeatField(field("Lặp lại"), task, store, app);
  if (task.completed) field("Xong ngày").createSpan({ text: shortDate(task.completed) });

  descriptionSection(el, task, store, app, comp);
  subtaskSection(el, task, store, h);

  const related = store.getRelated(task.file.path).filter((r) => !r.isTask);
  el.createEl("h4", { cls: "th-detail-section", text: `Note liên quan (${related.length})` });
  if (related.length === 0) {
    el.createEl("p", {
      cls: "th-muted",
      text: "Chưa có note nào. Gắn note nghiên cứu, ghi chú... để xem tại đây.",
    });
  } else {
    const ul = el.createEl("ul", { cls: "th-related" });
    for (const r of related) {
      const li = ul.createEl("li");
      const dir = DIRECTION_ICON[r.direction];
      setIcon(li.createSpan({ cls: "th-related-dir", attr: { "aria-label": dir.label } }), dir.icon);
      const a = li.createEl("a", { text: r.file.basename });
      a.addEventListener("click", () => h.onOpenPath(r.file.path));
    }
  }

  const actions = el.createDiv({ cls: "th-detail-actions" });
  button(actions, "link", "Gắn note có sẵn", () => h.onLinkExisting(task));
  button(actions, "file-plus", "Tạo note mới", () => h.onCreateNote(task));
}

/** Mục "Task con": tiến độ, tick nhanh, bấm tên để chuyển sang task con. */
function subtaskSection(el: HTMLElement, task: Task, store: TaskStore, h: DetailHandlers): void {
  const kids = store.getChildren(task.file.path);
  const done = kids.filter((k) => k.status === "done").length;
  const head = el.createDiv({ cls: "th-detail-section-head" });
  head.createEl("h4", {
    cls: "th-detail-section",
    text: kids.length ? `Task con (${done}/${kids.length})` : "Task con",
  });
  const add = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Thêm task con" } });
  setIcon(add, "plus");
  add.addEventListener("click", () => h.onCreateSubtask(task));

  if (kids.length === 0) {
    el.createEl("p", { cls: "th-muted", text: "Chia task lớn thành các task con, mỗi task con là một note riêng." });
    return;
  }
  const bar = el.createDiv({ cls: "th-progress" });
  bar.createDiv({ cls: "th-progress-fill" }).style.width = `${Math.round((done / kids.length) * 100)}%`;

  const today = todayStr();
  const ul = el.createEl("ul", { cls: "th-subtasks" });
  for (const k of kids) {
    const li = ul.createEl("li", { cls: `th-status-${k.status}` });
    const check = li.createSpan({
      cls: `th-sub-check th-sub-check-${k.status}`,
      attr: { "aria-label": k.status === "done" ? "Đánh dấu chưa làm" : "Đánh dấu đã xong" },
    });
    if (k.status === "done") setIcon(check, "check");
    check.addEventListener("click", () => void store.setStatus(k, k.status === "done" ? "todo" : "done"));
    const a = li.createEl("a", { cls: "th-sub-title", text: k.title });
    a.addEventListener("click", () => h.onSelect(k.file.path));
    if (k.due && k.status !== "done") {
      const due = li.createSpan({ cls: "th-sub-due", text: shortDate(k.due) });
      if (k.due < today) due.addClass("is-overdue");
    }
  }
}

/** Mục "Mô tả": hiện markdown đã render; bấm bút chì (hoặc chỗ trống) để sửa ngay trong panel. */
function descriptionSection(el: HTMLElement, task: Task, store: TaskStore, app: App, comp: Component): void {
  const head = el.createDiv({ cls: "th-detail-section-head" });
  head.createEl("h4", { cls: "th-detail-section", text: "Mô tả" });
  const editBtn = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Sửa mô tả" } });
  setIcon(editBtn, "pencil");
  const box = el.createDiv({ cls: "th-desc" });
  let current = "";

  const showView = async (): Promise<void> => {
    delete el.dataset.editing;
    box.empty();
    box.removeClass("is-editing");
    current = await store.getDescription(task);
    if (!box.isConnected) return; // panel đã được vẽ lại trong lúc chờ đọc file
    if (!current) {
      const p = box.createEl("p", { cls: "th-muted th-desc-empty", text: "Chưa có mô tả. Bấm để thêm." });
      p.addEventListener("click", showEdit);
      return;
    }
    const md = box.createDiv({ cls: "th-desc-md markdown-rendered" });
    await MarkdownRenderer.render(app, current, md, task.file.path, comp);
  };

  const showEdit = (): void => {
    // Đánh dấu đang sửa để view không vẽ lại panel (mất chữ đang gõ) khi vault thay đổi.
    el.dataset.editing = "1";
    box.empty();
    box.addClass("is-editing");
    const ta = box.createEl("textarea", {
      cls: "th-desc-input",
      attr: { placeholder: "Mô tả task (hỗ trợ markdown, checklist - [ ] ...)" },
    });
    ta.value = current;
    const fit = () => {
      ta.style.height = "auto";
      ta.style.height = `${Math.max(120, ta.scrollHeight + 2)}px`;
    };
    ta.addEventListener("input", fit);

    const actions = box.createDiv({ cls: "th-desc-actions" });
    actions.createSpan({ cls: "th-muted", text: "Ctrl+Enter lưu · Esc huỷ" });
    const cancel = actions.createEl("button", { text: "Huỷ" });
    const save = actions.createEl("button", { cls: "mod-cta", text: "Lưu" });

    const doSave = async () => {
      await store.setDescription(task, ta.value);
      void showView();
    };
    save.addEventListener("click", () => void doSave());
    cancel.addEventListener("click", () => void showView());
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void doSave();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        void showView();
      }
    });
    window.setTimeout(() => {
      fit();
      ta.focus();
    }, 0);
  };

  editBtn.addEventListener("click", showEdit);
  // Link [[...]] trong mô tả: tự xử lý vì view riêng không tự mở link như trong note.
  box.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest("a.internal-link");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("data-href") ?? a.getAttribute("href");
    if (href) void app.workspace.openLinkText(href, task.file.path, true);
  });

  void showView();
}

const CUSTOM_REPEAT = "__custom__";

/** Chọn quy tắc lặp; "Tuỳ chỉnh…" cho phép gõ, ví dụ "every 2 weeks", "every mon, thu". */
function repeatField(row: HTMLElement, task: Task, store: TaskStore, app: App): void {
  const sel = row.createEl("select", { cls: "dropdown" });
  sel.createEl("option", { value: "", text: "Không lặp" });
  for (const p of REPEAT_PRESETS) sel.createEl("option", { value: p.value, text: p.label });
  const current = task.repeat?.toLowerCase() ?? "";
  if (current && !REPEAT_PRESETS.some((p) => p.value === current)) {
    sel.createEl("option", { value: current, text: `Tuỳ chỉnh: ${task.repeat}` });
  }
  sel.createEl("option", { value: CUSTOM_REPEAT, text: "Tuỳ chỉnh…" });
  sel.value = current;
  if (task.repeat && !parseRepeat(task.repeat)) sel.addClass("is-invalid");

  sel.addEventListener("change", () => {
    if (sel.value !== CUSTOM_REPEAT) {
      void store.setRepeat(task, sel.value || null);
      return;
    }
    sel.value = current;
    new TextPromptModal(
      app,
      "Quy tắc lặp",
      "every 2 weeks · every mon, thu · every 3 days",
      (v) => {
        if (!parseRepeat(v)) {
          new Notice(`Không hiểu "${v}". Ví dụ: daily, weekly, every 2 weeks, every mon, thu`);
          return;
        }
        void store.setRepeat(task, v.trim());
      },
      { initial: task.repeat ?? "", submitText: "Lưu" },
    ).open();
  });
}

function selectField<T extends string>(
  row: HTMLElement,
  options: { id: T; label: string }[],
  value: T,
  onChange: (v: T) => Promise<void>,
): void {
  const sel = row.createEl("select", { cls: "dropdown" });
  for (const o of options) sel.createEl("option", { value: o.id, text: o.label });
  sel.value = value;
  sel.addEventListener("change", () => void onChange(sel.value as T));
}

function colorField(row: HTMLElement, task: Task, store: TaskStore): void {
  const wrap = row.createDiv({ cls: "th-swatches" });
  const add = (cls: string, label: string, active: boolean, onClick: () => void) => {
    const b = wrap.createEl("button", { cls: `th-swatch-btn ${cls}`, attr: { "aria-label": label } });
    b.createSpan({ cls: `th-swatch ${cls}` });
    if (active) b.addClass("is-active");
    b.addEventListener("click", onClick);
  };
  add("th-swatch-none", "Theo trạng thái", task.color === null, () => void store.setColor(task, null));
  for (const c of TASK_COLORS) {
    add(`th-color-${c.id}`, c.label, task.color === c.id, () => void store.setColor(task, c.id));
  }
}

function inputField(
  row: HTMLElement,
  type: "date" | "datetime-local",
  value: string | null,
  onChange: (v: string | null) => Promise<void>,
): void {
  const input = row.createEl("input", { type });
  input.value = value ?? "";
  input.addEventListener("change", () => void onChange(input.value || null));
}

function button(parent: HTMLElement, icon: string, text: string, onClick: () => void): void {
  const b = parent.createEl("button");
  setIcon(b.createSpan({ cls: "th-btn-icon" }), icon);
  b.createSpan({ text });
  b.addEventListener("click", onClick);
}
