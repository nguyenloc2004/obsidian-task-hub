import { HoverParent, HoverPopover, ItemView, TFile, ViewStateResult, WorkspaceLeaf, debounce, setIcon } from "obsidian";
import { renderBoard } from "./board";
import { NotesMode, TaskCalendar } from "./calendar";
import { todayStr } from "./dates";
import { renderDetail } from "./detail";
import { EMPTY_FILTER, TaskFilter, fold, isFilterActive, matchTask } from "./filter";
import type TaskHubPlugin from "./main";
import { ConfirmModal, NoteSuggestModal, TextPromptModal } from "./modals";
import { SORT_LABELS, SortMode } from "./sorting";
import { showTaskMenu } from "./taskMenu";
import { NewTaskInit, PRIORITIES, Priority, TASK_COLORS, Task, TaskColor } from "./types";

export const VIEW_TYPE_TASK_HUB = "task-hub-view";
type Mode = "board" | "calendar";

/** Phần trạng thái được Obsidian lưu lại (workspace.json), mở lại vẫn giữ bộ lọc / chế độ xem. */
interface HubViewState {
  mode?: Mode;
  filter?: Partial<TaskFilter>;
  sortMode?: SortMode;
  notesMode?: NotesMode;
}

/** Màn hình chính: thanh công cụ + thanh lọc + (board | lịch) + panel chi tiết task. */
export class TaskHubView extends ItemView implements HoverParent {
  hoverPopover: HoverPopover | null = null;
  private notesMode: NotesMode = "compact";
  private mode: Mode;
  /**
   * Task đang chọn: giữ theo id để đổi tên / lưu trữ vẫn không mất chọn.
   * `selectedPath` dùng tạm cho task vừa tạo, khi plugin chưa đọc được id của nó.
   */
  private selectedId: string | null = null;
  private selectedPath: string | null = null;
  private showAllDone = false;
  private filter: TaskFilter = { ...EMPTY_FILTER };
  private sortMode: SortMode = "manual";
  private built = false;

  private tabs = new Map<Mode, HTMLElement>();
  private boardEl!: HTMLElement;
  private calendarEl!: HTMLElement;
  private detailEl!: HTMLElement;
  private calendar!: TaskCalendar;

  // Thanh lọc
  private searchInput!: HTMLInputElement;
  private projectSel!: HTMLSelectElement;
  private prioritySel!: HTMLSelectElement;
  private colorSel!: HTMLSelectElement;
  private overdueBtn!: HTMLElement;
  private clearBtn!: HTMLElement;
  private countEl!: HTMLElement;
  private sortWrap!: HTMLElement;
  private sortSel!: HTMLSelectElement;

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: TaskHubPlugin,
  ) {
    super(leaf);
    this.mode = plugin.settings.defaultMode;
  }

  getViewType(): string {
    return VIEW_TYPE_TASK_HUB;
  }

  getDisplayText(): string {
    return "Task Hub";
  }

  getIcon(): string {
    return "calendar-check";
  }

  getState(): Record<string, unknown> {
    return { ...super.getState(), mode: this.mode, filter: this.filter, sortMode: this.sortMode, notesMode: this.notesMode };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const s = (state ?? {}) as HubViewState;
    if (s.mode === "board" || s.mode === "calendar") this.mode = s.mode;
    if (s.sortMode && s.sortMode in SORT_LABELS) this.sortMode = s.sortMode;
    if (s.filter) this.filter = { ...EMPTY_FILTER, ...s.filter };
    if (s.notesMode === "off" || s.notesMode === "compact" || s.notesMode === "detailed") this.notesMode = s.notesMode;
    if (this.built) {
      this.syncFilterUi();
      this.setMode(this.mode);
    }
    await super.setState(state, result);
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("th-root");

    const toolbar = root.createDiv({ cls: "th-toolbar" });
    const modes: [Mode, string, string][] = [
      ["board", "Board", "kanban"],
      ["calendar", "Lịch", "calendar-days"],
    ];
    for (const [mode, label, icon] of modes) {
      const b = toolbar.createEl("button", { cls: "th-tab" });
      setIcon(b.createSpan({ cls: "th-btn-icon" }), icon);
      b.createSpan({ text: label });
      b.addEventListener("click", () => {
        this.setMode(mode);
        this.app.workspace.requestSaveLayout();
      });
      this.tabs.set(mode, b);
    }
    toolbar.createDiv({ cls: "th-spacer" });
    const add = toolbar.createEl("button", { cls: "mod-cta", text: "+ Task mới" });
    add.addEventListener("click", () => this.promptCreateTask({}));

    this.buildFilterBar(root);

    const body = root.createDiv({ cls: "th-body" });
    const main = body.createDiv({ cls: "th-main" });
    this.boardEl = main.createDiv();
    this.calendarEl = main.createDiv({ cls: "th-calendar" });
    this.detailEl = body.createDiv({ cls: "th-detail is-hidden" });

    this.calendar = new TaskCalendar(
      this.calendarEl,
      this.plugin.store,
      () => this.plugin.settings,
      () => this.visibleTasks(),
      {
        onSelect: (p) => this.select(p),
        onOpen: (p) => this.openPath(p),
        onCreate: (init) => this.promptCreateTask(init),
        onContextMenu: (e, p) => this.showMenu(e, p),
        onToggleDone: (p) => {
          const t = this.plugin.store.getTask(p);
          if (t) void this.plugin.store.setStatus(t, t.status === "done" ? "todo" : "done");
        },
        getNotes: (start, end) => this.visibleNotes(start, end),
        getNotesMode: () => this.notesMode,
        onNotesModeChange: (mode) => {
          this.notesMode = mode;
          this.refresh();
          this.app.workspace.requestSaveLayout();
        },
        onOpenNote: (file) => void this.app.workspace.getLeaf("tab").openFile(file),
        onHoverNote: (evt, el, file) =>
          this.app.workspace.trigger("hover-link", {
            event: evt,
            source: VIEW_TYPE_TASK_HUB,
            hoverParent: this,
            targetEl: el,
            linktext: file.path,
            sourcePath: "",
          }),
      },
    );

    this.registerEvent(this.plugin.store.on("changed", () => this.refresh()));
    // Note thường chỉ hiện trên lịch → chỉ vẽ lại khi đang ở tab lịch.
    this.registerEvent(
      this.plugin.notes.on("changed", () => {
        if (this.mode === "calendar") this.refresh();
      }),
    );
    this.built = true;
    this.syncFilterUi();
    this.setMode(this.mode);
  }

  async onClose(): Promise<void> {
    this.calendar?.destroy();
  }

  // ---------- Thanh lọc ----------

  private buildFilterBar(root: HTMLElement): void {
    const bar = root.createDiv({ cls: "th-filterbar" });

    const search = bar.createDiv({ cls: "th-search" });
    setIcon(search.createSpan({ cls: "th-search-icon" }), "search");
    this.searchInput = search.createEl("input", { type: "search", attr: { placeholder: "Tìm task..." } });
    const onSearch = debounce(() => this.updateFilter({ query: this.searchInput.value }), 120, true);
    this.searchInput.addEventListener("input", () => onSearch());

    this.projectSel = bar.createEl("select", { cls: "dropdown" });
    this.projectSel.addEventListener("change", () => this.updateFilter({ project: this.projectSel.value }));

    this.prioritySel = bar.createEl("select", { cls: "dropdown" });
    this.prioritySel.createEl("option", { value: "", text: "Mọi ưu tiên" });
    for (const p of PRIORITIES) this.prioritySel.createEl("option", { value: p.id, text: p.label });
    this.prioritySel.addEventListener("change", () =>
      this.updateFilter({ priority: this.prioritySel.value as Priority | "" }),
    );

    this.colorSel = bar.createEl("select", { cls: "dropdown" });
    this.colorSel.createEl("option", { value: "", text: "Mọi màu" });
    for (const c of TASK_COLORS) this.colorSel.createEl("option", { value: c.id, text: c.label });
    this.colorSel.addEventListener("change", () =>
      this.updateFilter({ color: this.colorSel.value as TaskColor | "" }),
    );

    this.overdueBtn = bar.createEl("button", { cls: "th-chip" });
    setIcon(this.overdueBtn.createSpan({ cls: "th-btn-icon" }), "alarm-clock");
    this.overdueBtn.createSpan({ text: "Quá hạn" });
    this.overdueBtn.addEventListener("click", () => this.updateFilter({ overdue: !this.filter.overdue }));

    this.clearBtn = bar.createEl("button", { cls: "th-link-btn", text: "Xoá lọc" });
    this.clearBtn.addEventListener("click", () => this.updateFilter({ ...EMPTY_FILTER }));

    bar.createDiv({ cls: "th-spacer" });
    this.countEl = bar.createSpan({ cls: "th-count" });

    this.sortWrap = bar.createDiv({ cls: "th-sort" });
    this.sortWrap.createSpan({ cls: "th-muted", text: "Sắp xếp" });
    this.sortSel = this.sortWrap.createEl("select", { cls: "dropdown" });
    for (const [id, label] of Object.entries(SORT_LABELS)) this.sortSel.createEl("option", { value: id, text: label });
    this.sortSel.addEventListener("change", () => {
      this.sortMode = this.sortSel.value as SortMode;
      this.refresh();
      this.app.workspace.requestSaveLayout();
    });
  }

  private updateFilter(patch: Partial<TaskFilter>): void {
    this.filter = { ...this.filter, ...patch };
    this.syncFilterUi();
    this.refresh();
    this.app.workspace.requestSaveLayout();
  }

  /** Đưa giá trị bộ lọc lên giao diện; danh sách project lấy từ task hiện có. */
  private syncFilterUi(): void {
    // Không ghi đè ô tìm kiếm khi đang gõ (bộ lọc được cập nhật trễ 120 ms).
    if (document.activeElement !== this.searchInput && this.searchInput.value !== this.filter.query) {
      this.searchInput.value = this.filter.query;
    }

    const projects = this.plugin.store.getProjects();
    if (this.filter.project && !projects.includes(this.filter.project)) projects.push(this.filter.project);
    this.projectSel.empty();
    this.projectSel.createEl("option", { value: "", text: "Mọi project" });
    for (const p of projects) this.projectSel.createEl("option", { value: p, text: p });
    this.projectSel.value = this.filter.project;
    this.projectSel.toggle(projects.length > 0);

    this.prioritySel.value = this.filter.priority;
    this.colorSel.value = this.filter.color;
    this.overdueBtn.toggleClass("is-active", this.filter.overdue);
    this.clearBtn.toggle(isFilterActive(this.filter));
    this.sortSel.value = this.sortMode;
  }

  /** Note thường trên lịch: ô tìm kiếm cũng lọc theo tên note. */
  private visibleNotes(start: string, end: string) {
    const notes = this.plugin.notes.between(start, end);
    const q = fold(this.filter.query.trim());
    if (!q) return notes;
    return notes.filter((n) => {
      const name = fold(n.file.basename);
      return q.split(/\s+/).every((w) => name.includes(w));
    });
  }

  private visibleTasks(): Task[] {
    const today = todayStr();
    return this.plugin.store.getTasks().filter((t) => matchTask(t, this.filter, today));
  }

  // ---------- Vẽ ----------

  private setMode(mode: Mode): void {
    this.mode = mode;
    for (const [m, b] of this.tabs) b.toggleClass("is-active", m === mode);
    this.boardEl.toggle(mode === "board");
    this.calendarEl.toggle(mode === "calendar");
    this.sortWrap.toggle(mode === "board");
    this.refresh();
  }

  private refresh(): void {
    if (!this.built) return;
    const store = this.plugin.store;
    const visible = this.visibleTasks();
    const total = store.getTasks().length;
    this.countEl.setText(isFilterActive(this.filter) ? `${visible.length} / ${total} task` : `${total} task`);
    if (document.activeElement !== this.projectSel) this.syncFilterUi();

    const task = this.resolveSelected();
    if (this.mode === "board") {
      const opts = {
        selected: task?.file.path ?? null,
        doneVisibleDays: this.plugin.settings.doneVisibleDays,
        showAllDone: this.showAllDone,
        sortMode: this.sortMode,
      };
      renderBoard(this.boardEl, visible, store, opts, {
        onSelect: (p) => this.select(p),
        onOpen: (p) => this.openPath(p),
        onCreate: (status) => this.promptCreateTask({ status }),
        onDrop: (p, status, columnPaths) => {
          const t = store.getTask(p);
          if (t) void store.placeTask(t, status, columnPaths, this.sortMode === "manual" && status !== "done");
        },
        onContextMenu: (e, p) => this.showMenu(e, p),
        onToggleShowAllDone: () => {
          this.showAllDone = !this.showAllDone;
          this.refresh();
        },
        onArchiveOldDone: (tasks) => this.confirmArchive(tasks),
      });
    } else {
      this.calendar.show();
    }

    // Đang sửa mô tả của chính task này → giữ nguyên panel để không mất chữ đang gõ.
    if (task && this.detailEl.dataset.editing === "1" && this.detailEl.dataset.path === task.file.path) return;
    renderDetail(this.detailEl, task, store, this.app, {
      onClose: () => this.select(null),
      onSelect: (p) => this.select(p),
      onOpenPath: (p) => this.openPath(p),
      onLinkExisting: (t) => this.promptLinkNote(t),
      onCreateNote: (t) => this.promptCreateNote(t),
      onCreateSubtask: (t) => this.promptCreateSubtask(t),
    });
  }

  // ---------- Hành động ----------

  private confirmArchive(tasks: Task[]): void {
    new ConfirmModal(
      this.app,
      `Lưu trữ ${tasks.length} task?`,
      `Các task này sẽ được chuyển vào "${this.plugin.store.archiveFolder}". Note vẫn còn, link vẫn đúng, chỉ không hiện trên board và lịch nữa.`,
      "Lưu trữ",
      async () => {
        for (const t of tasks) await this.plugin.store.archiveTask(t);
      },
    ).open();
  }

  private select(path: string | null): void {
    this.selectedPath = path;
    this.selectedId = path ? (this.plugin.store.getTask(path)?.id ?? null) : null;
    this.refresh();
  }

  private resolveSelected(): Task | undefined {
    const store = this.plugin.store;
    const task =
      (this.selectedId ? store.getTaskById(this.selectedId) : undefined) ??
      (this.selectedPath ? store.getTask(this.selectedPath) : undefined);
    if (task) {
      this.selectedPath = task.file.path;
      if (task.id) this.selectedId = task.id;
    }
    return task;
  }

  private openPath(path: string, where: "tab" | "split" = "tab"): void {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const leaf = where === "split" ? this.app.workspace.getLeaf("split", "vertical") : this.app.workspace.getLeaf("tab");
    void leaf.openFile(f);
  }

  private showMenu(evt: MouseEvent, path: string): void {
    const task = this.plugin.store.getTask(path);
    if (!task) return;
    showTaskMenu(evt, this.app, this.plugin.store, task, {
      select: (p) => this.select(p),
      open: (p, where) => this.openPath(p, where),
      linkExisting: (t) => this.promptLinkNote(t),
      createNote: (t) => this.promptCreateNote(t),
      createSubtask: (t) => this.promptCreateSubtask(t),
    });
  }

  private promptCreateTask(init: NewTaskInit): void {
    new TextPromptModal(this.app, "Task mới", "Tên task...", async (title) => {
      const file = await this.plugin.store.createTask(title, init);
      this.select(file.path);
    }).open();
  }

  private promptCreateSubtask(parent: Task): void {
    new TextPromptModal(this.app, `Task con của "${parent.title}"`, "Tên task con...", async (title) => {
      await this.plugin.store.createTask(title, { parent: parent.file });
      this.select(parent.file.path);
    }).open();
  }

  private promptLinkNote(task: Task): void {
    new NoteSuggestModal(
      this.app,
      (f) => f.path === task.file.path,
      (note) => void this.plugin.store.linkNote(task, note),
    ).open();
  }

  private promptCreateNote(task: Task): void {
    new TextPromptModal(this.app, "Note mới cho task", "Tên note...", async (title) => {
      const file = await this.plugin.store.createNoteForTask(task, title);
      this.openPath(file.path);
    }).open();
  }
}
