import { ItemView, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import { renderBoard } from "./board";
import { TaskCalendar } from "./calendar";
import { renderDetail } from "./detail";
import type TaskHubPlugin from "./main";
import { ConfirmModal, NoteSuggestModal, TextPromptModal } from "./modals";
import { showTaskMenu } from "./taskMenu";
import type { NewTaskInit, Task } from "./types";

export const VIEW_TYPE_TASK_HUB = "task-hub-view";
type Mode = "board" | "calendar";

/** Màn hình chính: thanh công cụ + (board | lịch) + panel chi tiết task. */
export class TaskHubView extends ItemView {
  private mode: Mode;
  private selected: string | null = null;
  private showAllDone = false;
  private tabs = new Map<Mode, HTMLElement>();
  private boardEl!: HTMLElement;
  private calendarEl!: HTMLElement;
  private detailEl!: HTMLElement;
  private calendar!: TaskCalendar;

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
      b.addEventListener("click", () => this.setMode(mode));
      this.tabs.set(mode, b);
    }
    toolbar.createDiv({ cls: "th-spacer" });
    const add = toolbar.createEl("button", { cls: "mod-cta", text: "+ Task mới" });
    add.addEventListener("click", () => this.promptCreateTask({}));

    const body = root.createDiv({ cls: "th-body" });
    const main = body.createDiv({ cls: "th-main" });
    this.boardEl = main.createDiv();
    this.calendarEl = main.createDiv({ cls: "th-calendar" });
    this.detailEl = body.createDiv({ cls: "th-detail is-hidden" });

    this.calendar = new TaskCalendar(this.calendarEl, this.plugin.store, () => this.plugin.settings, {
      onSelect: (p) => this.select(p),
      onOpen: (p) => this.openPath(p),
      onCreate: (init) => this.promptCreateTask(init),
      onContextMenu: (e, p) => this.showMenu(e, p),
      onToggleDone: (p) => {
        const t = this.plugin.store.getTask(p);
        if (t) void this.plugin.store.setStatus(t, t.status === "done" ? "todo" : "done");
      },
    });

    this.registerEvent(this.plugin.store.on("changed", () => this.refresh()));
    this.setMode(this.mode);
  }

  async onClose(): Promise<void> {
    this.calendar?.destroy();
  }

  private setMode(mode: Mode): void {
    this.mode = mode;
    for (const [m, b] of this.tabs) b.toggleClass("is-active", m === mode);
    this.boardEl.toggle(mode === "board");
    this.calendarEl.toggle(mode === "calendar");
    this.refresh();
  }

  private refresh(): void {
    const store = this.plugin.store;
    if (this.mode === "board") {
      const opts = {
        selected: this.selected,
        doneVisibleDays: this.plugin.settings.doneVisibleDays,
        showAllDone: this.showAllDone,
      };
      renderBoard(this.boardEl, store.getTasks(), store, opts, {
        onSelect: (p) => this.select(p),
        onOpen: (p) => this.openPath(p),
        onCreate: (status) => this.promptCreateTask({ status }),
        onMove: (p, status) => {
          const t = store.getTask(p);
          if (t && t.status !== status) void store.setStatus(t, status);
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

    const task = this.selected ? store.getTask(this.selected) : undefined;
    // Đang sửa mô tả của chính task này → giữ nguyên panel để không mất chữ đang gõ.
    if (task && this.detailEl.dataset.editing === "1" && this.detailEl.dataset.path === task.file.path) return;
    renderDetail(this.detailEl, task, store, this.app, {
      onClose: () => this.select(null),
      onOpenPath: (p) => this.openPath(p),
      onLinkExisting: (t) => this.promptLinkNote(t),
      onCreateNote: (t) => this.promptCreateNote(t),
    });
  }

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
    this.selected = path;
    this.refresh();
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
    });
  }

  private promptCreateTask(init: NewTaskInit): void {
    new TextPromptModal(this.app, "Task mới", "Tên task...", async (title) => {
      const file = await this.plugin.store.createTask(title, init);
      this.select(file.path);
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
